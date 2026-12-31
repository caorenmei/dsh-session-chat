import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, agent, owner, denied, ok, policy, priv, pub } from './fixture.js'

async function setup(t, limits = policy, scope = pub()) {
  const f = await fixture(t, limits)
  const { messageId } = ok(await f.send(scope ?? priv(f.admin)))
  const { claimId } = ok(await f.claim(f.admin, await f.delivery(messageId, f.admin)))
  f.trigger = { messageId, claimId }
  f.dispatch = (changes, id = f.admin) => f.api.dispatch(agent(id), f.revision,
    { groupId: 'g', requestId: 'dispatch', instruction: 'work', ...changes })
  f.progress = id => f.call('progress', owner, id)
  f.cancel = (batchId, taskId) => f.api.cancel(owner, f.revision, { groupId: 'g', batchId, taskId })
  f.retry = (deliveryId, requestId = 'retry', ack = true, who = owner) =>
    f.api.retry(who, f.revision, { groupId: 'g', requestId, deliveryId, sideEffectsAcknowledged: ack })
  f.state = () => Promise.all(['batches','tasks','claims','inbox','outbox','outboxIds','keys',
    'chains','events','order','attempts','results'].map(f.rows))
  return f
}

test('private trigger, concurrent duplicate, exact replay, shared keys and durable receipt', async t => {
  const f = await setup(t, policy, null)
  const [a,b] = await Promise.all([f.dispatch(), f.dispatch()])
  const output = ok(a)
  assert.deepEqual(ok(b), output)
  assert.deepEqual(f.plans, ['work'])
  assert.equal((await f.rows('batches')).length, 1)
  assert.equal((await f.rows('tasks')).length, 2)
  assert.equal((await f.rows('inbox')).length, 3)
  assert.equal((await f.rows('outbox')).length, 3)
  assert.equal((await f.rows('chains'))[0].budget.deliveries.used, 2)
  assert.equal(f.wakes.length, 0)
  denied(await f.dispatch({ instruction: 'work ' }), 'IDEMPOTENCY_CONFLICT')
  denied(await f.reply(f.admin, f.trigger.messageId, 'dispatch'), 'IDEMPOTENCY_CONFLICT')
  const before = await f.state()
  await f.lifecycle.close()
  await f.store.close()
  await f.open()
  assert.deepEqual(ok(await f.dispatch()), output)
  assert.deepEqual(f.plans, ['work'])
  assert.deepEqual(await f.state(), before)
})

test('whole plan rejected on bad target, duplicate, bounds, configuration, or planner failure', async t => {
  const f = await setup(t)
  const before = await f.state()
  const [a,b] = f.plan
  for (const invalid of [[], [a,a], [a, { ...b, sessionId: 'ghost' }], [a, { ...b, sessionId: f.admin }],
    [a, { ...b, bindingId: 'fake' }], [a, { ...b, budget: {} }], [a, null],
    [{ ...a, instruction: ' ' }], [{ ...a, instruction: '界'.repeat(34) }],
    Array.from({ length: 6 }, (_, i) => ({ ...a, instruction: String(i) }))]) {
    f.plan = invalid
    denied(await f.dispatch())
  }
  f.plan = [a,b]
  for (const options of [{ maxTasks: 0 }, { maxInstructionBytes: undefined },
    { planner() { throw Error('offline') } }, { targetExec: () => agent('a') }]) {
    f.configure(options)
    denied(await f.dispatch())
  }
  f.configure()
  f.sessions.set('b', 'archived')
  denied(await f.dispatch())
  assert.deepEqual(await f.state(), before)
  assert.deepEqual(f.wakes, [])
})

test('staged store fault rolls back budget, batch, tasks, receipts and notifications', async t => {
  const f = await setup(t)
  const before = await f.state()
  f.failCommit = true
  denied(await f.dispatch())
  assert.deepEqual(await f.state(), before)
  assert.deepEqual(f.wakes, [])
  f.failCommit = false
  ok(await f.dispatch())
})

test('nonadmin, forged inputs, missing authority and trigger substitution cannot plan', async t => {
  const f = await setup(t)
  denied(await f.dispatch({}, 'a'))
  for (const changes of [{ caller: f.admin }, { budget: {} }, { plan: [] }, { instruction: 'x'.repeat(101) }])
    denied(await f.dispatch(changes))
  f.configure({ sessionCaller: () => 'a' })
  denied(await f.dispatch())
  f.configure()
  const other = ok(await f.send(pub('b'), 'other'))
  const id = await f.delivery(other.messageId)
  const grant = ok(await f.claim('b', id))
  const before = await f.state()
  for (const trigger of [null, { ...f.trigger, ...other }, { ...f.trigger, claimId: grant.claimId }]) {
    f.configure({ trigger: () => trigger })
    denied(await f.dispatch())
  }
  assert.deepEqual(f.plans, [])
  assert.deepEqual(await f.state(), before)
})

test('budget absence or exhaustion cannot publish even one item', async t => {
  const f = await setup(t, { ...policy, deliveries: 1 })
  const before = await f.state()
  denied(await f.dispatch(), 'BUDGET_EXCEEDED')
  f.configure({ policy: undefined })
  denied(await f.dispatch(), 'BUDGET_EXCEEDED')
  assert.deepEqual(f.plans, ['work'])
  assert.deepEqual(await f.state(), before)
})

test('independent outcomes, queued cancellation, warning, linked retry and restart', async t => {
  const f = await setup(t, { ...policy, rate: 30, quota: 100 })
  f.plan.push({ sessionId: 'a', instruction: 'third' }, { sessionId: 'b', instruction: 'fourth' })
  const { batchId, taskIds } = ok(await f.dispatch())
  const progress = async () => ok(await f.progress(batchId)).tasks
  const [a,b,c,d] = (await progress()).map(i => i.deliveryId)
  denied(await f.claim('a', c))
  denied(await f.claim('b', a))
  ok(await f.wake(a))
  denied(await f.wake(a))
  assert.deepEqual(f.wakes[0][1], { deliveryId: a, hint: 'claim' })
  const first = ok(await f.claim('a', a))
  assert.deepEqual(first.work, { taskId: taskIds[0], instruction: 'one' })
  denied(await f.cancel(batchId, taskIds[0]))
  assert.equal((await progress())[0].status, 'claimed')
  ok(await f.result('a', first.claimId, 'succeeded'))
  denied(await f.cancel(batchId, taskIds[0]))
  ok(await f.result('b', ok(await f.claim('b', b)).claimId, 'failed'))
  ok(await f.result('a', ok(await f.claim('a', c)).claimId, 'unknown'))
  ok(await f.cancel(batchId, taskIds[3]))
  denied(await f.wake(d))
  assert.deepEqual((await progress()).map(i => i.status), ['succeeded','failed','unknown','cancelled'])
  const before = await f.state()
  denied(await f.retry(c))
  f.warning = true
  denied(await f.retry(c, 'retry', false))
  denied(await f.retry(c, 'retry', true, agent(f.admin)))
  denied(await f.retry(a))
  denied(await f.retry(d))
  assert.deepEqual(await f.state(), before)
  const retries = await Promise.all([f.retry(c), f.retry(c)])
  const next = ok(retries[0])
  assert.deepEqual(ok(retries[1]), next)
  assert.notEqual(next.deliveryId, c)
  denied(await f.retry(c, 'again'))
  denied(await f.retry(b), 'IDEMPOTENCY_CONFLICT')
  const pair = await f.store.transaction(tx => tx.receipt({ sender: { kind: 'owner' }, requestId: 'retry' }))
  assert.deepEqual(pair.receipt.committed, { kind: 'retry', ...next })
  const inbox = await f.rows('inbox')
  assert.equal(inbox.find(i => i.deliveryId === next.deliveryId).retryOf, c)
  assert.equal(inbox.find(i => i.deliveryId === c).status, 'unknown')
  assert.equal((await progress())[2].deliveryId, next.deliveryId)
  await f.lifecycle.close()
  await f.store.close()
  await f.open()
  assert.deepEqual(ok(await f.retry(c)), next)
  const recovered = ok(await f.claim('a', next.deliveryId))
  ok(await f.result('a', recovered.claimId, 'succeeded'))
  denied(await f.retry(next.deliveryId, 'new'))
  ok(await f.retry(b, 'redo'))
  assert.deepEqual((await progress()).map(i => i.status), ['succeeded','queued','succeeded','cancelled'])
  assert.equal(f.wakes.length, 1)
  assert.ok((await f.rows('events')).every(e => e.atMs === f.now))
})

for (const state of ['paused', 'pending_rebind']) {
  test(state + ' preserves queue and results, blocks new planning, retry and wakes', async t => {
    const f = await setup(t)
    const { batchId } = ok(await f.dispatch())
    const [a,b] = ok(await f.progress(batchId)).tasks
    const grant = ok(await f.claim('a', a.deliveryId))
    if (state === 'paused') await f.command('pause')
    else await f.command('delete_admin_session', f.admin)
    const before = await f.state()
    denied(await f.dispatch({ requestId: 'blocked' }))
    denied(await f.claim('b', b.deliveryId))
    denied(await f.wake(b.deliveryId))
    assert.equal(ok(await f.claim('a', a.deliveryId)).access, 'recovered')
    assert.deepEqual(await f.state(), before)
    ok(await f.result('a', grant.claimId, 'failed'))
    f.warning = true
    denied(await f.retry(a.deliveryId))
    assert.deepEqual(f.plans, ['work'])
    assert.deepEqual(f.wakes, [])
    await f.command(state === 'paused' ? 'resume' : 'rebind')
    ok(await f.retry(a.deliveryId))
    ok(await f.claim('b', b.deliveryId))
  })
}

test('revocation and rejoin cannot recover the old recipient generation', async t => {
  const f = await setup(t)
  const { batchId } = ok(await f.dispatch())
  const [a,b] = ok(await f.progress(batchId)).tasks
  const { claimId } = ok(await f.claim('a', a.deliveryId))
  ok(await f.result('a', claimId, 'failed'))
  for (const id of ['a','b']) {
    await f.command('remove_member', id)
    await f.command('add_member', id)
  }
  f.warning = true
  denied(await f.retry(a.deliveryId))
  denied(await f.claim('b', b.deliveryId))
  denied(await f.wake(b.deliveryId))
  ok(await f.dispatch({ requestId: 'fresh' }))
})

test('multi-hop public trigger, mixed FIFO, unrelated chain and repeated message attempts', async t => {
  const f = await setup(t, { ...policy, rate: 40, quota: 80 })
  ok(await f.result(f.admin, f.trigger.claimId, 'succeeded'))
  const root = ok(await f.send(pub('a'), 'second'))
  const { messageId } = ok(await f.reply('a', root.messageId, 'forward', [f.admin]))
  const grant = ok(await f.claim(f.admin, await f.delivery(messageId)))
  f.trigger = { messageId, claimId: grant.claimId }
  const { batchId } = ok(await f.dispatch())
  const [a] = ok(await f.progress(batchId)).tasks
  const later = await f.delivery(ok(await f.send(pub('a'), 'third')).messageId)
  denied(await f.wake(a.deliveryId))
  const original = await f.delivery(root.messageId)
  ok(await f.result('a', ok(await f.claim('a', original)).claimId, 'unknown'))
  f.warning = true
  const next = ok(await f.retry(original))
  denied(await f.claim('a', later))
  ok(await f.result('a', ok(await f.claim('a', a.deliveryId)).claimId, 'failed'))
  ok(await f.retry(a.deliveryId, 'task-retry'))
  denied(await f.claim('a', next.deliveryId))
  ok(await f.result('a', ok(await f.claim('a', later)).claimId, 'succeeded'))
  const read = ok(await f.claim('a', next.deliveryId))
  assert.equal(read.work.message.messageId, root.messageId)
  ok(await f.result('a', read.claimId, 'failed'))
  const third = ok(await f.retry(next.deliveryId, 'again'))
  assert.notEqual(third.deliveryId, next.deliveryId)
})

test('changed task, ghost, unexpected delivery, wrong binding or chain block reuse', async t => {
  const f = await setup(t)
  const { batchId } = ok(await f.dispatch())
  const [task] = ok(await f.progress(batchId)).tasks
  const { deliveryId, taskId } = task
  const chainId = (await f.rows('inbox'))[0].chainId
  ok(await f.send(pub('b'), 'elsewhere'))
  const other = (await f.rows('chains')).find(c => c.budget.chainId !== chainId)
  for (const [name, key, change] of [
    ['tasks', taskId, r => { r.task.instruction = 'changed' }],
    ['tasks', 'ghost', () => ({ batchId, task: { taskId: 'ghost' } })],
    ['inbox', deliveryId, r => { r.recipient.bindingId = 'wrong' }],
    ['inbox', deliveryId, r => { r.chainId = other.budget.chainId }],
    ['inbox', 'extra', () => ({ deliveryId: 'extra', groupId: 'g', chainId, status: 'queued',
      recipient: { sessionId: 'b', bindingId: 'other' }, memory: {}, source: { batchId, taskId: 'extra' } })],
    ['batches', batchId, r => { r.automatic.commit.batch.admin.bindingId = 'wrong' }],
    ['batches', batchId, r => { r.messageId = other.budget.humanRootMessageId }],
  ]) {
    const bucket = 'messaging.' + name
    const original = await f.store.transaction(tx => {
      const value = tx.get(bucket, key)
      const copy = structuredClone(value)
      tx.put(bucket, key, change(copy) ?? copy)
      return value
    })
    denied(await f.dispatch())
    denied(await f.progress(batchId))
    denied(await f.wake(deliveryId))
    denied(await f.claim('a', deliveryId))
    await f.store.transaction(tx => original ? tx.put(bucket, key, original) : tx.delete(bucket, key))
  }
  ok(await f.dispatch())
  ok(await f.claim('a', deliveryId))
  assert.deepEqual(f.plans, ['work'])
  assert.deepEqual(f.wakes, [])
})

test('retry keeps immutable memory, charges once, cannot exceed chain delivery limit', async t => {
  const f = await setup(t, { ...policy, deliveries: 3 })
  const { batchId } = ok(await f.dispatch())
  const [a] = ok(await f.progress(batchId)).tasks
  const { claimId } = ok(await f.claim('a', a.deliveryId))
  const read = await f.memory.read(agent('a'), f.revision, { groupId: 'g', kind: 'group' })
  ok(await f.call('recordRead', 'a', claimId, read.versions))
  ok(await f.result('a', claimId, 'failed'))
  f.warning = true
  const next = ok(await f.retry(a.deliveryId))
  const inbox = await f.rows('inbox')
  assert.deepEqual(inbox.find(i => i.deliveryId === a.deliveryId).memory, read.versions)
  assert.deepEqual(inbox.find(i => i.deliveryId === next.deliveryId).memory, {})
  ok(await f.result('a', ok(await f.claim('a', next.deliveryId)).claimId, 'unknown'))
  const before = await f.state()
  denied(await f.retry(next.deliveryId, 'excess'), 'BUDGET_EXCEEDED')
  assert.deepEqual(ok(await f.retry(a.deliveryId)), next)
  assert.deepEqual(await f.state(), before)
})

test('unknown binding, missing root and repeated generated IDs leave no partial publication', async t => {
  const f = await setup(t)
  const before = await f.state()
  f.configure({ id: () => 'collision' })
  denied(await f.dispatch())
  f.configure()
  const path = [...f.files.keys()].find(k => k.endsWith('b-62.json'))
  const bytes = f.files.get(path)
  assert.ok(bytes)
  f.files.delete(path)
  denied(await f.dispatch())
  f.files.set(path, bytes)
  await f.store.transaction(tx => tx.delete('messaging.roots', tx.scan('messaging.roots')[0].id))
  denied(await f.dispatch())
  assert.deepEqual(await f.state(), before)
  assert.deepEqual(f.wakes, [])
})

test('cancel and claim serialize, owner alone can cancel the queued retry', async t => {
  const f = await setup(t)
  const { batchId, taskIds } = ok(await f.dispatch())
  const [a,b] = ok(await f.progress(batchId)).tasks
  denied(await f.api.cancel(agent(f.admin), f.revision, { groupId: 'g', batchId, taskId: taskIds[0] }))
  const [cancel, claim] = await Promise.all([f.cancel(batchId, a.taskId), f.claim('a', a.deliveryId)])
  ok(cancel)
  denied(claim)
  const [first, late] = await Promise.all([f.claim('b', b.deliveryId), f.cancel(batchId, b.taskId)])
  denied(late)
  ok(await f.result('b', ok(first).claimId, 'unknown'))
  f.warning = true
  const attempt = ok(await f.retry(b.deliveryId))
  assert.equal(ok(await f.cancel(batchId, b.taskId)).deliveryId, attempt.deliveryId)
  denied(await f.claim('b', attempt.deliveryId))
  assert.deepEqual(ok(await f.call('pending', owner)), [])
  assert.equal((await f.rows('inbox')).find(i => i.deliveryId === b.deliveryId).status, 'unknown')
})

test('receipt resolves a lost response after trigger completion, new work needs an outstanding grant', async t => {
  const f = await setup(t)
  const original = ok(await f.dispatch())
  ok(await f.result(f.admin, f.trigger.claimId, 'succeeded'))
  assert.deepEqual(ok(await f.dispatch()), original)
  denied(await f.dispatch({ requestId: 'new' }))
  const { messageId } = ok(await f.send(pub(f.admin), 'new'))
  const { claimId } = ok(await f.claim(f.admin, await f.delivery(messageId)))
  f.trigger = { messageId, claimId }
  denied(await f.dispatch(), 'IDEMPOTENCY_CONFLICT')
  assert.deepEqual(f.plans, ['work'])
})

test('spent messages yield to a task and spent siblings yield to a new message', async t => {
  const f = await setup(t, { ...policy, quota: 10 })
  const old = ok(await f.send(pub('a'), 'old'))
  for (const id of ['one', 'two', 'three']) ok(await f.reply('a', old.messageId, id, ['b']))
  const { batchId } = ok(await f.dispatch())
  const progress = async () => ok(await f.progress(batchId)).tasks
  const [a, b] = await progress()
  ok(await f.wake(a.deliveryId))
  const grant = ok(await f.claim('a', a.deliveryId))
  assert.equal(grant.work.taskId, a.taskId)
  const fresh = await f.delivery(ok(await f.send(priv('b'), 'next')).messageId)
  const chains = await f.rows('chains')
  ok(await f.claim('b', fresh))
  assert.deepEqual((await progress()).map(t => t.status), ['claimed', 'cancelled'])
  denied(await f.claim('b', b.deliveryId), 'BUDGET_EXCEEDED')
  denied(await f.retry(b.deliveryId))
  const retired = await f.rows('retirements')
  assert.equal(retired.length, 5)
  assert.equal((await f.rows('events')).filter(e => e.status === 'cancelled').length, 5)
  for (const { chainId } of retired) {
    const match = c => c.budget.chainId === chainId
    assert.deepEqual((await f.rows('chains')).find(match), chains.find(match))
  }
  ok(await f.result('a', grant.claimId, 'succeeded'))
})
