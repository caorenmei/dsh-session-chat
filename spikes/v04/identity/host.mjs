import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual as equal } from 'node:util'
import { is, sameLocation, tools, version } from '../../../packages/contracts/index.js'
import { bindingFile, requireFact, Signer } from './files.mjs'

const [inputType, outputType] = tools.group_self_check
const failure = code => ({ ok: false, code })
const verified = 'file_and_host_verified'
const unknown = (reason, evidence = 'unknown') =>
  ({ role: 'unknown', state: 'unverified', evidence, reason })

function base(group, kind) {
  const { groupId, canonical, revision } = group
  return { version, groupId, canonical, revision, kind }
}

function* documents(group) {
  const { canonical, adminSessionId, entries, locations } = group
  yield [canonical, 'group.json', { ...base(group, 'group'), adminSessionId }]
  yield [canonical, 'roster.json', { ...base(group, 'roster'), entries }]
  for (const location of locations)
    yield [location, 'discovery.json', { ...base(group, 'discovery'), location }]
  for (const binding of entries) {
    const doc = { ...base(group, 'binding'), binding }
    yield [canonical, bindingFile(binding.sessionId), doc]
    if (!sameLocation(canonical, binding.location))
      yield [binding.location, bindingFile(binding.sessionId), doc]
  }
}

// Probe-only Host fixture controls. Only the function returned by toolFor
// is exposed to the model. Locations come from registered Host handles.
export class ProbeHost {
  signer = new Signer()
  targets = new Map()
  sessions = new Map()
  records = new Map()
  deleted = new Map()

  resolve(handle) {
    const target = this.targets.get(handle)
    requireFact(target && is('Locator', target.location), 'unreachable')
    target.check()
    return target
  }

  target(location) {
    const matches = [...this.targets.values()].filter(t => sameLocation(t.location, location))
    requireFact(matches.length === 1, 'location_mismatch')
    matches[0].check()
    return matches[0]
  }

  binding(sessionId, role) {
    const location = this.resolve(this.sessions.get(sessionId)?.handle).location
    return { sessionId, role, bindingId: randomUUID(), location }
  }

  create(groupId, adminSessionId, members) {
    requireFact(!this.records.has(groupId) && !this.deleted.has(groupId), 'CONFLICT')
    const admin = this.binding(adminSessionId, 'admin')
    const entries = [admin, ...members.map(id => this.binding(id, 'member'))]
    this.publish({ groupId, adminSessionId, canonical: admin.location, revision: 1,
      entries, locations: [...new Set(entries.map(b => b.location))], revoked: new Map() })
  }

  publish(next) {
    const id = next.groupId
    const old = this.records.get(id)
    requireFact(!this.deleted.has(id) && next.revision === (old?.revision ?? 0) + 1 &&
      (!old || (sameLocation(old.canonical, next.canonical) &&
        old.adminSessionId === next.adminSessionId)), 'CONFLICT')
    requireFact(next.entries.every(b => !next.revoked.has(b.bindingId)) &&
      next.entries.some(b => b.role === 'admin' && b.sessionId === next.adminSessionId),
      'binding_mismatch')
    const writes = Array.from(documents(next), ([location, file, payload]) =>
      [this.target(location), file, this.signer.encode(payload)])
    for (const [target, file, data] of writes) target.write(id, file, data)
    this.records.set(id, next)
  }

  advance(id, change = 'refresh', sessionId) {
    const next = structuredClone(this.records.get(id))
    next.revision++
    const prior = next.entries.find(b => b.sessionId === sessionId)
    if (change === 'remove') {
      requireFact(prior?.role === 'member', 'binding_mismatch')
      next.revoked.set(prior.bindingId, { sessionId, revision: next.revision })
      next.entries.splice(next.entries.indexOf(prior), 1)
    } else if (change === 'rejoin') {
      requireFact(!prior && [...next.revoked.values()].some(r => r.sessionId === sessionId),
        'binding_mismatch')
      const binding = this.binding(sessionId, 'member')
      requireFact(next.locations.some(l => sameLocation(l, binding.location)), 'location_mismatch')
      next.entries.push(binding)
    }
    this.publish(next)
  }

  terminate(id) {
    const group = this.records.get(id)
    requireFact(group && !this.deleted.has(id), 'CONFLICT')
    const end = { ...base(group, 'tombstone'), revision: group.revision + 1, state: 'deleted' }
    this.target(group.canonical).write(id, 'tombstone.json', this.signer.encode(end))
    this.deleted.set(id, end)
    // Retain the prior snapshot as historical association evidence for cleanup.
  }

  read(target, id, file) {
    const raw = target.read(id, file)
    requireFact(raw, 'unreadable')
    return this.signer.decode(raw)
  }

  identity(caller, local, id) {
    const { sessionId, location } = caller
    const group = this.records.get(id)
    try {
      const discovery = this.read(local, id, 'discovery.json')
      requireFact(discovery.kind === 'discovery' && discovery.groupId === id &&
        sameLocation(discovery.location, location), 'location_mismatch')
      if (!group) return unknown('missing_record', 'file_only')
      requireFact(group.locations.some(l => sameLocation(l, location)), 'location_mismatch')
      const canonical = this.target(group.canonical)
      const end = this.deleted.get(id)
      if (end) {
        requireFact(equal(this.read(canonical, id, 'tombstone.json'), end), 'binding_mismatch')
        return { role: 'none', state: 'deleted', evidence: verified, reason: 'deleted' }
      }
      requireFact(!canonical.read(id, 'tombstone.json'), 'binding_mismatch')
      requireFact(group.entries.some(b => b.role === 'admin' &&
        b.sessionId === group.adminSessionId && !group.revoked.has(b.bindingId)), 'binding_mismatch')
      const own = group.entries.find(b => b.sessionId === sessionId)
      if (own) requireFact(sameLocation(own.location, location), 'location_mismatch')

      // Join against the independent Host snapshot, including the exact roster,
      // both caller copies and the historical admin. Skip unrelated local files.
      for (const [where, file, expected] of documents(group)) {
        const localDiscovery = expected.kind === 'discovery' && sameLocation(where, location)
        if (expected.kind === 'discovery' && !localDiscovery && !sameLocation(where, group.canonical))
          continue
        if (expected.kind === 'binding' &&
            ![sessionId, group.adminSessionId].includes(expected.binding.sessionId)) continue
        const actual = localDiscovery ? discovery : this.read(this.target(where), id, file)
        requireFact(actual.revision === group.revision, 'revision_mismatch')
        requireFact(equal(actual, expected), 'binding_mismatch')
      }
      const admin = this.sessions.get(group.adminSessionId)
      requireFact(['live', 'archived', 'absent'].includes(admin?.status), 'session_unknown')
      if (admin.status !== 'absent')
        requireFact(sameLocation(this.resolve(admin.handle).location, group.canonical), 'location_mismatch')
      const state = admin.status === 'absent' ? 'pending_rebind'
        : admin.status === 'archived' || group.paused ? 'paused' : 'active'
      const none = reason => ({ role: 'none', state, evidence: verified, reason })
      const status = this.sessions.get(sessionId)?.status
      if (status === 'archived') return none('archived')
      if (status === 'absent') return none('session_deleted')
      requireFact(status === 'live', 'session_unknown')
      if (!own) {
        const removed = [...group.revoked.values()].some(r => r.sessionId === sessionId)
        return none(removed ? 'removed' : 'no_binding')
      }
      requireFact(!group.revoked.has(own.bindingId), 'binding_mismatch')
      return { role: own.role, state, evidence: verified }
    } catch (error) {
      const reason = is('VerificationReason', error.message) ? error.message : 'unreadable'
      return unknown(reason, reason === 'missing_key' ? 'file_only' : 'unknown')
    }
  }

  toolFor(sessionId) {
    return (args = {}) => {
      if (!is(inputType, args)) return failure('INVALID_INPUT')
      const session = this.sessions.get(sessionId)
      if (!session || !is('SessionId', sessionId)) return failure('CALLER_UNAVAILABLE')
      let local, ids
      try {
        local = this.resolve(session.handle)
        ids = new Set(local.discover())
      } catch {
        return failure('UNVERIFIED')
      }
      const caller = { kind: 'session', sessionId, location: local.location }
      requireFact(is('ToolInvocation', { name: 'group_self_check', caller, args }), 'INVALID_INPUT')
      for (const group of this.records.values()) {
        if (group.entries.some(b => b.sessionId === sessionId) ||
          group.locations.some(l => sameLocation(local.location, l))) ids.add(group.groupId)
      }
      if (args.groupId && !ids.has(args.groupId)) return failure('FORBIDDEN')
      const selected = args.groupId ? [args.groupId] : [...ids]
      const value = selected.map(groupId => ({
        groupId, identity: this.identity(caller, local, groupId)
      }))
      const result = { ok: true, value }
      requireFact(is(outputType, result), 'INVALID_OUTPUT')
      return result
    }
  }
}
