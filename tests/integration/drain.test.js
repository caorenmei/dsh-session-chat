import test from 'node:test'
import assert from 'node:assert/strict'
import * as messaging from '../host/messaging/fixture.js'
import * as dispatch from '../host/dispatch/fixture.js'
import { drain } from '../../src/host/integration/work.js'

async function restart(f) {
  await f.lifecycle.close()
  await f.store.close()
  f.now += 1000
  await f.open()
}

for (const [name,kit] of Object.entries({messaging,dispatch})) {
  const {fixture,policy,priv,owner,ok,denied} = kit
  for (const failed of [false,true]) for (const quota of [2,3]) {
    test(name + ' cold FIFO quota ' + quota + ', lost ACK ' + failed, async t => {
      const f = await fixture(t,{...policy,quota})
      const pump = () => drain({...f,owner},true)
      const send = async request => f.delivery(ok(await f.send(priv('a'),request)).messageId)
      const old = await send('old')
      f.failTransport = failed
      assert.equal((await pump()).accepted,failed ? 0 : 1)
      f.failTransport = false
      const [chain] = await f.rows('chains')
      const fresh = await send('fresh')
      await restart(f)
      await f.command('pause')
      assert.equal((await pump()).accepted,0)
      await f.command('resume')
      const report = await pump()
      assert.deepEqual((await f.rows('chains')).find(c => c.budget.chainId === chain.budget.chainId),chain)
      if (quota === 3) {
        assert.deepEqual(report.failures,['BUDGET_EXCEEDED'])
        assert.equal(f.wakes.length,1)
        denied(await f.claim('a',fresh),'CLAIM_DENIED')
        const grant = ok(await f.claim('a',old))
        await restart(f)
        assert.equal((await pump()).accepted,0)
        assert.equal(ok(await f.claim('a',old)).access,'recovered')
        ok(await f.result('a',grant.claimId,'unknown'))
        assert.equal((await pump()).accepted,1)
        assert.equal(ok(await f.claim('a',fresh)).access,'first')
      } else {
        assert.equal(report.accepted,1)
        assert.deepEqual(report.failures,[])
        await restart(f)
        denied(await f.claim('a',old),'BUDGET_EXCEEDED')
        assert.equal((await f.rows('retirements'))[0].deliveryId,old)
        assert.equal((await f.rows('outbox')).find(h => h.wake.deliveryId === old).status,
          failed ? 'cancelled' : 'notified')
      }
      assert.deepEqual(f.wakes.map(w => w[1].deliveryId),[old,fresh])
    })
  }

  test(name + ' cold backlog advances even when this pass exhausts the head', async t => {
    const f = await fixture(t,{...policy,quota:2})
    const old = await f.delivery(ok(await f.send(priv('a'),'old')).messageId)
    const fresh = await f.delivery(ok(await f.send(priv('a'),'next')).messageId)
    await restart(f)
    const report = await drain({...f,owner},true)
    assert.equal(report.accepted,2)
    assert.deepEqual(f.wakes.map(w => w[1].deliveryId),[old,fresh])
    assert.equal((await f.rows('retirements'))[0].deliveryId,old)
  })

  test(name + ' rate wait preserves FIFO, failed successor reservation rolls back', async t => {
    const f = await fixture(t,{...policy,quota:3,rate:1})
    const pump = () => drain({...f,owner},true)
    const old = await f.delivery(ok(await f.send(priv('a'),'old')).messageId)
    f.failTransport = true
    ok(await f.wake(old))
    const next = await f.delivery(ok(await f.send(priv('a'),'next')).messageId)
    denied(await f.claim('a',old),'BUDGET_EXCEEDED')
    assert.equal((await pump()).accepted,0)
    assert.deepEqual(await f.rows('retirements'),[])
    f.now += policy.windowDurationMs
    ok(await f.wake(old)) // deliberate G4 retry exhausts the predecessor
    f.failTransport = false
    const prior = await f.rows('chains')

    const [attempt] = await f.store.transaction(tx => tx.scan('messaging.attempts'))
    f.configure({id:() => attempt.id})
    assert.equal((await pump()).accepted,0)
    assert.deepEqual(await f.rows('chains'),prior)
    assert.deepEqual(await f.rows('retirements'),[])
    await restart(f)
    assert.equal((await pump()).accepted,1)
    assert.equal(f.wakes.at(-1)[1].deliveryId,next)
  })
}

test('mixed FIFO advances from spent messages to task and spent task to message',async t => {
  const {fixture,policy,priv,pub,agent,owner,ok} = dispatch
  const f = await fixture(t,{...policy,quota:10,costs:{...policy.costs,dispatch:4}})
  const {messageId} = ok(await f.send())
  const {claimId} = ok(await f.claim(f.admin,await f.delivery(messageId)))
  f.trigger = {messageId,claimId}
  const old = ok(await f.send(pub('a'),'old'))
  for (const key of ['one','two','three']) ok(await f.reply('a',old.messageId,key,['b']))
  const {batchId} = ok(await f.api.dispatch(agent(f.admin),f.revision,
    {groupId:'g',requestId:'dispatch',instruction:'work'}))
  const tasks = async () => ok(await f.call('progress',owner,batchId)).tasks
  const [a,b] = await tasks()
  // Both hints fit. Only A can take the last grant.
  const pump = () => drain({...f,owner},true)
  assert.equal((await pump()).accepted,2)
  assert.deepEqual(f.wakes.map(w => w[1].deliveryId).sort(),[a.deliveryId,b.deliveryId].sort())
  const grant = ok(await f.claim('a',a.deliveryId))
  const fresh = await f.delivery(ok(await f.send(priv('b'),'fresh')).messageId)
  await restart(f)
  assert.equal((await pump()).accepted,1)
  assert.equal(f.wakes.at(-1)[1].deliveryId,fresh)
  assert.deepEqual((await tasks()).map(t => t.status),['claimed','cancelled'])
  assert.equal((await f.rows('retirements')).length,5)
  assert.equal((await f.rows('events')).filter(e => e.status === 'cancelled').length,5)
  ok(await f.result('a',grant.claimId))
})
