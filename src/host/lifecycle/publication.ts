import { createIdentity } from '../identity/index.js'
import { endPath, folder, verifyFiles } from '../identity/documents.js'
import { check, digest, parseEnvelope } from '../identity/keys.js'
import { scope } from '../identity/runtime.js'
import { version } from '../../../packages/contracts/index.js'
import type { GroupId, Locator, Revision } from '../../../packages/contracts/index.js'
import type { IdentityRecord } from '../identity/documents.js'
import type { LifecycleSnapshot } from './index.js'

interface FileStep {
  location: Locator
  path: string
  before: string | null
  after: string
}

export const intents = 'lifecycle.intents'
const hash = (raw: Buffer | null) => raw === null ? null : digest(raw)

export async function canonical(ports, record: IdentityRecord) {
  await verifyFiles(ports, record, await ports.key(), {
    location: record.canonical, sessionId: record.adminSessionId,
  })
}

// M2.3 checks readback before accept. Stage acceptance in memory until the
// lifecycle row and its receipt commit together. Journal BEFORE each file CAS.
export async function publish(ports, groupId: GroupId, record: IdentityRecord | null, change) {
  let candidate: IdentityRecord | undefined
  const service = createIdentity({
    ...ports,
    store: {
      exclusive: (_, run) => run({
        read: () => record,
        accept(expected, next) {
          check(expected === (record?.revision ?? null), 'VERSION_CONFLICT')
          candidate = next
          return true
        },
      }),
    },
    async files(location: Locator) {
      const target = await scope(ports, location)
      return {
        location, profileId: ports.profileId, read: path => target.read(path),
        async writeAtomic(path, bytes, expected) {
          const raw = await target.read(path)
          check(hash(raw) === expected, 'VERSION_CONFLICT')
          const step: FileStep = { location, path, before: raw?.toString('base64') ?? null, after: digest(bytes) }
          await ports.store.transaction(tx => {
            const intent = tx.get(intents, groupId)
            intent.steps.push(step)
            tx.put(intents, groupId, intent)
          })
          return target.writeAtomic(path, bytes, expected)
        },
      }
    },
  })
  await service.change(groupId, record?.revision ?? null, change)
  return candidate
}

async function remove(target, path: string, expected: string) {
  const raw = await target.read(path)
  if (raw === null) return
  check(digest(raw) === expected && await target.removeAtomic(path, expected) === true &&
    await target.read(path) === null, 'CLEANUP_PENDING')
}

export async function rollback(ports, steps: FileStep[]) {
  for (const { location, path, before, after } of [...steps].reverse()) {
    const target = await scope(ports, location)
    const old = before === null ? null : Buffer.from(before, 'base64')
    const current = hash(await target.read(path))
    if (current === hash(old)) continue
    check(current === after, 'VERSION_CONFLICT')
    if (!old) await remove(target, path, after)
    else check(await target.writeAtomic(path, old, after) === true &&
      hash(await target.read(path)) === hash(old), 'VERSION_CONFLICT')
  }
}

// Sign the same deterministic M2.3 payload locally even for offline targets.
// The Host retains these exact bytes independently of workspace availability.
export async function terminate(ports, record: IdentityRecord, revision: Revision) {
  const { groupId, canonical, keyId } = record
  const signer = await ports.key()
  check(signer.keyId === keyId, 'missing_key')

  const raw = signer.encode({ groupId, revision, version, canonical, kind: 'tombstone', state: 'deleted' })
  signer.decode(raw)
  const path = endPath(groupId)
  const slot = JSON.stringify([canonical.executionHostId, canonical.directoryId, path])
  return {
    record: { ...record, revision, state: 'deleted', versions: { ...record.versions, [slot]: digest(raw) } },
    tombstone: parseEnvelope(raw), cleanup: 'pending',
  }
}

export async function cleanFiles(ports, { record, tombstone }: LifecycleSnapshot) {
  const { canonical, groupId, versions } = record
  const target = await scope(ports, canonical)
  const path = endPath(groupId)
  const bytes = Buffer.from(JSON.stringify(tombstone))
  if (await target.read(path) === null)
    check(await target.writeAtomic(path, bytes, null) === true, 'CLEANUP_PENDING')
  await verifyFiles(ports, record, await ports.key())
  for (const [slot, expected] of Object.entries(versions)) {
    const [executionHostId, directoryId, file] = JSON.parse(slot)
    if (file === path) continue
    check(file.startsWith(folder(groupId) + '/') &&
      /^(group|roster|discovery|b-[0-9a-f]+)\.json$/.test(file.split('/').slice(1).join('/')))
    await remove(await scope(ports, { executionHostId, directoryId }), file, expected)
  }
}
