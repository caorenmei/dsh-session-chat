import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {fixture,group,member,id,owner,groupId} from '../host/memory/fixture.js'
import {AdminHandleRegistry} from '../../src/host/runtime/index.js'
import {createLifecycle,currentBinding} from '../../src/host/lifecycle/index.js'

for(const archive of [false,true]) test('R2 suspended across reopen, absent or existing file, archive='+archive,async t=>{
  const f=await fixture(t)
  const old=f.admin, s=old.agent.session.id
  const first=archive?await f.write(f.m,member,'member before'):null
  const g=await f.write(old,group,'group before')
  const binding=currentBinding(await f.row(),id)
  async function reopen(){
    await f.close()
    await f.open()
    f.revision=(await f.row()).revision
  }
  const snapshot=async()=>({
    group:readFileSync(f.groupFile),member:existsSync(f.memberFile)?readFileSync(f.memberFile):null,
    row:await f.row(),ledger:await f.store.transaction(tx=>[tx.scan('memory.heads'),tx.audit()])
  })
  async function deny(code){
    const before=await snapshot()
    f.denyRead=true
    try{
      await assert.rejects(f.write(f.m,member,'denied',first?.revision??null),{message:code})
      await assert.rejects(f.correct(member,'denied',first?.revision??null),{message:code})
      await assert.rejects(f.correct(group,'denied',g.revision),{message:code})
    }finally{f.denyRead=false}
    assert.deepEqual(await snapshot(),before)
    assert.equal((await f.read(f.m,member)).revision,first?.revision??null)
    assert.equal((await f.read(owner,member,id)).body,first?.body??null)
    assert.equal((await f.read(f.m,group)).revision,g.revision)
  }
  if(archive){
    f.sessions.set(s,'archived')
    await f.api.observe({action:'archived',actor:'runtime',groupId,sessionId:s,profileId:'fixture',
      bindingId:currentBinding(await f.row(),s).bindingId,expectedRevision:f.revision,correlationId:'archive'})
    f.revision=(await f.row()).revision
    assert.equal((await f.row()).record.state,'paused')
    await deny('PAUSED')
  }
  await f.cmd('delete_admin_session',{sessionId:s})
  await reopen()
  await deny('PENDING_REBIND')
  assert.equal(currentBinding(await f.row(),s),undefined)
  assert.deepEqual(currentBinding(await f.row(),id),binding)
  const next=await f.cmd('rebind')
  assert(![id,s].includes(next.sessionId))
  await assert.rejects(f.write(old,group,'stale',g.revision),/FORBIDDEN/)
  const second=await f.write(f.m,member,'member after',first?.revision??null)
  const updated=await f.write(f.admin,group,'group after',g.revision)
  await f.correct(member,'fixed',second.revision)
  await f.correct(group,'edited',updated.revision)
  assert.equal((await f.read(f.m,member)).body,'fixed')
  assert.equal((await f.read(f.m,group)).body,'edited')
  const audit=await f.store.transaction(tx=>tx.audit().slice(-4).map(x=>x.value))
  assert.deepEqual(audit.map(x=>[x.author.role,x.phase]),Array(2).fill([['owner','intent'],['owner','committed']]).flat())
})

test('R2 lifecycle close before first turn, during fence return and after normal readiness',async()=>{
  for(const mode of ['before','queued','exit','ready']){
    const entered=Promise.withResolvers(), release=Promise.withResolvers()
    const api=createLifecycle({profileId:'r2',runtime:{},store:{transaction:fn=>fn({scan:()=>[],get:()=>null})},
      async fence(fn){const result=await fn(()=>true);entered.resolve();await release.promise;return result}})
    if(mode==='before')await api.close()
    const start=api.start()
    if(mode!=='before')assert.equal(api.start(),start)
    if(mode==='exit'||mode==='ready')await entered.promise
    if(mode==='ready'){
      release.resolve()
      assert.deepEqual(await start,[])
      assert.equal(await api.snapshot(groupId),null)
    }
    const queued=api.snapshot(groupId)
    const closing=api.close()
    release.resolve()
    if(mode!=='ready')await assert.rejects(start,{code:'CLOSED'})
    await assert.rejects(queued,/NOT_READY/)
    await assert.rejects(api.start(),{code:'CLOSED'})
    await closing
    await assert.rejects(api.start(),{code:'CLOSED'})
  }
})

test('R2 registry stops a three-admin plan at second resume and drains both exact capabilities once',async()=>{
  const entered=Promise.withResolvers(), release=Promise.withResolvers()
  const handles=[],disposed=[], live=new Map()
  const r=new AdminHandleRegistry({
    live:id=>live.get(id),read:()=> 'present',
    async resumeOwnedAdmin({sessionId:id}){
      if(id==='b'){entered.resolve();await release.promise}
      const h={agent:{id}}
      handles.push(h);live.set(id,h.agent);return h
    },
    disposeOwned(h){disposed.push(h);live.delete(h.agent.id)}
  })
  const plan=['a','b','c'].map(sessionId=>({groupId:sessionId,sessionId}))
  const start=r.start(plan)
  await entered.promise
  const closing=r.close()
  assert.equal(r.phase,'closing')
  await assert.rejects(r.start(plan),{code:'CLOSED'})
  release.resolve()
  await assert.rejects(start,e=>e.errors.some(x=>x.code==='CLOSED'))
  await closing
  assert.equal(r.phase,'closed')
  assert.equal(live.size,0)
  assert.deepEqual(handles.map(h=>h.agent.id),['a','b'])
  assert.equal(disposed.length,2)
  handles.forEach((h,i)=>assert.equal(disposed[i],h))
  await assert.rejects(r.start(plan),{code:'CLOSED'})
})

test('R2 synchronous shutdown on final live check cannot publish ready',async()=>{
  const controller=new AbortController()
  const plan=[{groupId:'g',sessionId:'s'}]
  const trace=[]
  let agent,heldChecks=0,closing,disposed=0
  const registry=new AdminHandleRegistry({
    read:()=> 'present',
    resumeOwnedAdmin({sessionId}){agent={id:sessionId};return {agent}},
    live(){
      // First held check is acquisition. Second is the final pre-ready check.
      if(agent && ++heldChecks===2)controller.abort()
      return agent
    },
    disposeOwned(h){assert.equal(h.agent,agent);disposed++;agent=undefined}
  })
  controller.signal.addEventListener('abort',()=>{
    trace.push(registry.phase)
    closing=registry.close()
    trace.push(registry.phase)
  },{once:true})
  const outcome=await registry.start(plan).then(
    rows=>({status:'resolved',held:rows[0].held}),
    e=>({status:'rejected',closed:e.code==='CLOSED'||e.errors?.some(x=>x.code==='CLOSED')}))
  trace.push(registry.phase)
  await closing
  trace.push(registry.phase)
  console.log('R2 final live check', {trace,outcome,disposed})
  assert.deepEqual(trace.slice(0,2),['starting','closing'])
  assert.equal(registry.phase,'closed')
  assert.equal(disposed,1)
  await assert.rejects(registry.start(plan),{code:'CLOSED'})
  assert.deepEqual(outcome,{status:'rejected',closed:true})
  assert(!trace.includes('ready'))
})

import {setup,group as signedGroup} from '../host/identity/fixture.js'
test('R2 lifecycle masks same synchronous final-check shutdown on signed restore',async t=>{
  const f=await setup(t)
  const row={record:f.record(),revision:f.record().revision,history:[],inactive:[],ownerPaused:false,adminArchived:false}
  const store={transaction:fn=>fn({
    scan:table=>table==='lifecycle.groups'?[{id:signedGroup,value:structuredClone(row)}]:[],
    get:table=>table==='lifecycle.groups'?structuredClone(row):null
  })}
  let agent,checks=0,closing,disposed=0
  const controller=new AbortController()
  const api=createLifecycle({...f.ports,store,fence:fn=>fn(()=>true),runtime:{
    read:()=> 'present',
    resumeOwnedAdmin({sessionId}){agent={id:sessionId};return {agent}},
    live(){if(agent && ++checks===2)controller.abort();return agent},
    disposeOwned(h){assert.equal(h.agent,agent);disposed++;agent=undefined}
  }})
  controller.signal.addEventListener('abort',()=>{closing=api.close()},{once:true})
  await assert.rejects(api.start(),{code:'CLOSED'})
  await closing
  assert.equal(disposed,1)
  await assert.rejects(api.snapshot(signedGroup),/NOT_READY/)
  await assert.rejects(api.start(),{code:'CLOSED'})
})
