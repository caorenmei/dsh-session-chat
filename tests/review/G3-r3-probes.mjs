import test from 'node:test'
import assert from 'node:assert/strict'
import {AdminHandleRegistry} from '../../src/host/runtime/index.js'
import {createLifecycle} from '../../src/host/lifecycle/index.js'
import {setup,group} from '../host/identity/fixture.js'

const plan=['a','b','c'].map(sessionId=>({sessionId,groupId:'g'+sessionId}))
const closed={code:'CLOSED'}
async function exercise(rows,cut,fail=false){
  const live=new Map(), acquired=[], released=[], calls=[], phases=[], attempts=[]
  const peer={id:'c'}
  if(fail)live.set('c',peer)
  let closing,at,duplicate
  function stop(){
    at=r.phase
    closing=r.close()
    duplicate=r.close()
    phases.push(r.phase)
    closing.catch(()=>{})
  }
  function hit(label){
    calls.push(label)
    if(label===cut&&!closing)stop()
    if(closing)phases.push(r.phase)
  }
  const counts={}
  const r=new AdminHandleRegistry({
    live(id){
      counts[id]=(counts[id]??0)+1
      hit(id+counts[id])
      return live.get(id)
    },
    async read(id){
      hit('read'+id)
      await Promise.resolve()
      hit('header'+id)
      return id==='b'&&!fail?'missing':'present'
    },
    async resumeOwnedAdmin({sessionId:id}){
      hit('resume'+id)
      await Promise.resolve()
      const h={agent:{id}}
      acquired.push(h)
      live.set(id,h.agent)
      hit('return'+id)
      return h
    },
    async disposeOwned(h){
      const id=h.agent.id
      hit('dispose'+id)
      attempts.push(id)
      await Promise.resolve()
      if(fail&&id==='a'&&attempts.filter(x=>x==='a').length<=2)throw Error('busy')
      assert.equal(live.get(id),h.agent)
      live.delete(id)
      released.push(h)
    }
  })
  const barrier=r.start(rows)
  assert.equal(barrier,r.start([...rows].reverse()))
  const outcome=barrier.then(value=>({value}),error=>({error}))
  if(typeof cut==='number'){
    for(let i=0;i<cut;i++)await Promise.resolve()
    if(r.phase==='ready'){
      const {value}=await outcome
      assert.deepEqual(value.map(x=>x.state),rows.length?['owned','missing','owned']:[])
      await r.close()
      assert.equal(live.size,0)
      assert.equal(released.length,acquired.length)
      return 'ready'
    }
    stop()
  }
  const {error}=await outcome
  assert.equal(at,'starting',String(cut))
  assert.equal(duplicate,closing)
  assert(error instanceof AggregateError)
  const codes=error.errors.map(x=>x.code)
  assert(codes.includes('CLOSED'))
  await assert.rejects(r.start(rows),closed)
  await assert.rejects(r.deleteAdmin(plan[0]),closed)
  if(fail){
    assert.deepEqual(codes.sort(),['CLOSED','DISPOSE_FAILED','FOREIGN_HANDLE'])
    await assert.rejects(closing,e=>e.errors[0].code==='DISPOSE_FAILED')
    assert.equal(r.phase,'cleanup_failed')
    assert.deepEqual(r.observations().filter(x=>x.held).map(x=>x.sessionId),['a'])
    await assert.rejects(r.start(rows),closed)
    await r.close()
    assert.deepEqual(attempts,['a','b','a','a'])
    assert.equal(live.get('c'),peer)
    console.log({codes,attempts,remaining:[...live.keys()]})
  }else{
    await closing
    assert.equal(attempts.length,acquired.length)
  }
  assert.equal(r.phase,'closed')
  assert(!phases.includes('ready'))
  assert.equal(live.size,Number(fail))
  assert(!r.observations().some(x=>x.held))
  assert.equal(released.length,acquired.length)
  for(const h of acquired)assert.equal(released.filter(x=>h===x).length,1)
  await assert.rejects(r.start(rows),closed)
  return calls
}

for(const rows of [[],plan])test('R3 consecutive microtask cuts through first ready, rows='+rows.length,async()=>{
  for(let i=0;i<=40;i++){
    if(await exercise(rows,i)==='ready'){
      console.log('rows',rows.length,'CLOSED at cuts 0..'+(i-1),'first ready control',i)
      return
    }
  }
  assert.fail('no successful control within bound')
})

test('R3 inline shutdown at every port callback including missing and mixed final sweep',async()=>{
  const labels=['a1','reada','headera','a2','resumea','returna','a3',
    'b1','readb','headerb','b2','c1','readc','headerc','c2','resumec','returnc','c3','a4','b3','c4']
  for(const [i,label] of labels.entries()){
    const calls=await exercise(plan,label)
    assert.deepEqual(calls.filter(x=>!x.startsWith('dispose')&&!/^(header|return)/.test(x)),
      labels.slice(0,i+1).filter(x=>!/^(header|return)/.test(x)))
  }
  console.log('inline cuts',labels)
})

test('R3 shutdown inside rollback, two disposal failures, retry only retained original',async()=>{
  await exercise(plan,'disposea',true)
})

test('R3 signed lifecycle closes during handoff, verification, member reconciliation and fence return',async t=>{
  const f=await setup(t)
  const row={record:f.record(),revision:f.record().revision,ownerPaused:false,adminArchived:false,history:[],inactive:[]}
  const store={transaction:fn=>fn({
    scan:name=>name==='lifecycle.groups'?[{id:group,value:structuredClone(row)}]:[],
    get:name=>name==='lifecycle.groups'?structuredClone(row):null
  })}
  for(const point of ['handoff','admin','member','exit']){
    let api,closing,handle,held=0,disposed=0
    function hit(name){if(point===name)closing=api.close()}
    api=createLifecycle({...f.ports,store,
      async fence(fn){const value=await fn(()=>true);queueMicrotask(()=>hit('exit'));return value},
      resolve(id){hit(id==='a'?'admin':'member');return f.ports.resolve(id)},
      runtime:{
        read:()=> 'present',
        live(id){if(handle&&id==='a'){if(++held===3)hit('handoff');return handle.agent}},
        resumeOwnedAdmin({sessionId}){return handle={agent:{id:sessionId}}},
        disposeOwned(h){assert.equal(h,handle);disposed++;handle=undefined}
      }})
    const start=api.start()
    assert.equal(start,api.start())
    const queued=assert.rejects(api.snapshot(group),/NOT_READY/)
    await assert.rejects(start,closed)
    assert(closing)
    await Promise.all([closing,queued])
    assert.equal(disposed,1)
    assert.equal(handle,undefined)
    await assert.rejects(api.start(),closed)
    await assert.rejects(api.snapshot(group),/NOT_READY/)
  }
})
