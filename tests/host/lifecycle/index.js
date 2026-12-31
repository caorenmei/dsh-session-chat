import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync,
  readdirSync, unlinkSync, renameSync } from 'node:fs'
import { openStore } from '../../../src/host/store/index.js'
import { loadKey, nativeLocation, provisionKey } from '../../../src/host/identity/index.js'
import { digest } from '../../../src/host/identity/keys.js'
import { createLifecycle, allows, currentBinding } from '../../../src/host/lifecycle/index.js'
import { is } from '../../../packages/contracts/index.js'

const owner = {}
const member = { agent: { session: { id: 'm' } } }
const groupId = 'g'
const profileId = 'test'
async function fixture(t) {
  const base = process.cwd()
  const tmp = resolve('.tmp')
  mkdirSync(tmp, { recursive: true })
  const root = mkdtempSync(join(tmp, 'v04-m32-'))
  const dataDir = join(root, 'host')
  const cwd = join(root, 'workspace')
  mkdirSync(dataDir, { mode: 0o700 })
  mkdirSync(cwd)
  process.chdir(cwd)
  const config = { dataDir, workspaces: [cwd] }
  const pin = provisionKey(config)
  const canonical = nativeLocation('local', cwd)
  const sessions = new Map([['m', 'live']])
  const live = new Map()
  const calls = []
  const f = { sessions, live, calls, canonical, valid: true, cwd }
  const read = path => existsSync(path) ? readFileSync(path) : null
  function acquire({ sessionId, preset }) {
    assert.equal(preset, 'standard')
    const agent = { id: sessionId }
    live.set(sessionId, agent)
    return { agent }
  }
  const runtime = {
    read: id => f.header ?? (['live', 'archived'].includes(sessions.get(id)) ? 'present' : 'missing'),
    live: id => live.get(id),
    createOwnedAdmin(input) {
      assert.equal(input.cwd, cwd)
      calls.push('create')
      sessions.set(input.sessionId, 'live')
      return acquire(input)
    },
    resumeOwnedAdmin: acquire,
    disposeOwned({ agent }) {
      calls.push('release')
      if (live.get(agent.id) === agent) live.delete(agent.id)
    },
    permanentlyDelete(id) {
      calls.push('delete')
      if (f.refused) throw Error('busy')
      if (!f.unchanged) sessions.set(id, 'absent')
      if (f.multi) sessions.set('m', 'absent')
      return f.multi ? [id, 'm'] : [id]
    },
  }
  const ports = {
    profileId, runtime, key: () => loadKey(config, pin),
    cwd: () => cwd, fence: task => task(() => f.valid),
    async target(lookup, identity) {
      const facts = await f.store.transaction(tx => tx.get('fixture', 'facts'))
      return { current: facts.current, identity: await identity.query(member, lookup.groupId) }
    },
    caller: exec => exec === owner ? { kind: 'owner' } : exec === member
      ? { kind: 'session', sessionId: 'm', location: canonical } : undefined,
    sessionCaller: exec => exec.agent.session.id,
    async resolve(sessionId) {
      if (f.onResolve) await f.onResolve()
      const status = sessions.get(sessionId)
      return { sessionId, profileId, status, owned: true, ...(status === 'absent' ? {} : { location: canonical }) }
    },
    files(location) {
      if (f.offline) throw Error('offline')
      assert.deepEqual(location, canonical)
      return {
        profileId, location, read, list: () => readdirSync(cwd),
        writeAtomic(path, bytes, expected) {
          const raw = read(path)
          if ((raw ? digest(raw) : null) !== expected) return false
          if (f.failAt && --f.failAt === 0) {
            f.offline = f.crash
            throw Error('fault')
          }
          mkdirSync(path.split('/')[0], { recursive: true })
          writeFileSync('stage', bytes)
          renameSync('stage', path)
          if (f.interrupt) f.valid = false
          return true
        },
        async removeAtomic(path, expected) {
          if (f.removeFail) return false
          if (f.onRemove) await f.onRemove()
          assert.equal(digest(read(path)), expected)
          unlinkSync(path)
          return true
        },
      }
    },
    cleanGroupMemory: () => { calls.push('memory'); return !f.memoryFail },
    workFacts: (_, tx) => tx.get('fixture', 'facts'),
  }
  f.replace = () => {
    f.api = createLifecycle({ ...ports, store: f.store })
  }
  f.ports = ports
  f.open = async () => {
    f.store = openStore(dataDir)
    f.replace()
    return f.api.start()
  }
  f.close = async () => { await f.api.close(); await f.store.close() }
  t.after(async () => {
    try { await f.close() }
    finally {
      process.chdir(base)
      assert.ok(root.startsWith(join(tmp, 'v04-m32-')))
      rmSync(root, { recursive: true, force: true })
    }
  })
  await f.open()
  f.row = () => f.api.snapshot(groupId)
  f.request = (action, expectedRevision, fields = {}) => ({
    groupId, actor: 'owner', correlationId: randomUUID(), expectedRevision, action,
    ...(['create', 'rebind'].includes(action) ? { mode: 'group', canonical } : {}), ...fields,
  })
  f.cmd = async (action, fields) => f.api.command(owner,
    f.request(action, (await f.row())?.revision ?? null, fields))
  f.event = async (action, sessionId = f.id) => {
    const { revision, record } = await f.row()
    return { profileId, actor: 'runtime', action, sessionId, expectedRevision: revision, groupId,
      correlationId: randomUUID(), bindingId: record.entries.find(b => b.sessionId === sessionId)?.bindingId }
  }
  f.observe = async (...args) => f.api.observe(await f.event(...args))
  f.create = async () => { f.id = (await f.cmd('create')).sessionId }
  f.lose = () => f.cmd('delete_admin_session', { sessionId: f.id })
  f.add = () => f.cmd('add_member', { sessionId: 'm' })
  f.end = () => f.cmd('delete_group', { confirmed: true })
  return f
}

test('close before start permanently rejects startup', async t => {
  const f = await fixture(t)
  await f.api.close()
  f.replace()
  const closing = f.api.close()
  await assert.rejects(f.api.start(), { code: 'CLOSED' })
  await closing
  await assert.rejects(f.api.start(), { code: 'CLOSED' })
  await assert.rejects(f.row(), /NOT_READY/)
  assert.equal(f.live.size, 0)
})

test('close during resume drains a late handle and rejects the shared barrier', async t => {
  const f = await fixture(t)
  await f.create()
  await f.api.close()
  const entered = Promise.withResolvers()
  const late = Promise.withResolvers()
  const resume = f.ports.runtime.resumeOwnedAdmin
  f.ports.runtime.resumeOwnedAdmin = async input => {
    entered.resolve()
    await late.promise
    return resume(input)
  }
  f.replace()
  const starting = f.api.start()
  assert.equal(f.api.start(), starting)
  const rejected = assert.rejects(starting, { code: 'CLOSED' })
  await entered.promise
  const queued = assert.rejects(f.row(), /NOT_READY/)
  const closing = f.api.close()
  await assert.rejects(f.api.start(), { code: 'CLOSED' })
  late.resolve()
  await Promise.all([closing, rejected, queued])
  assert.equal(f.live.size, 0)
  assert.deepEqual(f.calls, ['create', 'release', 'release'])
  await assert.rejects(f.api.start(), { code: 'CLOSED' })
  f.replace()
  const restored = await f.api.start()
  assert.equal(restored[0].held, true)
  assert.ok(f.live.has(f.id))
  assert.equal((await f.row()).record.state, 'active')
})

test('close after resume but before fence exit prevents readiness', async t => {
  const f = await fixture(t)
  await f.create()
  await f.api.close()
  const resumed = Promise.withResolvers()
  const exit = Promise.withResolvers()
  f.ports.fence = async task => {
    const result = await task(() => true)
    resumed.resolve()
    await exit.promise
    return result
  }
  f.replace()
  const rejected = assert.rejects(f.api.start(), { code: 'CLOSED' })
  await resumed.promise
  assert.ok(f.live.has(f.id))
  const closing = f.api.close()
  exit.resolve()
  await Promise.all([closing, rejected])
  assert.equal(f.live.size, 0)
  await assert.rejects(f.row(), /NOT_READY/)
})

test('ready instance stays closed across disposal failure and retry', async t => {
  const f = await fixture(t)
  await f.create()
  const dispose = f.ports.runtime.disposeOwned
  f.ports.runtime.disposeOwned = () => { throw Error('busy') }
  const closing = f.api.close()
  await assert.rejects(f.api.start(), { code: 'CLOSED' })
  await assert.rejects(closing, /Admin disposal failed/)
  assert.ok(f.live.has(f.id))
  await assert.rejects(f.api.start(), { code: 'CLOSED' })
  f.ports.runtime.disposeOwned = dispose
  await f.api.close()
  assert.equal(f.live.size, 0)
  await assert.rejects(f.api.start(), { code: 'CLOSED' })
  await assert.rejects(f.row(), /NOT_READY/)
})

test('owner-only create, closed inputs, mode, correlation, CAS and restart', async t => {
  const f = await fixture(t)
  const input = f.request('create', null)
  await assert.rejects(f.api.command({}, input), /FORBIDDEN/)
  for (const extra of [{ mode: 'fork' }, { sessionId: 'm' }, { actor: 'member' }])
    await assert.rejects(f.api.command(owner, { ...input, ...extra }))
  const result = await f.api.command(owner, input)
  assert.ok(is('LifecycleEvent', result.event))
  assert.equal((await f.api.command(owner, input)).replay, true)
  await assert.rejects(f.api.command(owner, f.request('pause', 2)), /VERSION_CONFLICT/)
  await assert.rejects(f.api.command(owner, { ...input, action: 'rebind' }), /IDEMPOTENCY_CONFLICT/)
  await f.close()
  await f.open()
  assert.ok(f.live.has(result.sessionId))
  assert.equal((await f.api.command(owner, input)).replay, true)
  assert.deepEqual(f.calls, ['create', 'release'])
})

test('independent pause causes, ignored late events and no archive deletion', async t => {
  const f = await fixture(t)
  await f.create()
  const stale = await f.event('live')
  await f.cmd('pause')
  f.sessions.set(f.id, 'archived')
  const event = await f.event('archived')
  await f.api.observe(event)
  assert.ok((await f.api.observe(event)).replay)
  assert.equal((await f.cmd('resume')).state, 'paused')
  assert.ok((await f.api.observe(stale)).ignored)
  f.sessions.set(f.id, 'live')
  assert.equal((await f.observe('live')).state, 'active')
  f.sessions.set(f.id, 'archived')
  assert.equal((await f.observe('archived')).state, 'paused')
  assert.equal((await f.lose()).state, 'pending_rebind')
  assert.deepEqual(f.calls, ['create', 'release', 'delete'])
})

for (const fault of ['refused', 'unchanged', 'foreign']) {
  test('permanent delete fails closed on ' + fault, async t => {
    const f = await fixture(t)
    await f.create()
    if (fault === 'foreign') f.live.set(f.id, { id: f.id })
    else f[fault] = true
    const request = f.request('delete_admin_session', 1, { sessionId: f.id })
    const error = fault === 'foreign' ? /HANDLE_BUSY/ : /DELETE_FAILED/
    await assert.rejects(f.api.command(owner, request), error)
    await assert.rejects(f.api.command(owner, request), error)
    assert.equal((await f.row()).record.state, 'active')
    assert.equal(f.calls.filter(c => c === 'delete').length, fault === 'foreign' ? 0 : 1)
    await assert.rejects(f.api.withGroup(groupId, 1, () => {}), /HANDLE_BUSY/)
  })
}

test('missing alone, contradictory header, live agent and invalid file cannot prove absence', async t => {
  const f = await fixture(t)
  await f.create()
  f.sessions.delete(f.id)
  f.live.delete(f.id)
  await assert.rejects(f.observe('absent'))
  f.sessions.set(f.id, 'absent')
  f.header = 'present'
  await assert.rejects(f.observe('absent'))
  f.header = undefined
  f.live.set(f.id, { id: f.id })
  await assert.rejects(f.observe('absent'), /HANDLE_BUSY/)
  f.live.delete(f.id)
  const path = 'g-67/group.json'
  const raw = readFileSync(path)
  writeFileSync(path, '{}')
  await assert.rejects(f.observe('absent'))
  assert.equal((await f.row()).revision, 1)
  writeFileSync(path, raw)
  assert.equal((await f.observe('absent')).state, 'pending_rebind')
  assert.equal(currentBinding(await f.row(), f.id), undefined)
  assert.ok((await f.observe('live')).ignored)
})

test('startup distinguishes unknown from permanent absence and reconciles archive', async t => {
  const f = await fixture(t)
  await f.create()
  await f.close()
  f.sessions.set(f.id, 'archived')
  await f.open()
  assert.equal((await f.row()).record.state, 'paused')
  await f.close()
  f.sessions.delete(f.id)
  await assert.rejects(f.open())
  await f.close()
  f.sessions.set(f.id, 'absent')
  await f.open()
  assert.equal((await f.row()).record.state, 'pending_rebind')
})

test('rebind only at original location, publication compensation, exactly one winner', async t => {
  const f = await fixture(t)
  await f.create()
  await f.add()
  const binding = currentBinding(await f.row(), 'm')
  await f.lose()
  const old = await f.row()
  await assert.rejects(f.cmd('rebind', { canonical: { ...f.canonical, directoryId: 'other' } }))
  await assert.rejects(f.cmd('rebind', { sessionId: 'm' }))
  await assert.rejects(f.api.command(member, f.request('rebind', old.revision)))
  f.offline = true
  await assert.rejects(f.cmd('rebind'))
  f.offline = false
  for (const step of [1, 2, 3, 4, 5]) {
    f.failAt = step
    await assert.rejects(f.cmd('rebind'), /BIND_FAILED/)
    assert.equal(f.live.size, 0)
    assert.deepEqual(await f.row(), old)
    assert.equal((await f.api.identity.query(member, groupId)).role, 'member')
  }
  const requests = [1, 2].map(() => f.request('rebind', old.revision))
  const results = await Promise.allSettled(requests.map(r => f.api.command(owner, r)))
  assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected'])
  const row = await f.row()
  assert.equal(row.record.state, 'active')
  assert.deepEqual(row.history, [f.id])
  assert.notEqual(row.record.adminSessionId, f.id)
  assert.deepEqual(currentBinding(row, 'm'), binding)
  assert.equal(f.live.size, 1)
  assert.ok(row.record.revoked.some(b => b.sessionId === f.id))
})

test('journal recovers interrupted publication across SQLite reopen', async t => {
  const f = await fixture(t)
  await f.create()
  await f.add()
  await f.lose()
  f.crash = true
  f.failAt = 3
  await assert.rejects(f.cmd('rebind'))
  assert.equal((await f.api.identity.query(member, groupId)).role, 'unknown')
  await f.close()
  f.offline = false
  await f.open()
  assert.equal((await f.api.identity.query(member, groupId)).state, 'pending_rebind')
  assert.equal((await f.cmd('rebind')).state, 'active')
})

test('external generation invalidated before commit rolls binding back', async t => {
  const f = await fixture(t)
  await f.create()
  await f.lose()
  f.interrupt = true
  await assert.rejects(f.cmd('rebind'))
  f.valid = true
  f.interrupt = false
  assert.equal((await f.row()).record.state, 'pending_rebind')
  assert.equal((await f.cmd('rebind')).state, 'active')
})

test('signed termination precedes release and cleanup, retries survive reopen', async t => {
  const f = await fixture(t)
  await f.create()
  await f.add()
  const event = await f.event('archived')
  await assert.rejects(f.cmd('delete_group'))
  f.offline = true
  const result = await f.end()
  assert.equal(result.cleanup, 'pending')
  assert.deepEqual(f.calls, ['create', 'release'])
  assert.equal(f.sessions.get(f.id), 'live')
  assert.equal(f.sessions.get('m'), 'live')
  const row = await f.row()
  assert.ok(is('SignatureEnvelope', row.tombstone))
  assert.equal(currentBinding(row, f.id), undefined)
  assert.equal(currentBinding(row, 'm'), undefined)
  await f.close()
  await f.open()
  assert.equal(f.live.size, 0)
  assert.ok((await f.api.observe(event)).ignored)
  f.offline = false
  f.removeFail = true
  assert.equal((await f.cmd('retry_cleanup')).cleanup, 'pending')
  f.removeFail = false
  f.onRemove = async () => {
    const saved = await f.store.transaction(tx => tx.get('lifecycle.groups', groupId))
    assert.deepEqual(saved.tombstone, JSON.parse(readFileSync('g-67/tombstone.json')))
    assert.equal(saved.record.state, 'deleted')
  }
  f.memoryFail = true
  assert.equal((await f.cmd('retry_cleanup')).cleanup, 'pending')
  f.memoryFail = false
  assert.equal((await f.cmd('retry_cleanup')).cleanup, 'complete')
  assert.deepEqual(readdirSync('g-67'), ['tombstone.json'])
  await assert.rejects(f.cmd('retry_cleanup'))
  assert.equal((await f.api.identity.query(member, groupId)).state, 'deleted')
  await assert.rejects(f.cmd('create'))
  assert.ok(!f.calls.includes('delete'))
})

test('member archive and deletion affect only exact generation', async t => {
  const f = await fixture(t)
  await f.create()
  await f.add()
  const old = await f.event('absent', 'm')
  const row = await f.row()
  await f.add()
  assert.deepEqual(await f.row(), row)
  f.sessions.set('m', 'archived')
  await f.observe('archived', 'm')
  assert.equal(currentBinding(await f.row(), 'm'), undefined)
  f.sessions.set('m', 'live')
  await f.observe('live', 'm')
  assert.ok(currentBinding(await f.row(), 'm'))
  await f.cmd('remove_member', { sessionId: 'm' })
  await f.add()
  assert.ok((await f.api.observe({ ...old, expectedRevision: (await f.row()).revision })).ignored)
  f.sessions.set('m', 'absent')
  await f.observe('absent', 'm')
  assert.equal(currentBinding(await f.row(), 'm'), undefined)
  assert.equal((await f.row()).record.state, 'active')
  assert.ok(f.live.has(f.id))
})

const actions = ['create', 'resume', 'pause', 'rebind', 'delete_group', 'delete_admin_session',
  'retry_cleanup', 'add_member', 'remove_member']
const legal = {
  new: ['create'],
  active: ['pause', 'delete_admin_session', 'delete_group', 'add_member', 'remove_member'],
  paused: ['resume', 'delete_admin_session', 'delete_group'],
  pending_rebind: ['rebind', 'delete_group'],
  deleted: [],
}
for (const state of Object.keys(legal)) {
  test('command matrix including terminal rejection in ' + state, async t => {
    const f = await fixture(t)
    if (state !== 'new') {
      await f.create()
      await f.add()
    }
    if (state === 'paused') await f.cmd('pause')
    if (state === 'pending_rebind') await f.lose()
    if (state === 'deleted') await f.end()
    const before = await f.row()
    for (const action of actions.filter(a => !legal[state].includes(a))) {
      const extra = action.endsWith('member') ? { sessionId: 'm' } :
        action === 'delete_admin_session' ? { sessionId: f.id ?? 'admin' } :
          action === 'delete_group' ? { confirmed: true } : {}
      await assert.rejects(f.cmd(action, extra), action)
      assert.deepEqual(await f.row(), before)
    }
    if (state === 'active') await assert.rejects(f.cmd('remove_member', { sessionId: f.id }))
    if (state === 'paused') {
      assert.equal((await f.cmd('resume')).state, 'active')
      await f.cmd('pause')
    }
    if (legal[state].includes('delete_group')) {
      const end = await f.end()
      assert.ok(is('LifecycleEvent', end.event))
      assert.equal(end.cleanup, 'complete')
      assert.equal(end.event.transition.from, state)
    }
  })
}

test('work policy for every state and operation', () => {
  for (const state of [...Object.keys(legal), 'unknown', 'conflict', 'unverified']) {
    for (const op of ['send_public', 'send_private', 'claim', 'dispatch', 'wake', 'retry', 'reply'])
      assert.equal(allows(state, op), state === 'active')
    for (const op of ['recover_claim', 'submit_result'])
      assert.equal(allows(state, op), ['active', 'paused', 'pending_rebind'].includes(state))
  }
})

const counter = { used: 1, limit: 2 }
const before = { chainId: 'chain', humanRootMessageId: 'root', hops: counter, deliveries: counter,
  rate: counter, quota: counter, windowStartMs: 0, windowDurationMs: 10 }
const policy = { hops: 2, rate: 2, quota: 2, deliveries: 2, windowDurationMs: 10, quotaUnit: 'credit',
  costs: { reply: 1, dispatch: 1, wake: 1, claim: 1, retry: 1 } }
const after = { ...before, rate: { used: 2, limit: 2 }, quota: { used: 2, limit: 2 } }
const automation = { operation: 'claim', deliveryCount: 0, policy, nowMs: 5, charge: { before, after } }

async function queue(f) {
  await f.create()
  await f.add()
  const row = await f.row()
  const { sessionId, bindingId, location } = currentBinding(row, 'm')
  const current = { sessionId, bindingId }
  const item = { groupId, deliveryId: 'd', recipient: current, source: { messageId: 'root' },
    chainId: 'chain', status: 'queued', memory: {} }
  await f.store.transaction(tx => tx.insert('fixture', 'facts', { current, location, item }))
  f.claim = () => f.api.work(member, row.revision, { groupId, operation: 'claim', automation, state: 'active' },
    { groupId, operation: 'claim', deliveryId: 'd' }, tx => {
      const facts = tx.get('fixture', 'facts')
      facts.grant = { key: { recipient: current, deliveryId: 'd' }, claimId: 'grant' }
      facts.item.status = 'claimed'
      tx.put('fixture', 'facts', facts)
    })
  f.use = async (operation, claimId = 'grant') => {
    const { revision, record } = await f.row()
    return f.api.work(member, revision, { groupId, state: record.state, operation, existingClaimId: claimId },
      { groupId, operation: operation === 'recover_claim' ? 'claim' : operation, deliveryId: 'd', claimId },
      (tx, request, gate) => {
        assert.equal(gate.followOn, false)
        tx.appendAudit({ operation })
      })
  }
  return row
}

test('real access, exact grant recovery and result through pause and pending', async t => {
  const f = await fixture(t)
  await queue(f)
  assert.ok((await f.claim()).allowed)
  assert.equal((await f.claim()).allowed, false)
  for (const suspend of [() => f.cmd('pause'), f.lose]) {
    await suspend()
    assert.ok((await f.use('recover_claim')).allowed)
    assert.ok((await f.use('submit_result')).allowed)
    assert.equal((await f.use('recover_claim', 'other')).allowed, false)
    const row = await f.row()
    await assert.rejects(f.api.work(member, row.revision,
      { groupId, operation: 'claim', automation, state: 'active' },
      { groupId, operation: 'claim', deliveryId: 'd' }, () => assert.fail()), /INVALID_TRANSITION/)
  }
  await f.cmd('rebind')
  await f.cmd('remove_member', { sessionId: 'm' })
  await f.add()
  assert.equal((await f.use('recover_claim')).allowed, false)
  assert.equal((await f.use('submit_result')).allowed, false)
})

for (const action of ['remove_member', 'delete_admin_session']) {
  test(action + ' wins before claim and leaves queued work intact', async t => {
    const f = await fixture(t)
    const row = await queue(f)
    const request = f.request(action, row.revision, { sessionId: action === 'remove_member' ? 'm' : f.id })
    const results = await Promise.allSettled([f.api.command(owner, request), f.claim()])
    assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected'])
    const facts = await f.store.transaction(tx => tx.get('fixture', 'facts'))
    assert.equal(facts.item.status, 'queued')
    assert.equal(facts.grant, undefined)
  })
}

for (const winner of ['delete_group', 'rebind']) {
  test(winner + ' wins rebind vs termination at one generation', async t => {
    const f = await fixture(t)
    await f.create()
    const { revision } = await f.lose()
    const end = f.request('delete_group', revision, { confirmed: true })
    const bind = f.request('rebind', revision)
    const requests = winner === 'delete_group' ? [end, bind] : [bind, end]
    const results = await Promise.allSettled(requests.map(r => f.api.command(owner, r)))
    assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected'])
    assert.equal((await f.row()).record.state, winner === 'delete_group' ? 'deleted' : 'active')
  })
}

test('every returned permanent deletion is reconciled for the exact binding', async t => {
  const f = await fixture(t)
  await f.create()
  await f.add()
  f.multi = true
  const result = await f.lose()
  assert.deepEqual(result.unresolved, [])
  assert.deepEqual(result.deletedIds, [f.id, 'm'])
  const row = await f.row()
  assert.equal(row.record.state, 'pending_rebind')
  assert.equal(row.inactive[0].status, 'absent')
  assert.equal(currentBinding(row, 'm'), undefined)
})

test('restart reconciles member loss and foreign admin restore refuses startup', async t => {
  const f = await fixture(t)
  await f.create()
  await f.add()
  await f.close()
  f.sessions.set('m', 'absent')
  f.live.set(f.id, { id: f.id })
  await assert.rejects(f.open(), error => error.errors[0].code === 'FOREIGN_HANDLE')
  await assert.rejects(f.row(), /NOT_READY/)
  await f.close()
  f.live.delete(f.id)
  await f.open()
  assert.equal(currentBinding(await f.row(), 'm'), undefined)
  assert.equal((await f.row()).record.state, 'active')
})

test('late SQLite generation change defeats final CAS', async t => {
  const f = await fixture(t)
  await f.create()
  f.onResolve = async () => {
    f.onResolve = undefined
    await f.store.transaction(tx => {
      const row = tx.get('lifecycle.groups', groupId)
      tx.put('lifecycle.groups', groupId, { ...row, revision: 2 })
    })
  }
  await assert.rejects(f.cmd('pause'), /VERSION_CONFLICT/)
  assert.equal((await f.row()).record.state, 'active')
  assert.equal((await f.row()).revision, 2)
})

test('targeted owner work requires current signed recipient and valid outer fence', async t => {
  const f = await fixture(t)
  const row = await queue(f)
  let applied = 0
  const send = () => f.api.work(owner, row.revision, { groupId, operation: 'send_private', state: 'active' },
    { groupId, operation: 'send_private', targetSessionId: 'm' }, () => { applied++ })
  assert.ok((await send()).allowed)
  f.valid = false
  await assert.rejects(send(), /UNVERIFIED/)
  f.valid = true
  f.sessions.set('m', 'archived')
  await assert.rejects(send(), /UNVERIFIED/)
  assert.equal(applied, 1)
})

test('claim before removal preserves history while further access is denied', async t => {
  const f = await fixture(t)
  const row = await queue(f)
  const remove = f.request('remove_member', row.revision, { sessionId: 'm' })
  const [claim, removed] = await Promise.all([f.claim(), f.api.command(owner, remove)])
  assert.ok(claim.allowed)
  assert.equal(removed.observation.event, 'member_removed')
  assert.equal((await f.use('submit_result')).allowed, false)
  const facts = await f.store.transaction(tx => tx.get('fixture', 'facts'))
  assert.equal(facts.grant.claimId, 'grant')
  assert.equal(facts.item.status, 'claimed')
})

test('unarchive alone cannot clear an owner pause', async t => {
  const f = await fixture(t)
  await f.create()
  await f.cmd('pause')
  f.sessions.set(f.id, 'archived')
  await f.observe('archived')
  f.sessions.set(f.id, 'live')
  await f.observe('live')
  assert.equal((await f.row()).record.state, 'paused')
  assert.equal((await f.cmd('resume')).state, 'active')
})

test('conflicting file blocks cleanup and stale signed files cannot restore a deleted group', async t => {
  const f = await fixture(t)
  await f.create()
  await f.add()
  const dir = 'g-67/'
  const original = readdirSync(dir).map(name => [dir + name, readFileSync(dir + name)])
  writeFileSync(dir + 'group.json', 'external edit')
  writeFileSync(dir + 'member.md', 'personal')
  assert.equal((await f.end()).cleanup, 'pending')
  assert.equal(readFileSync(dir + 'group.json', 'utf8'), 'external edit')
  for (const [path, bytes] of original) writeFileSync(path, bytes)
  unlinkSync(dir + 'tombstone.json')
  await f.close()
  await f.open()
  assert.equal((await f.row()).record.state, 'deleted')
  assert.equal((await f.api.identity.query(member, groupId)).role, 'unknown')
  await assert.rejects(f.cmd('create'))
  assert.equal((await f.cmd('retry_cleanup')).cleanup, 'complete')
  assert.equal(readFileSync(dir + 'member.md', 'utf8'), 'personal')
})
