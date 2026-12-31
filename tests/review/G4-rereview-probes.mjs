import test from 'node:test'
import assert from 'node:assert/strict'
import * as messaging from '../host/messaging/fixture.js'
import * as dispatch from '../host/dispatch/fixture.js'

async function restart(f) {
  await f.lifecycle.close()
  await f.store.close()
  f.now += 100000
  await f.open()
}

for (const [label, kit] of Object.entries({ messaging, dispatch })) {
  const { fixture, ok, denied, priv, policy, owner } = kit
  test(label + ' ambiguous twice, lone head, unknown identity, FIFO and durable retirement', async t => {
    const f = await fixture(t, { ...policy, quota: 3 })
    const add = async key => f.delivery(ok(await f.send(priv('a'), key)).messageId)
    const old = await add('old')
    let calls = 0
    f.configure({ transport() { calls++; throw Error('lost ack') } })
    for (let i = 0; i < 2; i++) denied(await f.wake(old), 'UNAVAILABLE')
    denied(await f.wake(old), 'BUDGET_EXCEEDED')
    assert.equal(calls, 2)
    const [spent] = await f.rows('chains')
    assert.equal(spent.budget.quota.used, 2)
    await restart(f)
    denied(await f.claim('a', old), 'BUDGET_EXCEEDED')
    assert.deepEqual(ok(await f.call('pending', owner)), [old])
    const next = await add('next')
    const tail = await add('tail')
    const files = new Map(f.files)
    f.files.clear()
    denied(await f.claim('a', next))
    denied(await f.wake(next))
    for (const [k,v] of files) f.files.set(k,v)
    denied(await f.claim('a', tail), 'CLAIM_DENIED')
    assert.deepEqual(await f.rows('retirements'), [])
    const grant = ok(await f.claim('a', next))
    await restart(f)
    denied(await f.wake(old), 'BUDGET_EXCEEDED')
    denied(await f.claim('a', old), 'BUDGET_EXCEEDED')
    denied(await f.wake(tail), 'CLAIM_DENIED')
    denied(await f.claim('a', tail), 'CLAIM_DENIED')
    assert.deepEqual(ok(await f.claim('a', next)), { ...grant, access: 'recovered' })
    assert.deepEqual(await f.rows('retirements'), [{ deliveryId: old, chainId: spent.budget.chainId,
      operation: 'claim', reason: 'BUDGET_EXCEEDED', remaining: 1, required: 2 }])
    assert.deepEqual((await f.rows('chains')).find(c => c.budget.chainId === spent.budget.chainId), spent)
    assert.equal((await f.rows('attempts')).length, 2)
    assert.equal((await f.rows('claims')).length, 1)
    assert.deepEqual(await f.rows('results'), [])
    assert.deepEqual(f.wakes, [])
    assert.deepEqual(ok(await f.call('pending', owner)), [tail])
    ok(await f.result('a', grant.claimId, 'unknown'))
    ok(await f.claim('a', tail))
    assert.deepEqual((await f.rows('results')).map(r => r.status), ['unknown'])
  })

  test(label + ' private history across rejoin, two records disagree with original inbox', async t => {
    const f = await fixture(t)
    const parent = ok(await f.send(priv('a'))).messageId
    const replay = () => f.reply('a', parent, 'response')
    const reply = ok(await replay()).messageId
    const read = who => f.call('message', who, reply)
    await restart(f)
    assert.equal(ok(await replay()).messageId, reply)
    assert.deepEqual(ok(await read('a')), ok(await read(owner)))
    await f.command('remove_member', 'a')
    denied(await replay())
    await f.command('add_member', 'a')
    const fresh = ok(await f.send(priv('a'), 'fresh')).messageId
    await restart(f)
    assert.equal(ok(await read(owner)).messageId, reply)
    denied(await read('a'), 'FORBIDDEN')
    denied(await replay(), 'FORBIDDEN')
    await f.store.transaction(tx => {
      const key = 'messaging.messages'
      const target = tx.get(key, fresh).targets[0]
      const p = tx.get(key, parent)
      assert.notEqual(target.bindingId, p.targets[0].bindingId)
      tx.put(key, parent, { ...p, targets: [target] })
      tx.put(key, reply, { ...tx.get(key, reply), author: target })
    })
    await restart(f)
    for (const who of [owner, 'a']) denied(await read(who), 'FORBIDDEN')
    denied(await replay(), 'FORBIDDEN')
    ok(await f.call('message', 'a', fresh))
    assert.deepEqual(ok(await f.call('room', owner)), [])
  })
}

test('dispatch spent task retry yields without rewriting unknown or creating a successor', async t => {
  const { fixture, policy, ok, denied, agent, owner, priv } = dispatch
  const f = await fixture(t, { ...policy, quota: 11 })
  const { messageId } = ok(await f.send())
  const { claimId } = ok(await f.claim(f.admin, await f.delivery(messageId)))
  f.trigger = { messageId, claimId }
  const { batchId } = ok(await f.api.dispatch(agent(f.admin), f.revision,
    { groupId: 'g', requestId: 'plan', instruction: 'split' }))
  const progress = async () => ok(await f.call('progress', owner, batchId)).tasks
  const [a,b] = await progress()
  ok(await f.result('a', ok(await f.claim('a', a.deliveryId)).claimId, 'unknown'))
  f.warning = true
  const retry = () => f.api.retry(owner, f.revision, { groupId: 'g', deliveryId: a.deliveryId,
    requestId: 'redo', sideEffectsAcknowledged: true })
  const next = ok(await retry())
  const fresh = await f.delivery(ok(await f.send(priv('a'), 'new')).messageId)
  await restart(f)
  ok(await f.wake(fresh))
  await restart(f)
  assert.deepEqual(await progress(), [{ ...a, ...next, status: 'cancelled' }, b])
  assert.deepEqual(ok(await retry()), next)
  denied(await f.claim('a', next.deliveryId), 'BUDGET_EXCEEDED')
  assert.deepEqual((await f.rows('results')).map(r => r.status), ['unknown'])
  assert.equal((await f.rows('inbox')).filter(i => i.retryOf).length, 1)
  assert.deepEqual((await f.rows('events')).filter(e => e.deliveryId === next.deliveryId)
    .map(e => e.status).sort(), ['cancelled', 'queued'])
  ok(await f.claim('a', fresh))
})
