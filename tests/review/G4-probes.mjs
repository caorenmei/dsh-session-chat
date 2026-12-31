import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as messaging from '../host/messaging/fixture.js'
import * as dispatch from '../host/dispatch/fixture.js'

// Reuse only isolated M2/M3 wiring and port doubles. Run serially because fixtures change cwd.
const cwd = process.cwd()
const scratch = mkdtempSync(fileURLToPath(new URL('./G4-run-', import.meta.url)))
process.chdir(scratch)
after(() => {
  process.chdir(cwd)
  rmdirSync(scratch + '/.tmp')
  rmdirSync(scratch)
})
const value = r => { assert.equal(r.ok, true, JSON.stringify(r)); return r.value }
const reject = (r, code) => {
  assert.equal(r.ok, false, JSON.stringify(r))
  if (code) assert.equal(r.code, code)
}
const state = f => f.store.transaction(tx => Object.fromEntries(
  'roots keys chains messages inbox outbox outboxIds claims grantIds results attempts batches tasks order events'
    .split(' ').map(k => [k, tx.scan('messaging.' + k)])))
const reopen = async f => { await f.lifecycle.close(); await f.store.close(); await f.open() }

for (const [label, kit] of [['M4.1',messaging],['M4.2',dispatch]]) {
  const { fixture, policy, owner, pub, priv, agent } = kit
  test(label + ' private isolation, routing, race and pending recovery', async t => {
    const f = await fixture(t)
    reject(await f.api.send(agent(f.admin), f.revision, {groupId:'g',requestId:'x',body:'x',scope:pub()}))
    reject(await f.send(pub('a','none')))
    reject(await f.send({...priv('a'),mentions:['b']}))
    assert.deepEqual((await state(f)).keys, [])
    const {messageId} = value(await f.send(priv('a'),'k','é'))
    reject(await f.send(priv('a'),'k','e\u0301'),'IDEMPOTENCY_CONFLICT')
    const id = await f.delivery(messageId)
    const reply = value(await f.reply('a',messageId,'r'))
    for (const who of [f.admin,'b']) {
      for (const mid of [messageId,reply.messageId]) {
        reject(await f.call('message',who,mid),'FORBIDDEN')
        reject(await f.reply(who,mid,'foreign'),'FORBIDDEN')
      }
      reject(await f.claim(who,id),'FORBIDDEN')
    }
    assert.deepEqual(value(await f.call('room',owner)),[])
    assert.equal((await f.rows('inbox')).length,1)
    value(await f.wake(id))
    assert.deepEqual(f.wakes[0][1],{deliveryId:id,hint:'claim'})
    const grants = (await Promise.all(Array.from({length:4},()=>f.claim('a',id)))).map(value)
    assert.deepEqual(grants.map(g=>g.access),['first','recovered','recovered','recovered'])
    assert.equal(new Set(grants.map(g=>g.claimId)).size,1)
    const queued = await f.delivery(value(await f.send(pub('b'),'q')).messageId)
    const budget = await f.rows('chains')
    await f.command('delete_admin_session',f.admin)
    await reopen(f)
    f.configure({policy:undefined})
    reject(await f.wake(queued),'PENDING_REBIND')
    reject(await f.claim('b',queued),'PENDING_REBIND')
    assert.deepEqual(value(await f.claim('a',id)),grants[1])
    const result = status=>f.result('a',grants[0].claimId,status)
    const [first,replay,late] = await Promise.all([result('unknown'),result('unknown'),result('succeeded')])
    assert.deepEqual(value(first),value(replay))
    reject(late,'CONFLICT')
    assert.deepEqual(await f.rows('chains'),budget)
    assert.deepEqual(value(await f.call('pending',owner)),[queued])
    assert.equal(f.wakes.length,1)
  })
  test(label + ' exhausted message must not permanently strand a fresh human chain', async t => {
    const f = await fixture(t,{...policy,quota:5})
    const root = value(await f.send())
    const g = value(await f.claim(f.admin,await f.delivery(root.messageId)))
    const r = await f.reply(f.admin,root.messageId,'forward',['a'])
    if (!r.ok) return reject(r,'BUDGET_EXCEEDED')
    value(await f.result(f.admin,g.claimId,'succeeded'))
    const old = await f.delivery(r.value.messageId)
    const fresh = await f.delivery(value(await f.send(pub('a'),'fresh')).messageId)
    f.now += 100000
    await reopen(f)
    const outcomes = [await f.wake(old),await f.claim('a',old),await f.wake(fresh),await f.claim('a',fresh)]
    console.log(label,'old then fresh wake/claim',outcomes.map(r=>r.code ?? r.ok),
      'pending',value(await f.call('pending',owner)),'quotas',(await f.rows('chains')).map(c=>c.budget.quota))
    reject(outcomes[0],'BUDGET_EXCEEDED')
    reject(outcomes[1],'BUDGET_EXCEEDED')
    value(outcomes[2])
    value(outcomes[3])
  })
  test(label + ' contradictory private author generation must deny history and receipt', async t => {
    const f = await fixture(t)
    const parent = value(await f.send(priv('a'))).messageId
    const reply = value(await f.reply('a',parent,'reply')).messageId
    await f.command('remove_member','a')
    await f.command('add_member','a')
    const read = id=>f.call('message','a',id)
    reject(await read(parent))
    reject(await read(reply))
    const fresh = value(await f.send(priv('a'),'new')).messageId
    await f.store.transaction(tx=>{
      const key = 'messaging.messages'
      const r = tx.get(key,reply)
      const current = tx.get(key,fresh).targets[0]
      assert.notEqual(current.bindingId,r.author.bindingId)
      r.author.bindingId = current.bindingId
      tx.put(key,reply,r)
    })
    const result = await read(reply)
    const receipt = await f.reply('a',parent,'reply')
    console.log(label,'after single field fault', {parent:(await read(parent)).code,replyBody:result.value?.body,receipt:receipt.ok})
    reject(result)
    reject(receipt)
  })
}

async function setup(t) {
  const {fixture,agent,owner,priv,policy} = dispatch
  const f = await fixture(t,{...policy,rate:30})
  const messageId = value(await f.send(priv(f.admin),'root','private trigger')).messageId
  const grant = value(await f.claim(f.admin,await f.delivery(messageId)))
  f.trigger = {messageId,claimId:grant.claimId}
  f.start = (id=f.admin,instruction='work')=>f.api.dispatch(agent(id),f.revision,{groupId:'g',requestId:'batch',instruction})
  f.retry = (deliveryId,requestId='again',sideEffectsAcknowledged=true)=>f.api.retry(owner,f.revision,
    {groupId:'g',deliveryId,requestId,sideEffectsAcknowledged})
  f.progress = batchId=>f.call('progress',owner,batchId)
  return f
}
test('M4.2 invalid last target, competing plans, late retry rollback and terminal isolation',async t=>{
  const f = await setup(t)
  const before = await state(f)
  reject(await f.start('a'))
  assert.equal(f.plans.length,0)
  f.plan.push({sessionId:'b',instruction:'different',role:'member'})
  reject(await f.start())
  f.plan.pop()
  f.sessions.set('b','archived')
  reject(await f.start())
  f.sessions.set('b','live')
  assert.deepEqual(await state(f),before)
  const count = f.plans.length
  const [one,conflict,same] = await Promise.all([f.start(),f.start(f.admin,'work '),f.start()])
  const {batchId} = value(one)
  reject(conflict,'IDEMPOTENCY_CONFLICT')
  assert.deepEqual(value(same),value(one))
  assert.equal(f.plans.length,count+1)
  const tasks = async()=>value(await f.progress(batchId)).tasks
  const [a,b] = await tasks()
  for (const [who,item,status] of [['a',a,'unknown'],['b',b,'succeeded']]) {
    const g = value(await f.claim(who,item.deliveryId))
    assert.deepEqual(Object.keys(g.work).sort(),['instruction','taskId'])
    value(await f.result(who,g.claimId,status))
  }
  const prior = await state(f)
  reject(await f.retry(a.deliveryId))
  f.warning = true
  reject(await f.retry(a.deliveryId,'again',false))
  reject(await f.retry(b.deliveryId))
  const ids = ['new-attempt','new-outbox',prior.events[0].id]
  f.configure({id:()=>ids.shift()})
  reject(await f.retry(a.deliveryId))
  assert.equal(ids.length,0)
  assert.deepEqual(await state(f),prior)
  const receipt = ()=>f.store.transaction(tx=>tx.receipt({sender:{kind:'owner'},requestId:'again'}))
  assert.equal(await receipt(),undefined)
  f.configure()
  const [retry,replay,extra] = await Promise.all([f.retry(a.deliveryId),f.retry(a.deliveryId),f.retry(a.deliveryId,'other')])
  const next = value(retry).deliveryId
  assert.deepEqual(value(replay),value(retry))
  reject(extra)
  assert.deepEqual((await receipt()).receipt.committed,{kind:'retry',deliveryId:next})
  const inbox = await f.rows('inbox')
  assert.deepEqual(inbox.find(i=>i.deliveryId===next),{...inbox.find(i=>i.deliveryId===a.deliveryId),
    retryOf:a.deliveryId,deliveryId:next,status:'queued'})
  assert.deepEqual((await tasks())[1],b.status==='queued'?{...b,status:'succeeded'}:b)
  assert.equal((await f.rows('tasks')).length,2)
  const sent = await Promise.all([f.wake(next),f.wake(next)])
  value(sent[0]); reject(sent[1])
  assert.deepEqual(f.wakes.map(w=>w[1]),[{deliveryId:next,hint:'claim'}])
  const [claim] = await Promise.all([f.claim('a',next),f.command('remove_member','a')])
  const g = value(claim)
  await f.command('add_member','a')
  reject(await f.claim('a',next))
  reject(await f.result('a',g.claimId))
})
test('M4.2 missing sibling task blocks recovery, result, replay and publication',async t=>{
  const f = await setup(t)
  const {batchId} = value(await f.start())
  const [a,b] = value(await f.progress(batchId)).tasks
  const g = value(await f.claim('a',a.deliveryId))
  await f.store.transaction(tx=>tx.delete('messaging.tasks',b.taskId))
  const before = await state(f)
  reject(await f.start())
  reject(await f.claim('a',a.deliveryId))
  reject(await f.result('a',g.claimId))
  reject(await f.wake(b.deliveryId))
  assert.deepEqual(await state(f),before)
  assert.equal(f.plans.length,1)
})
