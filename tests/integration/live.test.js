import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, agent, owner, ok, denied, priv } from '../host/dispatch/fixture.js'
import { command, route, selectDefault } from '../../src/host/integration/ui.js'
import { register, drain, transport } from '../../src/host/integration/work.js'

test('default uses current exact ordinary candidates and rejects mixed states', () => {
  const here = {executionHostId:'local',directoryId:'here'}
  const row = (sessionId,role,createdAtMs,location=here,state='active') => ({
    sessionId,location,createdAtMs,identity:{role,state,evidence:'file_and_host_verified'}
  })
  const ineligible = [row('x','admin',99),row('z','member',98,{...here,directoryId:'elsewhere'})]
  assert.equal(selectDefault('g',here,ineligible).view,'room')
  assert.equal(selectDefault('g',here,[row('b','member',9),row('a','member',1),...ineligible]).sessionId,'b')
  assert.throws(() => selectDefault('g',here,[...ineligible,row('s','member',10,here,'paused')]))
})

test('HTTP ownership is authenticated before parsing input', async () => {
  let handler, runs=0
  route({webServer:{register:r => {handler=r.handler}}},{run:() => runs++})
  const req = {method:'POST',socket:{remoteAddress:'127.0.0.1'},
    headers:{'sec-fetch-site':'same-origin','content-type':'application/json'},
    async *[Symbol.asyncIterator]() { yield 'null' }}
  const peer = {principal:{kind:'owner'},signal:new AbortController().signal}
  const res = {setHeader(){},writeHead(code){assert.equal(code,409)},end(){}}
  await handler(req,res)
  await handler(req,res,{...peer,principal:{kind:'session'}})
  await handler({...req,socket:{remoteAddress:'10.0.0.1'}},res,peer)
  await handler({...req,headers:{...req.headers,'sec-fetch-site':'cross-site'}},res,peer)
  assert.equal(runs,0)
})

test('private command, protected lookup, forged input, removal, suspended queues and ambiguous handoff',async t => {
  const f = await fixture(t)
  const tools = new Map()
  const service = {...f,owner,run:fn => fn()}
  const a = agent('a'), b = agent('b')
  register({tools:{register:tool => tools.set(tool.name,tool)}},x => x,service,{
    caller:exec => exec === a || exec === b ? {kind:'session',sessionId:exec.agent.session.id} : null
  })
  const call = async (args,exec) => JSON.parse(await tools.get('group_claim').execute(args,exec))
  const send = {type:'send',groupId:'g',revision:f.revision,privateTo:'a',body:'only-a',requestId:'one'}
  f.failTransport = true
  await command(service,send)
  const id = f.wakes[0][1].deliveryId
  assert.deepEqual(f.wakes[0][1],{deliveryId:id,hint:'claim'})
  const messageId = (await f.rows('inbox'))[0].source.messageId
  for (const who of [f.admin,'b','other']) denied(await f.call('message',who,messageId))
  assert.deepEqual(ok(await f.call('room',f.admin)),[])
  assert.equal(ok(await f.call('message','a',messageId)).body,'only-a')
  denied(await call({deliveryId:id,sessionId:'a'},b),'INVALID_INPUT')
  denied(await call({deliveryId:id},agent('a')))
  denied(await call({deliveryId:id},b))
  await f.command('pause')
  await drain(service,true)
  denied(await call({deliveryId:id},a))
  assert.equal(f.wakes.length,1)
  await f.command('resume')
  f.failTransport = false
  await drain(service)
  assert.notEqual(f.wakes[0][2],f.wakes[1][2])
  const grant = ok(await call({deliveryId:id},a))
  assert.equal(grant.work.message.body,'only-a')
  await f.command('remove_member','a')
  denied(await call({deliveryId:id},a))
  denied(await f.call('message','a',messageId))
  denied(await f.result('a',grant.claimId))
  await f.command('delete_admin_session',f.admin)
  await drain(service,true)
  assert.equal(f.wakes.length,2)
  denied(await f.send(priv('b'),'new'))
})

test('queue transport sends closed hints only and requires positive receipt',async () => {
  const sent = []
  const send = transport({sessionController:{prompt:async r => {sent.push(r); return {accepted:false}}}},
    new AbortController().signal)
  const hint = {deliveryId:'d',hint:'claim'}
  await assert.rejects(send('a',{...hint,body:'secret'},'r'))
  assert.equal(await send('a',hint,'fresh'),false)
  assert.deepEqual(sent,[{sessionId:'a',mode:'queue',requestId:'fresh',content:[{type:'text',text:JSON.stringify(hint)}]}])
})
