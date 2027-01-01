import { isDeepStrictEqual as equal } from 'node:util'
import { is, sameLocation, version } from '../../../packages/contracts/index.js'
import { check, digest } from './keys.js'
import { scope } from './runtime.js'
import type { LifecycleState, Locator, Roster, SessionCaller } from '../../../packages/contracts/index.js'

export type IdentityRecord = Omit<Roster, 'kind' | 'version'> & {
  profileId: string
  state: LifecycleState
  keyId: string
  adminSessionId: string
  versions: Record<string, string>
  revoked: Array<{ sessionId: string; bindingId: string; revision: number }>
}
type Reader = Pick<SessionCaller, 'location' | 'sessionId'>
type PendingWrite = {
  target: { writeAtomic(path: string, bytes: Buffer, expected: string | null): Promise<boolean> }
  path: string
  bytes: Buffer
  expected: string | null
}

const hex = (id: string) => Buffer.from(id).toString('hex')
export const folder = (id: string) => 'g-' + hex(id)
export const discoveryPath = (id: string) => folder(id) + '/discovery.json'
export const endPath = (id: string) => folder(id) + '/tombstone.json'

export function discovered(name: string) {
  const id = Buffer.from(name.slice(2), 'hex').toString()
  check(is('GroupId', id) && name === folder(id), 'unreadable')
  return id
}

function base({ groupId, revision, canonical }) {
  return { groupId, revision, version, canonical }
}

export function validateRecord(record, profileId: string, groupId: string): asserts record is IdentityRecord {
  check(record?.profileId === profileId && record.groupId === groupId &&
    is('LifecycleState', record.state) && is('Identifier', record.keyId) &&
    is('Roster', { ...base(record), kind: 'roster', entries: record.entries }) &&
    record.entries.find(b => b.role === 'admin').sessionId === record.adminSessionId &&
    Array.isArray(record.revoked) && record.versions && typeof record.versions === 'object',
    'missing_record')
  const used = new Set(record.entries.map(b => b.bindingId))
  for (const { sessionId, bindingId, revision } of record.revoked) {
    check(is('SessionId', sessionId) && is('BindingId', bindingId) && !used.has(bindingId) &&
      is('Revision', revision) && revision <= record.revision)
    used.add(bindingId)
  }
}

function slot({ executionHostId, directoryId }: Locator, path: string) {
  return JSON.stringify([executionHostId, directoryId, path])
}

// A single derivation for the publication set and each caller's read set.
function* documents(record: IdentityRecord, caller?: Reader) {
  const { canonical, entries, adminSessionId, groupId } = record
  const common = base(record)
  function doc(location: Locator, file: string, payload) {
    const path = folder(groupId) + '/' + file + '.json'
    return { location, path, key: slot(location, path), payload: { ...common, ...payload } }
  }
  if (record.state === 'deleted') {
    yield doc(canonical, 'tombstone', { kind: 'tombstone', state: 'deleted' })
    return
  }
  yield doc(canonical, 'group', { kind: 'group', adminSessionId })
  yield doc(canonical, 'roster', { kind: 'roster', entries })
  const seen = new Set()
  for (const { location } of entries) {
    if (caller && !sameLocation(location, canonical) && !sameLocation(location, caller.location)) continue
    const item = doc(location, 'discovery', { kind: 'discovery', location })
    if (!seen.has(item.key)) yield item
    seen.add(item.key)
  }
  for (const binding of entries) {
    if (caller && binding.sessionId !== caller.sessionId && binding.role !== 'admin') continue
    const file = 'b-' + hex(binding.sessionId)
    const payload = { kind: 'binding', binding }
    yield doc(canonical, file, payload)
    if (!sameLocation(canonical, binding.location)) yield doc(binding.location, file, payload)
  }
}

async function noTermination(ports, record: IdentityRecord) {
  const target = await scope(ports, record.canonical)
  check(await target.read(endPath(record.groupId)) === null, 'revision_mismatch')
}

export async function verifyFiles(ports, record: IdentityRecord, signer, caller?: Reader) {
  check(signer.keyId === record.keyId, 'missing_key')
  if (record.state !== 'deleted') await noTermination(ports, record)
  const reads: Array<{ location: Locator; path: string; key: string }> = []
  for (const { location, path, key, payload } of documents(record, caller)) {
    const target = await scope(ports, location)
    const raw = await target.read(path)
    const decoded = signer.decode(raw)
    check(decoded.revision === record.revision, 'revision_mismatch')
    check(equal(decoded, payload) && record.versions[key] === digest(raw))
    reads.push({ location, path, key })
  }
  // Detect replacements during the multi-file join. A true snapshot still
  // requires a fenced FileScope for the duration of the consuming operation.
  for (const { location, path, key } of reads) {
    const raw = await (await scope(ports, location)).read(path)
    check(Buffer.isBuffer(raw) && digest(raw) === record.versions[key], 'revision_mismatch')
  }
  if (record.state !== 'deleted') await noTermination(ports, record)
}

export async function publish(ports, next: IdentityRecord, signer) {
  if (next.state !== 'deleted') await noTermination(ports, next)
  const writes: PendingWrite[] = []
  for (const { location, path, key, payload } of documents(next)) {
    const target = await scope(ports, location)
    const expected = next.versions[key] ?? null
    const current = await target.read(path)
    const bytes = signer.encode(payload)
    // A previous terminal write may have survived a failed Host commit.
    // Retry only the identical deterministic tombstone under the same pin.
    if (payload.kind !== 'tombstone' || !bytes.equals(current ?? Buffer.alloc(0))) {
      check((current === null ? null : digest(current)) === expected, 'VERSION_CONFLICT')
      writes.push({ target, path, bytes, expected })
    }
    next.versions[key] = digest(bytes)
  }
  for (const { target, path, bytes, expected } of writes) {
    ports.signal?.throwIfAborted()
    check(await target.writeAtomic(path, bytes, expected) === true, 'VERSION_CONFLICT')
  }
  await verifyFiles(ports, next, signer)
}
