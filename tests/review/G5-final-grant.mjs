import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture,agent,owner,priv,ok} from '../host/dispatch/fixture.js'
import {register,drain} from '../../src/host/integration/work.js'

for(const file of ['group.json','b-61.json','discovery.json']) test('unverified current grant '+file, async t=>{
  const f=await fixture(t)
  const {canonical}=(await f.lifecycle.snapshot('g')).record
  for(const fields of [{action:'create',mode:'group',canonical},{action:'add_member',sessionId:'a'}])
    await f.lifecycle.command(owner,{actor:'owner',groupId:'h',correlationId:crypto.randomUUID(),
      expectedRevision:(await f.lifecycle.snapshot('h'))?.revision??null,...fields})
  const tools=new Map(), exec=agent('a'), service={...f,owner,run:fn=>fn()}
  const bind=()=>register({tools:{register:def=>tools.set(def.name,def)}},x=>x,service,
    {caller:who=>who===exec?{kind:'session',sessionId:'a'}:null})
  bind()
  const claim=async deliveryId=>JSON.parse(await tools.get('group_claim').execute({deliveryId},exec))
  const a=await f.delivery(ok(await f.send(priv('a'))).messageId)
  ok(await f.wake(a))
  console.log('initial',ok(await claim(a)).access)
  const b=await f.delivery(ok(await f.api.send(owner,(await f.lifecycle.snapshot('h')).revision,
    {groupId:'h',requestId:'second',scope:priv('a'),body:'next'})).messageId)
  console.log('healthy',await drain(service,false,'h'))
  const path='g-67/'+file, bytes=f.files.get(path)
  assert.ok(bytes)
  f.files.delete(path)
  console.log('inspect',await f.api.inspectDelivery(owner,f.revision,'g',a))
  const report=await drain(service,false,'h')
  console.log('missing',report)
  const next=report.accepted ? await claim(b) : null
  f.files.set(path,bytes)
  console.log('second',next,'restored',await claim(a),'statuses',(await f.rows('inbox')).map(i=>[i.groupId,i.status]))
  await f.lifecycle.close()
  await f.store.close()
  await f.open()
  Object.assign(service,{api:f.api,store:f.store,lifecycle:f.lifecycle})
  bind()
  console.log('reopened',file,(await claim(a)).value?.access,next && (await claim(b)).value?.access)
  assert.equal(report.accepted,0)
})



