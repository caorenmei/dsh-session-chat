import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture, owner, agent, priv, ok} from '../host/dispatch/fixture.js'
import {register, drain} from '../../src/host/integration/work.js'

for (const fault of ['missing','wrong signed binding','malformed']) {
  test('R2 delayed callback and generation rollover / '+fault, async t => {
    const f = await fixture(t)
    const snapshot = id => f.lifecycle.snapshot(id)
    const {canonical} = (await snapshot('g')).record
    const change = async (action,fields={}) => f.lifecycle.command(owner,{
      actor:'owner',groupId:'h',action,expectedRevision:(await snapshot('h'))?.revision ?? null,
      correlationId:crypto.randomUUID(),...fields
    })
    await change('create',{mode:'group',canonical})
    await change('add_member',{sessionId:'a'})
    const member = agent('a'), outsider = agent('b')
    let service, tools
    function attach(){
      tools = new Map()
      service = {...f,owner,run:fn=>fn()}
      register({tools:{register:def=>tools.set(def.name,def)}},x=>x,service,{
        caller:exec=>({kind:'session',sessionId:exec.agent.session.id})
      })
    }
    async function restart(){
      await f.lifecycle.close()
      await f.store.close()
      await f.open()
      attach()
    }
    attach()
    const call = async (name,args,exec=member) =>
      JSON.parse(await tools.get('group_'+name).execute(args,exec))
    const claim = (deliveryId,exec)=>call('claim',{deliveryId},exec)
    const finish = claimId=>call('result',{claimId,status:'succeeded'})
    const forbidden = {ok:false,code:'FORBIDDEN'}
    const busy = {ok:false,code:'UNAVAILABLE'}
    const h = await f.delivery(ok(await f.api.send(owner,(await snapshot('h')).revision,
      {groupId:'h',requestId:'h1',scope:priv('a'),body:'private-h'})).messageId)
    assert.equal((await drain(service,false,'h')).accepted,1)
    await change('pause')
    const send = async key=>f.delivery(ok(await f.send(priv('a'),key,key)).messageId)
    const g = await send('private-g')
    assert.equal((await drain(service)).accepted,1)
    const first = ok(await claim(g))
    assert.equal(first.access,'first')
    await change('resume')
    const path = 'g-67/b-61.json', bytes = f.files.get(path)
    assert.ok(bytes && f.files.has('g-68/b-61.json'))
    if (fault === 'missing') f.files.delete(path)
    else f.files.set(path,fault === 'malformed'?Buffer.from('{'):f.files.get('g-68/b-61.json'))
    for (let n=0;n<3;n++){
      if (n) await restart()
      assert.deepEqual(await claim(h),busy)
      assert.deepEqual(await claim(h,outsider),forbidden)
      assert.deepEqual(await claim(g),forbidden)
      assert.deepEqual(await finish(first.claimId),forbidden)
      for (const target of ['h',undefined]) assert.equal((await drain(service,true,target)).accepted,0)
      assert.deepEqual(f.wakes.map(w=>w[1].deliveryId),[h,g])
      assert.equal((await f.rows('claims')).length,1)
      assert.equal((await f.rows('results')).length,0)
    }
    f.files.set(path,bytes)
    assert.deepEqual(ok(await claim(g)),{...first,access:'recovered'})
    assert.deepEqual(await claim(h),busy)
    await f.command('remove_member','a')
    await f.command('add_member','a')
    const replacement = f.files.get(path)
    assert.notDeepEqual(replacement,bytes)
    const next = await send('new-generation')
    await restart()
    f.files.set(path,bytes)
    assert.deepEqual(await claim(g),forbidden)
    assert.deepEqual(await claim(next),forbidden)
    const second = ok(await claim(h))
    assert.equal(second.access,'first')
    f.files.set(path,replacement)
    await restart()
    assert.deepEqual(await claim(next),busy)
    assert.deepEqual(await claim(g),forbidden)
    assert.deepEqual(await finish(first.claimId),forbidden)
    assert.deepEqual(ok(await claim(h)),{...second,access:'recovered'})
    ok(await finish(second.claimId))
    assert.deepEqual(f.wakes.map(w=>w[1].deliveryId),[h,g,next])
    const third = ok(await claim(next))
    assert.equal(third.access,'first')
    assert.equal(third.work.message.body,'new-generation')
    assert.deepEqual(ok(await claim(next)),{...third,access:'recovered'})
    ok(await finish(third.claimId))
    assert.equal((await f.rows('claims')).length,3)
    assert.equal((await f.rows('results')).length,2)
    console.log(fault,'4 reopens, 3 distinct deliveries, 3 grants, 1 revoked, 2 results')
  })
}
