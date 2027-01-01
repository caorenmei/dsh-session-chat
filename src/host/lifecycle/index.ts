import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual as equal } from 'node:util'
import { is, sameLocation } from '../../../packages/contracts/index.js'
import type { AuthorizationRequest, GroupId, LifecycleCommand, Locator, Recipient, Revision, SessionId, SignatureEnvelope } from '../../../packages/contracts/index.js'
import type { IdentityRecord } from '../identity/documents.js'
import { createAccess } from '../access/index.js'
import { createIdentity } from '../identity/index.js'
import { check } from '../identity/keys.js'
import { resolveSession } from '../identity/runtime.js'
import { validateRecord } from '../identity/documents.js'
import { AdminHandleRegistry, AdminRuntimeError } from '../runtime/index.js'
import { canonical, cleanFiles, intents, publish, rollback, terminate } from './publication.js'
import { work, currentBinding } from './work.js'

export { allows, currentBinding } from './work.js'

export interface LifecycleSnapshot {
  record: IdentityRecord
  revision: Revision
  ownerPaused: boolean
  adminArchived: boolean
  inactive: Array<Recipient & { status: 'absent' | 'archived' }>
  history: SessionId[]
  tombstone?: SignatureEnvelope
  cleanup?: 'pending' | 'complete'
}

type Fence = () => boolean
type FencedTask<T> = (valid: Fence) => Promise<T>

const groups = 'lifecycle.groups'
const receipts = 'lifecycle.receipts'
const reservations = 'lifecycle.adminIds'
const pair = ({ groupId, adminSessionId }: IdentityRecord) => ({ groupId, sessionId: adminSessionId })
const bound = (record: IdentityRecord) => ['active', 'paused'].includes(record?.state)
const key = ({ groupId, correlationId }: { groupId: GroupId; correlationId: string }) => JSON.stringify([groupId, correlationId])

function read(tx, id: GroupId, profileId: string): LifecycleSnapshot | null {
  const row = tx.get(groups, id)
  if (!row) return null
  validateRecord(row.record, profileId, id)
  check(is('Revision', row.revision) && row.revision >= row.record.revision, 'UNVERIFIED')
  check((row.record.state === 'deleted') === !!row.tombstone, 'UNVERIFIED')
  check(typeof row.ownerPaused === 'boolean' && typeof row.adminArchived === 'boolean' &&
    Array.isArray(row.inactive) && Array.isArray(row.history), 'UNVERIFIED')
  if (bound(row.record)) check((row.record.state === 'paused') ===
    (row.ownerPaused || row.adminArchived), 'UNVERIFIED')
  if (row.tombstone) check(is('SignatureEnvelope', row.tombstone) &&
    row.tombstone.input.payload.kind === 'tombstone' &&
    row.tombstone.input.payload.groupId === id && row.tombstone.input.payload.revision === row.revision &&
    ['pending', 'complete'].includes(row.cleanup), 'UNVERIFIED')
  return row
}

function cas(tx, id: GroupId, prior: LifecycleSnapshot | null, valid: Fence) {
  check(equal(tx.get(groups, id) ?? null, prior), 'VERSION_CONFLICT')
  check(valid() === true, 'UNVERIFIED')
}

function paused(row: LifecycleSnapshot, ownerPaused: boolean, adminArchived: boolean) {
  row.ownerPaused = ownerPaused
  row.adminArchived = adminArchived
  row.record.state = ownerPaused || adminArchived ? 'paused' : 'active'
}

function transition(old, next, action) {
  const from = old?.record.state ?? 'new'
  const { state: to, canonical, adminSessionId: newSessionId } = next.record
  if (from === to) return
  const oldSessionId = old?.record.adminSessionId
  if (to === 'deleted') return { from, to, event: 'group_deleted', actor: 'owner',
    explicit: true, signedTombstone: next.tombstone, hostTombstoneCommitted: true,
    revokeAll: true, deleteSessions: false, deleteMemberMemory: false, cleanup: 'pending' }
  if (to === 'pending_rebind') return { from, to, event: 'admin_absent', oldSessionId,
    absence: 'confirmed_permanent', canonicalFileValid: true }
  if (to === 'paused') return { from, to, event: action === 'pause' ? 'owner_paused' : 'admin_archived' }
  if (from === 'paused') return { from, to, event: action === 'resume' ? 'owner_resumed' : 'admin_unarchived',
    adminPresent: true, adminArchived: false, ownerPaused: false, bindingVerified: true }
  const binding = { from, to, actor: 'owner', mode: 'group', newSessionId, canonical,
    location: next.record.entries.find(b => b.role === 'admin').location, signedBindingCommitted: true }
  return old ? { ...binding, event: 'admin_rebound', oldSessionId, originalCanonical: old.record.canonical }
    : { ...binding, event: 'created' }
}

export function createLifecycle(ports) {
  const { store, profileId, runtime } = ports
  const registry = new AdminHandleRegistry(runtime)
  const owned = new Map<SessionId, { id: SessionId }>()
  const get = id => store.transaction(tx => read(tx, id, profileId))
  let tail: Promise<unknown> = Promise.resolve()
  let ready = false
  let closed = false
  let starting: ReturnType<typeof startOnce> | undefined

  function fenced<T>(task: FencedTask<T>): Promise<T> {
    ports.signal?.throwIfAborted()
    return ports.fence(valid => task(() => !ports.signal?.aborted && valid() === true))
  }

  function serialize<T>(task: FencedTask<T>) {
    const result = tail.then(() => {
      check(ready, 'NOT_READY')
      return fenced(task)
    })
    tail = result.catch(() => {})
    return result
  }

  function startOnce() {
    const restoring = tail.then(() => {
      if (closed) throw new AdminRuntimeError('CLOSED')
      return fenced(valid => startup(() => !closed && valid()))
    })
    // Seal readiness in the final reaction of the public barrier, after fence exit.
    const barrier = restoring.then(restored => {
      if (closed) throw new AdminRuntimeError('CLOSED')
      ready = true
      return restored
    }, error => {
      if (closed) throw new AdminRuntimeError('CLOSED', error)
      throw error
    })
    tail = barrier.catch(() => {})
    return barrier
  }

  const accepted = {
    async read(id) {
      return store.transaction(tx => {
        check(!tx.get(intents, id), 'UNVERIFIED')
        return read(tx, id, profileId)?.record ?? null
      })
    },
    associated(sessionId: SessionId, location: Locator) {
      return store.transaction(tx => tx.scan(groups).filter(({ value: { record } }) =>
        record.entries.some(b => b.sessionId === sessionId || sameLocation(b.location, location)) ||
        record.revoked.some(b => b.sessionId === sessionId)).map(({ id }) => id))
    },
  }
  const service = createIdentity({ ...ports, caller: ports.sessionCaller, store: accepted })
  const identity = Object.freeze({
    discover: service.discover,
    async query(exec, id) {
      const result = await service.query(exec, id)
      if (is('EffectiveMember', result)) {
        const row = await get(id)
        if (row?.record.state !== result.state) return {
          role: 'unknown', state: 'unverified', reason: 'session_unknown', evidence: 'unknown',
        }
        const sessionId = await ports.sessionCaller(exec)
        const inactive = row?.inactive.find(b => b.sessionId === sessionId)
        if (inactive) return { role: 'none', state: result.state, evidence: result.evidence,
          reason: inactive.status === 'archived' ? 'archived' : 'session_deleted' }
      }
      return result
    },
  })

  async function release(ref: { groupId: GroupId; sessionId: SessionId }) {
    if (registry.observations().some(r => r.sessionId === ref.sessionId && r.groupId === ref.groupId))
      await registry.releaseAdmin(ref)
    owned.delete(ref.sessionId)
  }

  function held(id: SessionId) {
    check(owned.get(id)?.id === id && owned.get(id) === runtime.live(id) &&
      registry.observations().some(r => r.sessionId === id && r.held && r.state === 'owned'),
    'HANDLE_BUSY')
  }

  async function status(record: IdentityRecord, sessionId = record.adminSessionId) {
    const fact = await resolveSession(ports, sessionId)
    const header = await runtime.read(sessionId)
    if (fact.status === 'absent') {
      check(runtime.live(sessionId) === undefined, 'HANDLE_BUSY')
      check(header === 'missing', 'UNVERIFIED')
    } else {
      const entry = record.entries.find(b => b.sessionId === sessionId)
      check(header === 'present' && entry && sameLocation(fact.location, entry.location), 'UNVERIFIED')
    }
    return fact.status
  }

  async function verify(row: LifecycleSnapshot) {
    const { record } = row
    await canonical(ports, record)
    const actual = await status(record)
    if (bound(record)) {
      held(record.adminSessionId)
      check(actual === (row.adminArchived ? 'archived' : 'live'), 'UNVERIFIED')
    } else check(record.state === 'pending_rebind' && actual === 'absent', 'UNVERIFIED')
  }

  async function recover(id: GroupId) {
    const intent = await store.transaction(tx => tx.get(intents, id))
    if (!intent) return
    if (intent.newId) await release({ groupId: id, sessionId: intent.newId })
    await rollback(ports, intent.steps)
    await store.transaction(tx => {
      check(equal(tx.get(intents, id), intent), 'VERSION_CONFLICT')
      tx.delete(intents, id)
      tx.insert(receipts, key(intent.input), { input: intent.input, error: intent.error ?? 'INTERRUPTED' })
      const event = intent.error === 'HANDLE_BUSY' ? 'handle_busy' :
        intent.input.action === 'delete_admin_session' ? 'admin_delete_failed' :
          intent.input.action === 'rebind' ? 'rebind_failed' : null
      tx.appendAudit({ groupId: id, correlationId: intent.input.correlationId,
        action: 'aborted', candidate: intent.newId ?? null, error: intent.error ?? 'INTERRUPTED',
        observation: event && { groupId: id, event } })
    })
  }

  async function cleanup(row: LifecycleSnapshot, valid: Fence) {
    const { record, revision } = row
    const { groupId, canonical } = record
    let after: 'pending' | 'complete' = 'pending'
    try {
      await release(pair(record))
      await cleanFiles(ports, row)
      if (await ports.cleanGroupMemory({ groupId, canonical, revision }) === true) after = 'complete'
    } catch {
      // Keep the committed terminal marker. A fresh owner retry can resume.
    }
    await store.transaction(tx => {
      cas(tx, groupId, row, valid)
      const update = { groupId, state: 'deleted', revision, before: 'pending', after }
      check(is('CleanupUpdate', update))
      if (after === 'complete') tx.put(groups, groupId, { ...row, cleanup: after })
      tx.appendAudit(update)
    })
    return after
  }

  async function authorize(exec, command: LifecycleCommand & { sessionId?: SessionId }, row: LifecycleSnapshot | null) {
    const { groupId, action, sessionId } = command
    const { state = 'new', adminSessionId, entries = [] } = row?.record ?? {}
    const member = entries.find(b => b.role === 'member' && b.sessionId === sessionId)
    const facts = { groupId, state, adminSessionId, cleanup: row?.cleanup, memberSessionId: member?.sessionId,
      ...(action === 'add_member' && (await resolveSession(ports, sessionId)).status === 'live'
        ? { eligibleSessionId: sessionId } : {}) }
    const access = createAccess({ caller: ports.caller, facts: () => facts })
    const lookup: Omit<AuthorizationRequest, 'caller'> = { groupId, operation: action }
    if (sessionId) lookup.targetSessionId = sessionId
    const result = await access.authorize(exec, lookup)
    check(result.allowed, result.code)
  }

  async function mutate(row, input, newId) {
    const { groupId, action, sessionId } = input
    const record = row?.record
    const next = structuredClone(row) ?? { inactive: [], history: [] }
    if (action === 'delete_group') {
      Object.assign(next, await terminate(ports, record, row.revision + 1))
    } else if (action === 'create' || action === 'rebind') {
      if (record) {
        check(sameLocation(input.canonical, record.canonical), 'INVALID_TARGET')
        await verify(row)
        await release(pair(record))
      }
      const location = record?.canonical ?? input.canonical
      const cwd = await ports.cwd(location)
      await registry.createAdmin({ groupId, sessionId: newId, cwd, preset: 'standard' })
      owned.set(newId, runtime.live(newId))
      next.record = await publish(ports, groupId, record ?? null, record
        ? { action, sessionId: newId } : { action, adminSessionId: newId, canonical: location })
      paused(next, false, false)
      await verify(next)
    } else if (action === 'delete_admin_session' || action === 'absent' && sessionId === record.adminSessionId) {
      check(bound(record), 'INVALID_TRANSITION')
      await canonical(ports, record)
      if (action === 'delete_admin_session') {
        check(await status(record) !== 'absent', 'UNVERIFIED')
        const result = await registry.deleteAdmin(pair(record))
        if (!result.deleted || !('deletedIds' in result))
          throw Error(result.code === 'FOREIGN_HANDLE' ? 'HANDLE_BUSY' : 'DELETE_FAILED')
        next.deletedIds = result.deletedIds
      } else {
        const admin = registry.observations().find(r => r.sessionId === sessionId)
        check(admin?.state && ['owned', 'missing', 'deleted'].includes(admin.state), 'HANDLE_BUSY')
      }
      check(await status(record) === 'absent', 'UNVERIFIED')
      await canonical(ports, record)
      await release(pair(record))
      next.history.push(record.adminSessionId)
      next.record.state = 'pending_rebind'
      next.ownerPaused = next.adminArchived = false
    } else if (action === 'pause' || action === 'resume' || sessionId === record.adminSessionId) {
      check(bound(record), 'INVALID_TRANSITION')
      const actual = await status(record)
      held(record.adminSessionId)
      check(actual !== 'absent', 'UNVERIFIED')
      if (sessionId) check(actual === action, 'UNVERIFIED')
      await canonical(ports, record)
      paused(next, sessionId ? row.ownerPaused : action === 'pause', actual === 'archived')
    } else {
      const member = record.entries.find(b => b.role === 'member' && b.sessionId === sessionId)
      if (action === 'add_member' || action === 'remove_member') {
        await verify(row)
        if (action === 'add_member' && member) return next
        next.record = await publish(ports, groupId, record, member
          ? { action: 'remove', sessionId, bindingId: member.bindingId } : { action: 'add', sessionId })
        next.inactive = next.inactive.filter(b => b.sessionId !== sessionId)
        await verify(next)
      } else {
        check(member && member.bindingId === input.bindingId, 'INVALID_TARGET')
        check(await status(record, sessionId) === action, 'UNVERIFIED')
        const prior = row.inactive.find(b => b.bindingId === member.bindingId)
        check(!prior || prior.status !== 'absent' || action === 'absent', 'REVOKED')
        if (prior?.status !== action) {
          next.inactive = next.inactive.filter(b => b.sessionId !== sessionId)
          if (action !== 'live') next.inactive.push({ sessionId, bindingId: member.bindingId, status: action })
        }
      }
    }
    return next
  }

  async function execute(exec, input, observation: boolean, valid: Fence) {
    const { groupId, correlationId, expectedRevision, action } = input
    check(is('GroupId', groupId) && is('Identifier', correlationId) &&
      (expectedRevision === null || is('Revision', expectedRevision)), 'INVALID_INPUT')
    if (observation) {
      check(input.actor === 'runtime' && ['absent', 'archived', 'live'].includes(action) &&
        is('SessionId', input.sessionId) && input.profileId === profileId, 'INVALID_INPUT')
    } else {
      const { correlationId: _, expectedRevision: __, confirmed, ...command } = input
      check(is('LifecycleCommand', command) && command.actor === 'owner' &&
        (action === 'delete_group' ? confirmed === true : confirmed === undefined), 'INVALID_INPUT')
      check(equal(await ports.caller(exec), { kind: 'owner' }), 'FORBIDDEN')
    }
    const prior = await get(groupId)
    if (observation && (!prior || prior.record.state === 'deleted' ||
        prior.record.state === 'pending_rebind' && prior.record.adminSessionId === input.sessionId))
      return { ignored: true }
    const receipt = await store.transaction(tx => tx.get(receipts, key(input)))
    if (receipt) {
      check(equal(input, receipt.input), 'IDEMPOTENCY_CONFLICT')
      if (receipt.error) throw Object.assign(Error(receipt.error),
        { code: receipt.error, restartNeeded: receipt.error === 'HANDLE_BUSY' })
      return { ...receipt.result, ...(receipt.result.cleanup ? { cleanup: prior.cleanup } : {}), replay: true }
    }
    if (observation && (prior.revision !== expectedRevision || prior.record.entries.find(
          b => b.sessionId === input.sessionId)?.bindingId !== input.bindingId ||
        !is('BindingId', input.bindingId))) return { ignored: true }
    check((prior?.revision ?? null) === expectedRevision, 'VERSION_CONFLICT')
    if (!observation) {
      const { expectedRevision, correlationId, confirmed, ...command } = input
      await authorize(exec, command, prior)
    }
    const newId = ['create', 'rebind'].includes(action) ? randomUUID() : null
    await store.transaction(tx => {
      cas(tx, groupId, prior, valid)
      if (newId) {
        for (const { value: { record } } of tx.scan(groups))
          check(![...record.entries, ...record.revoked].some(b => b.sessionId === newId), 'INVALID_TARGET')
        tx.insert(reservations, newId, { groupId })
      }
      tx.insert(intents, groupId, { input, newId, steps: [] })
    })
    let next
    let result
    try {
      next = action === 'retry_cleanup' ? prior : await mutate(prior, input, newId)
      const changed = !equal(next, prior)
      if (changed) next.revision = (prior?.revision ?? 0) + 1
      const { revision, record } = next
      validateRecord(record, profileId, groupId)
      check(is('Revision', revision), 'VERSION_CONFLICT')
      const change = transition(prior, next, action)
      const event = change && { groupId, revision, transition: change }
      if (event) check(is('LifecycleEvent', event), 'INVALID_TRANSITION')
      result = { groupId, revision, state: record.state, changed }
      if (changed && input.sessionId && input.sessionId !== record.adminSessionId) {
        const name = ({ remove_member: 'member_removed', absent: 'member_deleted',
          archived: 'member_archived' })[action]
        if (name) {
          const { bindingId } = prior.record.entries.find(b => b.sessionId === input.sessionId)
          result.observation = { groupId, event: name, role: 'member', bindingId }
          check(is('LifecycleObservation', result.observation), 'INVALID_INPUT')
        }
      }
      if (newId) result.sessionId = newId
      if (event) result.event = event
      if (next.deletedIds) {
        result.deletedIds = next.deletedIds
        delete next.deletedIds
      }
      if (next.cleanup) result.cleanup = next.cleanup
      await store.transaction(tx => {
        cas(tx, groupId, prior, valid)
        check(equal(tx.get(intents, groupId)?.input, input), 'VERSION_CONFLICT')
        if (changed) tx.put(groups, groupId, next)
        tx.delete(intents, groupId)
        tx.insert(receipts, key(input), { input, result })
        tx.appendAudit({ action, correlationId, ...result })
      })
    } catch (error) {
      const code = error.code === 'FOREIGN_HANDLE' || error.message === 'HANDLE_BUSY'
        ? 'HANDLE_BUSY' : ['DELETE_FAILED', 'VERSION_CONFLICT', 'INVALID_TARGET', 'REVOKED',
          'INVALID_TRANSITION'].includes(error.message) ? error.message
          : newId ? 'BIND_FAILED' : 'UNVERIFIED'
      await store.transaction(tx => {
        const intent = tx.get(intents, groupId)
        if (intent) tx.put(intents, groupId, { ...intent, error: code })
      })
      await recover(groupId)
      throw Object.assign(Error(code, { cause: error }), { code, restartNeeded: code === 'HANDLE_BUSY' })
    }
    if (next.cleanup === 'pending') result.cleanup = await cleanup(next, valid)
    return result
  }

  async function reconcile(row, sessionId, valid) {
    const { record, revision } = row
    const entry = record.entries.find(b => b.sessionId === sessionId)
    const action = await status(record, sessionId)
    return execute(null, { groupId: record.groupId, action, sessionId, bindingId: entry.bindingId,
      profileId, actor: 'runtime', expectedRevision: revision, correlationId: randomUUID() }, true, valid)
  }

  // Revisit membership after interrupted or multi-ID runtime deletes. An
  // unreachable ordinary member must not disable unrelated members.
  async function reconcileMembers(groupId, valid) {
    let row = await get(groupId)
    for (const { role, sessionId, bindingId } of row.record.entries) {
      if (role !== 'member') continue
      const known = row.inactive.find(b => b.bindingId === bindingId)?.status ?? 'live'
      if (known === 'absent') continue
      let actual
      try { actual = await status(row.record, sessionId) }
      catch { continue }
      if (actual === known) continue
      await reconcile(row, sessionId, valid)
      row = await get(groupId)
    }
  }

  async function startup(valid) {
    const pending = await store.transaction(tx => tx.scan(intents))
    for (const { id } of pending) await recover(id)
    const rows = await store.transaction(tx => tx.scan(groups).map(({ id }) => read(tx, id, profileId)))
    const admins = rows.filter(row => bound(row.record))
    for (const { record } of admins) await canonical(ports, record)
    if (closed) throw new AdminRuntimeError('CLOSED')
    const restored = await registry.start(admins.map(({ record }) => pair(record)))
    if (closed) throw new AdminRuntimeError('CLOSED')
    for (const { sessionId, state } of restored)
      if (state === 'owned') owned.set(sessionId, runtime.live(sessionId))
    for (const row of admins) {
      const id = row.record.adminSessionId
      const actual = await status(row.record)
      if (actual === 'absent' || row.adminArchived !== (actual === 'archived'))
        await reconcile(row, id, valid)
      else await verify(row)
    }
    for (const { record } of rows)
      if (record.state !== 'deleted') await reconcileMembers(record.groupId, valid)
    check(valid() === true, 'UNVERIFIED')
    return restored
  }

  async function command(exec, input) {
    const request = structuredClone(input)
    return serialize(async valid => {
      const result = await execute(exec, request, false, valid)
      if (result.deletedIds && !result.replay) {
        const rows = await store.transaction(tx => tx.scan(groups))
        result.unresolved = []
        for (const { id } of rows) {
          for (const sessionId of new Set<SessionId>(result.deletedIds)) {
            const row = await get(id)
            if (!currentBinding(row, sessionId) &&
                !row.inactive.some(b => b.sessionId === sessionId && b.status === 'archived')) continue
            if (row.record.state === 'deleted') continue
            try {
              check(await status(row.record, sessionId) === 'absent', 'UNVERIFIED')
              await reconcile(row, sessionId, valid)
            }
            catch { result.unresolved.push({ groupId: id, sessionId }) }
          }
        }
      }
      return result
    })
  }

  return Object.freeze({
    start() {
      if (closed) return Promise.reject(new AdminRuntimeError('CLOSED'))
      starting ??= startOnce()
      return starting
    },
    close() {
      closed = true
      ready = false
      // Stop the restore loop now. Other in-flight operations drain in FIFO order.
      const draining = registry.phase === 'starting' ? registry.close() : tail.then(() => registry.close())
      const closing = Promise.allSettled([tail, draining]).then(([, disposal]) => {
        if (disposal.status === 'rejected') throw disposal.reason
        owned.clear()
      })
      tail = closing.catch(() => {})
      return closing
    },
    command,
    observe(input) {
      const fact = structuredClone(input)
      return serialize(valid => execute(null, fact, true, valid))
    },
    snapshot: (id: GroupId) => serialize<LifecycleSnapshot | null>(() => get(id)),
    identity,
    withGroup(id, expectedRevision, consume) {
      return serialize(async valid => {
        const row = await get(id)
        check(row && row.record.state !== 'deleted', 'DELETED')
        check(row.revision === expectedRevision, 'VERSION_CONFLICT')
        await verify(row)
        let open = true
        const run = apply => store.transaction(tx => {
          check(open && !tx.get(intents, id), 'UNVERIFIED')
          cas(tx, id, row, valid)
          return apply(tx)
        })
        try { return await consume(structuredClone(row), run, identity) }
        finally { open = false }
      })
    },
    work(exec, expectedRevision, condition, lookup, apply) {
      const [guard, request] = structuredClone([condition, lookup])
      return this.withGroup(guard.groupId, expectedRevision, (row, run) =>
        work(ports, identity, row, exec, guard, request, run, apply))
    },
  })
}
