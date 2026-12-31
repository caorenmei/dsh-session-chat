import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, agent, owner, ok, denied, priv } from '../host/dispatch/fixture.js'
import { command } from '../../src/host/integration/ui.js'
import { drain, register, transport } from '../../src/host/integration/work.js'

// In-process Host boundary. Keep DSH queue acceptance separate from the
// delayed model callbacks, including across real store close/reopen.
function connect(f) {
  const tools = new Map()
  const member = agent('a')
  const service = {...f,owner,ports:{targetExec:agent},run:fn => fn()}
  register({tools:{register:t => tools.set(t.name,t)}},x => x,service,{
    caller:exec => exec === member ? {kind:'session',sessionId:'a'} : null
  })
  return {
    pump:() => drain(service,true),
    tool:async (method,args) => JSON.parse(await tools.get('group_'+method).execute(args,member)),
    async post(type,fields={}) {
      const {revision} = await f.lifecycle.snapshot('g')
      return command(service,{groupId:'g',revision,type,requestId:crypto.randomUUID(),...fields})
    }
  }
}

for (const claimed of [false,true]) test('rejoin after cold hint, first grant = '+claimed,async t => {
  const f = await fixture(t)
  let host = connect(f)
  await host.post('send',{mentions:['a'],body:'cold-three'})
  const old = f.wakes[0][1].deliveryId
  const grant = claimed && ok(await host.tool('claim',{deliveryId:old}))
  await host.post('remove',{sessionId:'a'})
  await host.post('add',{sessionId:'a'})
  await assert.rejects(host.post('wake'))
  await host.post('send',{mentions:['a'],body:'rejoin-four'})
  const next = f.wakes[1][1].deliveryId
  assert.notEqual(old,next)
  await host.post('wake')
  for (let i=0;i<2;i++) {
    await f.lifecycle.close()
    await f.store.close()
    await f.open()
    host = connect(f)
    assert.equal((await host.pump()).accepted,1)
    denied(await host.tool('claim',{deliveryId:old}))
    if (grant) denied(await host.tool('result',{claimId:grant.claimId,status:'succeeded'}))
  }
  assert.deepEqual(f.wakes.map(w => w[1].deliveryId),[old,next,next,next,next])
  assert.equal(new Set(f.wakes.map(w => w[2])).size,5)
  const current = ok(await host.tool('claim',{deliveryId:next}))
  assert.equal(current.work.message.body,'rejoin-four')
  await assert.rejects(host.post('wake'))
  ok(await host.tool('result',{claimId:current.claimId,status:'unknown'}))
  assert.equal((await f.rows('results')).length,1)
  assert.equal(f.wakes.length,5)
})

async function addSharedGroup(f) {
  const {canonical} = (await f.lifecycle.snapshot('g')).record
  const change = async fields => f.lifecycle.command(owner,{actor:'owner',groupId:'h',
    expectedRevision:(await f.lifecycle.snapshot('h'))?.revision ?? null,
    correlationId:crypto.randomUUID(),...fields})
  await change({action:'create',mode:'group',canonical})
  await change({action:'add_member',sessionId:'a'})
  return (await f.lifecycle.snapshot('h')).revision
}

test('delayed h hint cannot claim across unresolved g grant after restart',async t => {
  const f = await fixture(t)
  const revision = await addSharedGroup(f)
  const change = async action => f.lifecycle.command(owner,{actor:'owner',groupId:'h',action,
    correlationId:crypto.randomUUID(),expectedRevision:(await f.lifecycle.snapshot('h')).revision})
  const h = await f.delivery(ok(await f.api.send(owner,revision,{groupId:'h',
    requestId:'early',scope:priv('a'),body:'early'})).messageId)
  assert.equal((await drain({...f,owner},false,'h')).accepted,1)
  await change('pause')
  let host = connect(f)
  await host.post('send',{privateTo:'a',body:'busy'})
  const g = f.wakes[1][1].deliveryId
  const grant = ok(await host.tool('claim',{deliveryId:g}))
  await change('resume')
  const path = 'g-67/b-61.json'
  const bytes = f.files.get(path)
  f.files.delete(path)
  await f.lifecycle.close()
  await f.store.close()
  await f.open()
  host = connect(f)
  // Deliver the old callback before any recovery drain.
  denied(await host.tool('claim',{deliveryId:h}),'UNAVAILABLE')
  f.files.set(path,bytes)
  ok(await host.tool('result',{claimId:grant.claimId,status:'unknown'}))
  assert.equal(ok(await host.tool('claim',{deliveryId:h})).access,'first')
  assert.equal(f.wakes.length,2)
})

for (const mode of ['missing','corrupt','remove','delete']) test('outstanding shared grant / '+mode,async t => {
  const f = await fixture(t)
  const revision = await addSharedGroup(f)
  let host = connect(f)
  const claim = deliveryId => host.tool('claim',{deliveryId})
  const wake = () => drain({...f,owner},false,'h')
  const g = await f.delivery(ok(await f.send(priv('a'))).messageId)
  ok(await f.wake(g))
  const grant = ok(await claim(g))
  const h = await f.delivery(ok(await f.api.send(owner,revision,{groupId:'h',
    requestId:'next',scope:priv('a'),body:'next'})).messageId)
  assert.equal((await wake()).accepted,0)
  const path = 'g-67/b-61.json'
  const bytes = f.files.get(path)
  assert.ok(bytes)
  if (mode === 'remove') await host.post('remove',{sessionId:'a'})
  if (mode === 'delete') await host.post('delete',{confirmed:true})
  if (mode === 'corrupt') f.files.set(path,Buffer.from('{'))
  else f.files.delete(path)
  const unresolved = mode === 'missing' || mode === 'corrupt'
  async function blocked() {
    assert.deepEqual(await claim(h),{ok:false,code:'UNAVAILABLE'})
    denied(await claim(g))
    assert.equal((await wake()).accepted,0)
    assert.equal((await host.pump()).accepted,0)
    assert.equal(f.wakes.length,1)
    assert.equal((await f.rows('claims')).length,1)
    assert.equal((await f.rows('inbox')).find(i => i.deliveryId === h).status,'queued')
  }
  if (unresolved) await blocked()
  await f.lifecycle.close()
  await f.store.close()
  await f.open()
  host = connect(f)
  if (unresolved) {
    await blocked()
    f.files.set(path,bytes)
    assert.deepEqual(ok(await claim(g)),{...grant,access:'recovered'})
    denied(await claim(h),'UNAVAILABLE')
    assert.equal((await wake()).accepted,0)
    ok(await host.tool('result',{claimId:grant.claimId,status:'succeeded'}))
  } else {
    denied(await claim(g))
    assert.equal((await wake()).accepted,1)
  }
  assert.deepEqual(f.wakes.map(w => w[1].deliveryId),[g,h])
  assert.equal(ok(await claim(h)).access,'first')
})

for (const mode of ['pause','delete','grant','ambiguous']) test('shared busy session / '+mode,async t => {
  const f = await fixture(t)
  const revision = await addSharedGroup(f)
  const requests = []
  f.configure({transport:transport({sessionController:{prompt:async request => {
    requests.push(request)
    if (mode === 'ambiguous' && requests.length === 1) throw Error('lost ACK')
    return {accepted:true}
  }}},new AbortController().signal)})
  const host = connect(f)
  await host.post('send',{mentions:['a'],body:'busy'})
  const old = JSON.parse(requests[0].content[0].text).deliveryId
  const grant = mode === 'grant' && ok(await host.tool('claim',{deliveryId:old}))
  const fresh = await f.delivery(ok(await f.api.send(owner,revision,{groupId:'h',
    requestId:'next',scope:priv('a'),body:'next'})).messageId)
  const wake = () => drain({...f,owner},true,'h')
  assert.equal((await wake()).accepted,0)
  if (mode === 'delete') await host.post('delete',{confirmed:true})
  else if (mode === 'ambiguous') {
    const late = ok(await host.tool('claim',{deliveryId:old}))
    ok(await host.tool('result',{claimId:late.claimId,status:'unknown'}))
  } else {
    await host.post('pause')
    if (grant) {
      assert.equal((await wake()).accepted,0)
      assert.equal(ok(await host.tool('claim',{deliveryId:old})).access,'recovered')
      ok(await host.tool('result',{claimId:grant.claimId,status:'unknown'}))
    }
  }
  if (requests.length === 1) assert.equal((await wake()).accepted,1)
  assert.deepEqual(requests.map(r => [r.mode,JSON.parse(r.content[0].text).deliveryId]),
    [['queue',old],['queue',fresh]])
  const active = ok(await host.tool('claim',{deliveryId:fresh}))
  if (mode === 'pause') {
    await host.post('resume')
    denied(await host.tool('claim',{deliveryId:old}))
    assert.equal(requests.length,2)
  }
  ok(await host.tool('result',{claimId:active.claimId,status:'unknown'}))
})

test('offline baseline public, private, pause, rebind and cold recovery', async t => {
  const f = await fixture(t)
  let host = connect(f)
  async function finish(body) {
    const {deliveryId} = f.wakes.at(-1)[1]
    const grant = ok(await host.tool('claim',{deliveryId}))
    assert.equal(grant.access,'first')
    assert.equal(grant.work.message.body,body)
    ok(await host.tool('result',{claimId:grant.claimId,status:'succeeded'}))
  }
  await host.post('send',{mentions:['a'],body:'public-one'})
  await finish('public-one')
  await host.post('send',{privateTo:'a',body:'private-two'})
  await finish('private-two')
  await host.post('pause')
  await host.post('resume')
  await host.post('deleteAdmin',{confirmed:true})
  await host.post('rebind',{confirmed:true})
  assert.notEqual((await f.lifecycle.snapshot('g')).record.adminSessionId,f.admin)
  await host.post('send',{mentions:['a'],body:'cold-three'})
  await f.lifecycle.close()
  await f.store.close()
  await f.open()
  host = connect(f)
  assert.equal((await host.pump()).accepted,1)
  await finish('cold-three')
  assert.equal(f.wakes.length,4)
  assert.deepEqual(f.wakes[2][1],f.wakes[3][1])
  assert.notEqual(f.wakes[2][2],f.wakes[3][2])
  assert.equal((await f.rows('claims')).length,3)
  assert.equal((await f.rows('results')).length,3)
  await host.post('remove',{sessionId:'a'})
  await host.post('delete',{confirmed:true})
})
