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

test('owner route accepts Web same-origin and Desktop proxy metadata only on loopback', async () => {
  let handler, runs=0, reads=0
  route({webServer:{register:r => {handler=r.handler}}},{run:() => ++runs})
  const json = {'content-type':'application/json'}
  const desktop = {...json,'sec-fetch-mode':'cors',
    'user-agent':'Mozilla/5.0 @deepseek-ai/dsh-desktop/0.4.0-rc.2 Chrome/130'}
  async function request(headers,expected,kind='owner',address='127.0.0.1',method='POST') {
    let status=200
    const req = {method,socket:{remoteAddress:address},headers,setEncoding(){reads++},
      async *[Symbol.asyncIterator]() { yield 'null' }}
    const peer = {principal:{kind},signal:new AbortController().signal}
    const res = {setHeader(){},writeHead(code){status=code},end(){}}
    await handler(req,res,peer)
    assert.equal(status,expected)
  }
  await request({...json,'sec-fetch-site':'same-origin'},200)
  await request(desktop,200)
  for (const headers of [json,{...desktop,'sec-fetch-site':'cross-site'},
    {...desktop,'sec-fetch-site':'same-site'},{...desktop,origin:'null'},
    {...desktop,'sec-fetch-mode':'no-cors'},{...desktop,'sec-fetch-mode':undefined},
    {...desktop,'user-agent':'Chrome/130'},{...desktop,'user-agent':undefined},
    {...desktop,'user-agent':'@deepseek-ai/dsh-desktop/'},{...desktop,'content-type':'text/plain'}])
    await request(headers,409)
  await request(desktop,409,'session')
  await request(desktop,409,'owner','10.0.0.1')
  await request(desktop,409,'owner','::1','GET')
  assert.equal(reads,2)
  assert.equal(runs,2)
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

test('owner multi-target validation precedes every write and wake, including stale bindings', async t => {
  const f = await fixture(t)
  const s = {...f,owner}
  const send = args => command(s,{type:'send',groupId:'g',revision:f.revision,requestId:'same',body:'review',...args})
  for (const mentions of [null,'a',['a','a'],['a','other'],['a','*'],['a','@all']])
    await assert.rejects(send({mentions}))
  for (const args of [{privateTo:null},{privateTo:['a','b']},{privateTo:'a',mentions:[]},{body:'@all check'}])
    await assert.rejects(send(args))
  const revision = f.revision
  await f.command('remove_member','b')
  await assert.rejects(send({mentions:['a','b']}))
  await f.command('add_member','b')
  await assert.rejects(send({mentions:['a','b'],revision}))
  for (const name of ['messages','inbox','outbox','chains','attempts']) assert.deepEqual(await f.rows(name),[])
  assert.equal(f.wakes.length,0)
  await send({mentions:['a','b']})
  await send({mentions:['a','b']})
  assert.deepEqual(f.wakes.map(w=>w[0]).sort(),['a','b'])
  assert.equal((await f.rows('messages')).length,1)
})

test('registered replies inherit visibility and owner inbox preserves the original endpoint', async t => {
  const f = await fixture(t)
  const s = {...f,owner,run:fn=>fn()}
  const tools = new Map()
  register({tools:{register:tool=>tools.set(tool.name,tool)}},x=>x,s,{
    caller:exec=>({kind:'session',sessionId:exec.agent.session.id})
  })
  assert.ok(!tools.has('group_send'))
  const call = async (who,name,args) => JSON.parse(await tools.get('group_'+name).execute(args,agent(who)))
  const read = args => command(s,{type:'readPrivate',groupId:'g',revision:f.revision,requestId:'read',...args})
  await assert.rejects(read({sessionId:'a'}))
  const {messageId} = ok(await f.send(priv('a'),'private','original'))
  const deliveryId = await f.delivery(messageId)
  await drain(s)
  const {claimId} = ok(await call('a','claim',{deliveryId}))
  const input = {groupId:'g',requestId:'reply',parentMessageId:messageId,body:'direct response'}
  for (const args of [{...input,mentions:[]},{...input,mentions:['b']},{...input,privateTo:'b'},
    {groupId:'g',requestId:'new',body:'new'}]) denied(await call('a','reply',args))
  const reply = ok(await call('a','reply',input))
  assert.deepEqual(ok(await call('a','reply',input)),reply)
  denied(await call('a','reply',{...input,requestId:'next',parentMessageId:reply.messageId}))
  ok(await call('a','result',{claimId,status:'succeeded'}))
  assert.equal(f.wakes.length,1)
  assert.equal(ok(await f.call('message','a',reply.messageId)).body,input.body)
  for (const id of ['b',f.admin,'other']) {
    denied(await call(id,'reply',input))
    denied(await call(id,'claim',{deliveryId}))
    denied(await f.call('message',id,reply.messageId))
    const room = await call(id,'room',{groupId:'g'})
    if (id==='other') denied(room)
    else assert.deepEqual(ok(room),[])
  }
  const expected = {groupId:'g',threads:[{messageId,sessionId:'a',body:'original',replies:[{...reply,body:input.body}]}]}
  assert.deepEqual(await read(),expected)
  await f.command('remove_member','a')
  await f.command('add_member','a')
  denied(await f.call('message','a',reply.messageId))
  assert.deepEqual(await read(),expected)
  await f.command('pause')
  assert.deepEqual(await read(),expected)
  await command(s,{type:'delete',confirmed:true,requestId:'delete',groupId:'g',revision:f.revision})
  f.revision = (await f.lifecycle.snapshot('g')).revision
  await assert.rejects(read())
})
