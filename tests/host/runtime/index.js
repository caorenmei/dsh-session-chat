import test from 'node:test'
import assert from 'node:assert/strict'
import { is } from '../../../packages/contracts/index.js'
import { AdminHandleRegistry, createDshPort } from '../../../src/host/runtime/index.js'

const a = { groupId: 'g', sessionId: 'a' }
const b = { groupId: 'h', sessionId: 'b' }
const create = { ...a, cwd: '/work' }

function fixture(ids = ['a', 'b']) {
  const live = new Map()
  const sessions = new Set(ids)
  const calls = []
  function acquire(id) {
    assert.ok(!live.has(id))
    const agent = { id }
    live.set(id, agent)
    return { agent }
  }
  const port = {
    live: id => live.get(id),
    read: id => sessions.has(id) ? 'present' : 'missing',
    resumeOwnedAdmin({ sessionId: id }) {
      calls.push('resume ' + id)
      assert.ok(sessions.has(id))
      return acquire(id)
    },
    createOwnedAdmin({ sessionId: id }) {
      calls.push('create ' + id)
      assert.ok(!sessions.has(id))
      sessions.add(id)
      return acquire(id)
    },
    disposeOwned({ agent }) {
      calls.push('dispose ' + agent.id)
      if (live.get(agent.id) === agent) live.delete(agent.id)
    },
    permanentlyDelete(id) {
      calls.push('delete ' + id)
      assert.ok(!live.has(id))
      assert.ok(sessions.delete(id))
      return [id]
    }
  }
  return { r: new AdminHandleRegistry(port), port, sessions, live, calls }
}

function pause(port, method) {
  const entered = Promise.withResolvers()
  const gate = Promise.withResolvers()
  const original = port[method]
  port[method] = async (...args) => {
    entered.resolve()
    await gate.promise
    return original(...args)
  }
  return { entered: entered.promise, finish: gate.resolve }
}

test('one startup plan, duplicates collapse, no ready or delete until final resume', async () => {
  const { r, port, calls } = fixture()
  await assert.rejects(r.deleteAdmin(a), { code: 'NOT_READY' })
  const original = port.resumeOwnedAdmin
  const gate = pause(port, 'resumeOwnedAdmin')
  const gated = port.resumeOwnedAdmin
  port.resumeOwnedAdmin = x => x.sessionId === 'b' ? gated(x) : original(x)
  const startup = r.start([b, a, a])
  assert.equal(r.start([a, b]), startup)
  await gate.entered
  assert.equal(r.phase, 'starting')
  await assert.rejects(r.start([a]), { code: 'START_CONFLICT' })
  await assert.rejects(r.deleteAdmin(a), { code: 'NOT_READY' })
  await assert.rejects(r.createAdmin(create), { code: 'NOT_READY' })
  gate.finish()
  assert.deepEqual((await startup).map(row => row.state), ['owned', 'owned'])
  assert.equal(r.start([a,b]), startup)
  assert.equal(r.phase, 'ready')
  assert.deepEqual(calls, ['resume a', 'resume b'])
  await r.close()
})

test('conflicting groups or sessions and unsupported presets rejected before acquisition', async () => {
  const { r, calls } = fixture()
  for (const other of [{ ...b, sessionId: 'a' }, { ...a, sessionId: 'b' }]) {
    await assert.rejects(r.start([a, other]), { code: 'ADMIN_CONFLICT' })
  }
  await assert.rejects(r.start([{ ...a, preset: 'custom' }]), { code: 'INVALID_ADMIN' })
  assert.deepEqual(calls, [])
})

const closedDuringStartup = error =>
  error instanceof AggregateError && error.errors.some(e => e.code === 'CLOSED')

test('close before start or before the first restore turn prevents all inspection', async () => {
  for (const queued of [false, true]) {
    const { r, calls } = fixture()
    const startup = queued && r.start([a])
    const closing = r.close()
    await assert.rejects(r.start([a]), { code: 'CLOSED' })
    if (queued) await assert.rejects(startup, closedDuringStartup)
    await closing
    await assert.rejects(r.start([a]), { code: 'CLOSED' })
    assert.equal(r.phase, 'closed')
    assert.deepEqual(r.observations(), [])
    assert.deepEqual(calls, [])
  }
})

for (const timing of ['sync', 'microtask']) {
  for (const check of ['acquisition', 'final']) {
    test(`close at ${check} live check (${timing}) cancels shared startup before ready`, async () => {
      const { r, port, live, calls } = fixture()
      const phases = []
      let checks = 0
      let closing
      function shutdown() {
        phases.push(r.phase)
        closing = r.close()
        phases.push(r.phase)
      }
      port.live = id => {
        const agent = live.get(id)
        if (agent && ++checks === (check === 'acquisition' ? 1 : 2)) {
          if (timing === 'sync') shutdown()
          else queueMicrotask(shutdown)
        }
        return agent
      }
      const dispose = port.disposeOwned
      port.disposeOwned = handle => {
        phases.push(r.phase)
        dispose(handle)
      }
      const startup = r.start([a])
      assert.equal(r.start([a]), startup)
      await assert.rejects(startup, closedDuringStartup)
      await closing
      assert.deepEqual(phases, ['starting', 'closing', 'closing'])
      assert.equal(r.phase, 'closed')
      assert.equal(live.size, 0)
      assert.deepEqual(calls, ['resume a', 'dispose a'])
    })
  }
}

test('close during header confirmation stops recovery before resume', async () => {
  const { r, port, calls } = fixture()
  const gate = pause(port, 'read')
  const startup = r.start([a, b])
  await gate.entered
  const closing = r.close()
  gate.finish()
  await assert.rejects(startup, closedDuringStartup)
  await closing
  assert.deepEqual(calls, [])
  assert.equal(r.phase, 'closed')
})

test('close during failed restore rollback preserves both failure and cancellation', async () => {
  const { r, port, live, calls } = fixture()
  const peer = { id: 'b' }
  live.set('b', peer)
  const gate = pause(port, 'disposeOwned')
  const startup = r.start([a, b])
  await gate.entered
  const closing = r.close()
  gate.finish()
  await assert.rejects(startup, error => {
    assert.deepEqual(error.errors.map(e => e.code), ['FOREIGN_HANDLE', 'CLOSED'])
    return true
  })
  await closing
  assert.equal(r.phase, 'closed')
  assert.equal(live.get('b'), peer)
  assert.deepEqual(calls, ['resume a', 'dispose a'])
})

test('close during resume drains late handle, blocks startup and deletion', async () => {
  const { r, port, calls, live } = fixture()
  const gate = pause(port, 'resumeOwnedAdmin')
  const startup = r.start([a, b])
  await gate.entered
  const closing = r.close()
  assert.equal(r.close(), closing)
  await assert.rejects(r.deleteAdmin(a), { code: 'CLOSED' })
  gate.finish()
  await assert.rejects(startup, closedDuringStartup)
  await closing
  assert.equal(r.phase, 'closed')
  assert.equal(live.size, 0)
  assert.deepEqual(calls, ['resume a', 'dispose a'])
  await assert.rejects(r.deleteAdmin(a), { code: 'CLOSED' })
  await assert.rejects(r.start([]), { code: 'CLOSED' })
})

test('foreign live blocks restore, rollback releases successful IDs on both sides', async () => {
  const { r, calls, live } = fixture(['a', 'b', 'c'])
  live.set('b', { id: 'b' })
  await assert.rejects(r.start([a,b,{ groupId: 'i', sessionId: 'c' }]), e => e.errors[0].code === 'FOREIGN_HANDLE')
  assert.equal(r.phase, 'failed')
  assert.equal(r.observations()[1].state, 'foreign')
  await assert.rejects(r.deleteAdmin(b), { code: 'NOT_READY' })
  await r.close()
  assert.deepEqual(calls, ['resume a', 'resume c', 'dispose a', 'dispose c'])
  assert.deepEqual([...live.keys()], ['b'])
})

test('resume exception surfaces, cleanup failure retained and retried on unload', async () => {
  const { r, port, live } = fixture()
  const resume = port.resumeOwnedAdmin
  port.resumeOwnedAdmin = x => {
    if (x.sessionId === 'b') throw Error('preset')
    return resume(x)
  }
  const dispose = port.disposeOwned
  port.disposeOwned = () => { throw Error('busy') }
  await assert.rejects(r.start([a,b]), e => {
    assert.deepEqual(e.errors.map(x => x.code), ['RESTORE_FAILED','DISPOSE_FAILED'])
    return true
  })
  await assert.rejects(r.close(), AggregateError)
  await assert.rejects(r.start([a,b]), { code: 'CLOSED' })
  port.disposeOwned = dispose
  await r.close()
  assert.equal(live.size, 0)
})

test('foreign replacement even with same id blocks delete and survives cleanup', async () => {
  const { r, live, calls } = fixture()
  await r.start([a])
  const peer = { id: 'a' }
  live.set('a', peer)
  const result = await r.deleteAdmin(a)
  assert.equal(result.code, 'FOREIGN_HANDLE')
  assert.equal(result.deleted, false)
  assert.equal(result.observation.event, 'handle_busy')
  assert.ok(is('LifecycleObservation', result.observation))
  assert.deepEqual(calls, ['resume a'])
  await r.close()
  assert.equal(live.get('a'), peer)
})

test('foreign load during disposal blocks permanent delete', async () => {
  const { r, port, live, calls } = fixture()
  await r.start([a])
  const dispose = port.disposeOwned
  port.disposeOwned = h => { dispose(h); live.set('a', { id: 'a' }) }
  const result = await r.deleteAdmin(a)
  assert.equal(result.code, 'FOREIGN_HANDLE')
  assert.equal(result.held, false)
  assert.deepEqual(calls, ['resume a', 'dispose a'])
})

test('missing is an observation, never delete a later occupant or unmatched pair', async () => {
  const { r, sessions, calls } = fixture([])
  assert.equal((await r.start([a]))[0].state, 'missing')
  const result = await r.deleteAdmin(a)
  assert.equal(result.state, 'missing')
  assert.equal(result.deleted, false)
  sessions.add('a')
  assert.equal((await r.deleteAdmin(a)).code, 'UNRESOLVED')
  await assert.rejects(r.deleteAdmin({ ...b, sessionId: 'a' }), { code: 'UNRESOLVED' })
  assert.deepEqual(calls, [])
})

test('unknown read or disappearing handle never proves absence', async () => {
  const { r, port, live, calls } = fixture()
  await r.start([a])
  port.read = () => { throw Error('offline') }
  assert.equal((await r.deleteAdmin(a)).code, 'INSPECT_FAILED')
  live.clear()
  assert.equal((await r.deleteAdmin(a)).code, 'UNRESOLVED')
  assert.deepEqual(calls, ['resume a'])
  await r.close()
})

test('failed dispose retains handle and never invokes delete', async () => {
  const { r, port, calls } = fixture()
  await r.start([a])
  const dispose = port.disposeOwned
  port.disposeOwned = () => { throw Error('busy') }
  const result = await r.deleteAdmin(a)
  assert.equal(result.code, 'DISPOSE_FAILED')
  assert.equal(result.held, true)
  assert.equal(result.deleted, false)
  assert.deepEqual(calls, ['resume a'])
  port.disposeOwned = dispose
  await r.close()
})

test('failed delete leaves released record, explicit cold retry serialized exactly once', async () => {
  const { r, port, calls } = fixture()
  await r.start([a])
  const remove = port.permanentlyDelete
  port.permanentlyDelete = () => { throw Error('disk') }
  const result = await r.deleteAdmin(a)
  assert.equal(result.code, 'DELETE_FAILED')
  assert.equal(result.deleted, false)
  assert.equal(result.held, false)
  assert.ok(is('LifecycleObservation', result.observation))
  assert.equal(result.observation.event, 'admin_delete_failed')
  port.permanentlyDelete = remove
  const [one, two] = await Promise.all([r.deleteAdmin(a), r.deleteAdmin(a)])
  assert.equal(one.deleted, true)
  assert.deepEqual(one.deletedIds, ['a'])
  assert.equal(two.deleted, false)
  assert.deepEqual(calls, ['resume a', 'dispose a', 'delete a'])
})

test('wrong ids, surviving header and lost response cannot claim success', async () => {
  for (const mode of ['other','present','lost','owned']) {
    const { r, port, sessions } = fixture()
    await r.start([a])
    port.permanentlyDelete = () => {
      if (mode === 'lost') { sessions.clear(); throw Error('lost') }
      if (mode === 'owned') throw Object.assign(Error(), { name: 'SessionAlreadyOwnedError' })
      return [mode === 'other' ? 'b' : 'a']
    }
    const result = await r.deleteAdmin(a)
    assert.equal(result.deleted, false)
    assert.equal(result.code, ({ owned: 'FOREIGN_HANDLE', lost: 'DELETE_FAILED' })[mode] ?? 'DELETE_UNCONFIRMED')
    if (mode === 'lost') assert.equal((await r.deleteAdmin(a)).state, 'missing')
  }
})

test('close interrupts queued and pre-delete work', async () => {
  const { r, port, calls } = fixture()
  await r.start([a])
  const gate = pause(port, 'disposeOwned')
  const pending = Promise.all([r.deleteAdmin(a), r.deleteAdmin(a)].map(p => assert.rejects(p, { code: 'CLOSED' })))
  await gate.entered
  const closing = r.close()
  gate.finish()
  await pending
  await closing
  assert.deepEqual(calls, ['resume a','dispose a'])
})

test('creation rejects existing sessions, failed registration rolls back, release preserves session', async () => {
  const { r, port, sessions, live, calls } = fixture()
  await r.start([])
  await assert.rejects(r.createAdmin(create), { code: 'SESSION_EXISTS' })
  sessions.clear()
  const make = port.createOwnedAdmin
  port.createOwnedAdmin = () => { throw Error('setup') }
  await assert.rejects(r.createAdmin(create), { code: 'CREATE_FAILED' })
  port.createOwnedAdmin = () => ({ agent: { id: 'wrong' } })
  await assert.rejects(r.createAdmin({ ...create, sessionId: 'x' }), { code: 'UNRESOLVED' })
  assert.deepEqual(r.observations(), [])
  port.createOwnedAdmin = make
  assert.equal((await r.createAdmin({ ...create, sessionId: 'y' })).state, 'owned')
  await assert.rejects(r.createAdmin(create), { code: 'ADMIN_CONFLICT' })
  await r.releaseAdmin({ ...a, sessionId: 'y' })
  assert.equal(live.size, 0)
  assert.ok(sessions.has('y'))
  assert.deepEqual(calls, ['dispose wrong','create y','dispose y'])
})

test('retiring deleted pair allows only a fresh id for the same group', async () => {
  const { r } = fixture(['a'])
  await r.start([a])
  assert.equal((await r.deleteAdmin(a)).deleted, true)
  await r.releaseAdmin(a)
  await assert.rejects(r.createAdmin(create), { code: 'ADMIN_CONFLICT' })
  assert.equal((await r.createAdmin({ ...create, sessionId: 'new' })).state, 'owned')
  await assert.rejects(r.deleteAdmin(a), { code: 'UNRESOLVED' })
  await r.close()
})

test('close while creating disposes late handle without publishing an admin', async () => {
  const { r, port, live } = fixture([])
  await r.start([])
  const gate = pause(port, 'createOwnedAdmin')
  const creating = r.createAdmin(create)
  await gate.entered
  const closing = r.close()
  gate.finish()
  await assert.rejects(creating, { code: 'CLOSED' })
  await closing
  assert.deepEqual(r.observations(), [])
  assert.equal(live.size, 0)
})

test('DSH adapter requires exact missing error, standard header and rechecks live after preset resolution', async () => {
  const err = Object.assign(Error('session "aa" not found'), { name: 'SessionQueryError', code: 'SESSION_QUERY_SESSION_NOT_FOUND' })
  let agent
  const ctx = {
    agents: { get: () => agent },
    agentPresets: { resolve: () => { agent = {}; return { id: 'standard' } } },
    agentDefaultModel: { currentSelection: () => ({}) },
    sessionQuery: { readSession: () => { throw err } }
  }
  const port = createDshPort(ctx, () => {})
  await assert.rejects(port.read('a'), err)
  assert.equal(await port.read('aa'), 'missing')
  ctx.sessionQuery.readSession = () => ({ session: { id: 'a', agentPreset: 'custom' } })
  await assert.rejects(port.read('a'), /header/)
  await assert.rejects(port.resumeOwnedAdmin(a), { name: 'SessionAlreadyOwnedError' })
  assert.throws(() => port.permanentlyDelete('a'), { name: 'SessionAlreadyOwnedError' })
})
