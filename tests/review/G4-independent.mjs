import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as messages from '../host/messaging/fixture.js'
import * as combined from '../host/dispatch/fixture.js'

const base = process.cwd()
const tmp = mkdtempSync(fileURLToPath(new URL('G4-sample-', import.meta.url)))
process.chdir(tmp)
after(() => {
  process.chdir(base)
  rmdirSync(tmp + '/.tmp')
  rmdirSync(tmp)
})

for (const kit of [messages, combined]) {
  const label = kit === messages ? 'messaging' : 'dispatch'
  test(label + ' fresh private message after shared public quota runs low', async t => {
    const { fixture, policy, ok, pub, priv } = kit
    const f = await fixture(t, { ...policy, quota: 5 })
    const sent = await f.send(pub('a', 'b'))
    if (!sent.ok) return assert.equal(sent.code, 'BUDGET_EXCEEDED')
    const a = await f.delivery(sent.value.messageId, 'a')
    const b = await f.delivery(sent.value.messageId, 'b')
    ok(await f.wake(a))
    ok(await f.result('a', ok(await f.claim('a', a)).claimId, 'succeeded'))
    const hint = await f.wake(b)
    if (!hint.ok) return assert.equal(hint.code, 'BUDGET_EXCEEDED')
    const fresh = await f.delivery(ok(await f.send(priv('b'), 'new')).messageId)
    await f.lifecycle.close()
    await f.store.close()
    f.now += 1000 * policy.windowDurationMs
    await f.open()
    const oldClaim = await f.claim('b', b)
    const wake = await f.wake(fresh)
    const claim = await f.claim('b', fresh)
    console.log(label, JSON.stringify({ b, fresh, oldClaim, wake, claim,
      rows: (await f.rows('inbox')).map(i => [i.deliveryId, i.status]),
      quota: (await f.rows('chains')).map(c => c.budget.quota),
      hints: f.wakes.map(w => w[1]) }))
    assert.equal(oldClaim.code, 'BUDGET_EXCEEDED')
    ok(wake)
    ok(claim)
  })
}

test('dispatch from retried admin message survives completion without a second plan', async t => {
  const { fixture, ok, owner, agent, priv } = combined
  const f = await fixture(t)
  const { messageId } = ok(await f.send(priv(f.admin)))
  const deliveryId = await f.delivery(messageId)
  ok(await f.result(f.admin, ok(await f.claim(f.admin, deliveryId)).claimId))
  f.warning = true
  const next = ok(await f.api.retry(owner, f.revision, { groupId: 'g', requestId: 'retry',
    deliveryId, sideEffectsAcknowledged: true }))
  const { claimId } = ok(await f.claim(f.admin, next.deliveryId))
  f.trigger = { messageId, claimId }
  const dispatch = () => f.api.dispatch(agent(f.admin), f.revision,
    { groupId: 'g', requestId: 'plan', instruction: 'split' })
  const batch = ok(await dispatch())
  ok(await f.result(f.admin, claimId, 'succeeded'))
  assert.deepEqual(ok(await dispatch()), batch)
  assert.deepEqual(f.plans, ['split'])
  const [task] = ok(await f.call('progress', owner, batch.batchId)).tasks
  assert.deepEqual(ok(await f.claim('a', task.deliveryId)).work,
    { taskId: batch.taskIds[0], instruction: 'one' })
})
