import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual as equal } from 'node:util'
import { is, sameLocation } from '../../../packages/contracts/index.js'
import { check, parseEnvelope } from './keys.js'
import { caller, resolveSession, scope } from './runtime.js'
import { discovered, discoveryPath, publish, validateRecord, verifyFiles } from './documents.js'
import type { Binding, UnknownIdentity } from '../../../packages/contracts/index.js'
import type { IdentityRecord } from './documents.js'

export { provisionKey, loadKey } from './keys.js'
export { dshCaller, dshResolver, nativeLocation } from './runtime.js'

const evidence = 'file_and_host_verified'
function unknown(reason: string, proof: UnknownIdentity['evidence'] = 'unknown'): UnknownIdentity {
  const conflict = ['binding_mismatch', 'location_mismatch', 'revision_mismatch', 'invalid_signature']
  return { role: 'unknown', state: conflict.includes(reason) ? 'conflict' : 'unverified',
    evidence: proof, reason: is('VerificationReason', reason) ? reason : 'unreachable' }
}

async function evaluate(ports, exec, groupId) {
  const user = await caller(ports, exec)
  const { sessionId, location } = user
  const group = await ports.store.read(groupId)
  if (group !== null) validateRecord(group, ports.profileId, groupId)
  let signer
  try {
    signer = await ports.key()
  } catch {
    // Only report file evidence if there is actually a local claim.
  }
  if (!signer || !group) {
    const local = await scope(ports, location)
    const raw = await local.read(discoveryPath(groupId))
    const claim = signer ? signer.decode(raw) : parseEnvelope(raw).input.payload
    check(claim.kind === 'discovery' && claim.groupId === groupId &&
      sameLocation(claim.location, location), 'location_mismatch')
    return unknown(signer ? 'missing_record' : 'missing_key', 'file_only')
  }
  if (group.state === 'deleted') {
    await verifyFiles(ports, group, signer, user)
    return { role: 'none', state: 'deleted', evidence, reason: 'deleted' }
  }
  const own = group.entries.find(b => b.sessionId === sessionId)
  check(own ? sameLocation(own.location, location) :
    group.entries.some(b => sameLocation(b.location, location)), 'location_mismatch')
  const admin = await resolveSession(ports, group.adminSessionId)
  if (admin.status !== 'absent')
    check(sameLocation(admin.location, group.canonical), 'location_mismatch')
  if (group.state === 'pending_rebind') check(admin.status === 'absent')
  await verifyFiles(ports, group, signer, user)

  check(equal(admin, await resolveSession(ports, group.adminSessionId)) &&
    equal(user, await caller(ports, exec)), 'session_unknown')
  check(equal(group, await ports.store.read(groupId)), 'revision_mismatch')
  ports.signal?.throwIfAborted()
  const state = admin.status === 'absent' ? 'pending_rebind'
    : admin.status === 'archived' ? 'paused' : group.state
  const none = reason => ({ role: 'none', state, evidence, reason })
  if (user.status === 'archived') return none('archived')
  if (!own) return none(group.revoked.some(b => b.sessionId === sessionId) ? 'removed' : 'no_binding')
  if (own.role === 'admin') check(state !== 'pending_rebind' && admin.status === user.status)
  return { role: own.role, state, evidence }
}

async function binding(ports, sessionId: string, role: Binding['role']): Promise<Binding> {
  const fact = await resolveSession(ports, sessionId)
  check(fact.status === 'live', 'session_unknown')
  return { sessionId, role, location: fact.location, bindingId: randomUUID() }
}

async function advance(ports, groupId, expectedRevision, change, tx) {
  const prior = await tx.read()
  const signer = await ports.key()
  let next: IdentityRecord
  let added: Binding | undefined
  if (change.action === 'create') {
    check(prior === null && expectedRevision === null, 'VERSION_CONFLICT')
    added = await binding(ports, change.adminSessionId, 'admin')
    check(sameLocation(change.canonical, added.location), 'location_mismatch')
    next = { profileId: ports.profileId, groupId, revision: 1, state: 'active',
      keyId: signer.keyId, adminSessionId: added.sessionId, canonical: added.location,
      entries: [added], revoked: [], versions: {} }
  } else {
    validateRecord(prior, ports.profileId, groupId)
    check(prior.revision === expectedRevision && prior.state !== 'deleted', 'VERSION_CONFLICT')
    check(prior.keyId === signer.keyId, 'missing_key')
    next = structuredClone(prior)
    next.revision++
    const retire = (entry: Binding) => {
      next.entries.splice(next.entries.indexOf(entry), 1)
      next.revoked.push({ sessionId: entry.sessionId, bindingId: entry.bindingId, revision: next.revision })
    }
    const existing = next.entries.find(b => b.sessionId === change.sessionId)
    switch (change.action) {
      case 'add':
        check(!existing)
        added = await binding(ports, change.sessionId, 'member')
        next.entries.push(added)
        break
      case 'remove':
        check(existing?.role === 'member' && existing.bindingId === change.bindingId)
        retire(existing)
        break
      case 'rebind':
        check(prior.state === 'pending_rebind' && !existing &&
          !next.revoked.some(r => r.sessionId === change.sessionId))
        check((await resolveSession(ports, prior.adminSessionId)).status === 'absent')
        added = await binding(ports, change.sessionId, 'admin')
        check(sameLocation(added.location, prior.canonical), 'location_mismatch')
        retire(next.entries.find(b => b.role === 'admin')!)
        next.entries.push(added)
        next.adminSessionId = added.sessionId
        next.state = 'active'
        break
      case 'terminate':
        next.state = 'deleted'
        break
      case 'refresh':
        break
      default:
        throw Error('INVALID_INPUT')
    }
    // Validate the original canonical set even when removal drops a remote target.
    if (next.state !== 'deleted')
      await verifyFiles(ports, prior, signer, { location: prior.canonical, sessionId: prior.adminSessionId })
  }
  validateRecord(next, ports.profileId, groupId)
  ports.signal?.throwIfAborted()
  await publish(ports, next, signer)
  if (added) {
    const latest = await resolveSession(ports, added.sessionId)
    check(latest.status === 'live' && sameLocation(latest.location, added.location), 'location_mismatch')
  }
  ports.signal?.throwIfAborted()
  check(await tx.accept(expectedRevision, next) === true, 'VERSION_CONFLICT')
  return { revision: next.revision, bindingId: added?.bindingId }
}

// Internal Host API only. The store and all resolver capabilities belong to one profile.
export function createIdentity(ports) {
  check(is('Identifier', ports.profileId), 'missing_record')
  return Object.freeze({
    async query(exec, groupId) {
      try {
        ports.signal?.throwIfAborted()
        check(is('GroupId', groupId), 'missing_record')
        const result = await evaluate(ports, exec, groupId)
        check(is('Identity', result))
        return result
      } catch (error) {
        return unknown(error?.message)
      }
    },
    async discover(exec) {
      ports.signal?.throwIfAborted()
      const user = await caller(ports, exec)
      const target = await scope(ports, user.location)
      const associated = await ports.store.associated(user.sessionId, user.location)
      check(Array.isArray(associated), 'missing_record')
      const ids = new Set(associated)
      for (const name of await target.list()) {
        if (name.startsWith('g-')) ids.add(discovered(name))
      }
      check([...ids].every(id => is('GroupId', id)), 'missing_record')
      check(equal(user, await caller(ports, exec)), 'session_unknown')
      ports.signal?.throwIfAborted()
      return [...ids]
    },
    change(groupId, expectedRevision, change) {
      ports.signal?.throwIfAborted()
      check(is('GroupId', groupId), 'INVALID_INPUT')
      const command = structuredClone(change)
      return ports.store.exclusive(groupId, tx =>
        advance(ports, groupId, expectedRevision, command, tx))
    },
  })
}
