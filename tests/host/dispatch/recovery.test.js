import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture,owner,ok,denied,priv} from './fixture.js'

test('M6.1 cold notified hint needs a fresh transport ID, never another grant',async t => {
  const f = await fixture(t)
  const {messageId} = ok(await f.send(priv('a')))
  const id = await f.delivery(messageId)
  ok(await f.wake(id))
  denied(await f.wake(id))
  const recover = () => f.call('recoverWake',owner,id)
  await f.lifecycle.close()
  await f.store.close()
  await f.open()
  denied(await f.call('recoverWake','b',id))
  await f.command('pause')
  denied(await recover())
  await f.command('resume')
  assert.deepEqual(ok(await recover()),{notified:true,attempts:2})
  assert.equal(f.wakes.length,2)
  for (const [recipient,hint] of f.wakes) {
    assert.equal(recipient,'a')
    assert.deepEqual(hint,{deliveryId:id,hint:'claim'})
  }
  assert.notEqual(f.wakes[0][2],f.wakes[1][2])
  denied(await f.claim('b',id))
  const {claimId} = ok(await f.claim('a',id))
  denied(await recover())
  ok(await f.result('a',claimId,'unknown'))
  denied(await recover())
  assert.equal((await f.rows('claims')).length,1)
  assert.equal(f.wakes.length,2)
})
