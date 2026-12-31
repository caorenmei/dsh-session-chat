import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync,symlinkSync,existsSync} from 'node:fs'
import {join,dirname,resolve,basename} from 'node:path'
import {randomUUID} from 'node:crypto'
import {fixture,owner,id,groupId,group,member} from '../host/memory/fixture.js'
import {createAccess} from '../../src/host/access/index.js'
import {AdminHandleRegistry} from '../../src/host/runtime/index.js'
import {createLifecycle,currentBinding} from '../../src/host/lifecycle/index.js'
import {openStore} from '../../src/host/store/index.js'
import {provisionKey,loadKey,digest} from '../../src/host/identity/keys.js'

test('R1 delayed restore, displacement before readiness, release only original capabilities',async()=>{
  const live=new Map(), released=[], gate=Promise.withResolvers(), inside=Promise.withResolvers()
  const r=new AdminHandleRegistry({
    read:()=> 'present',live:s=>live.get(s),
    async resumeOwnedAdmin({sessionId:s}){
      if(s==='b'){inside.resolve();await gate.promise}
      const agent={id:s}
      live.set(s,agent)
      return {agent}
    },
    disposeOwned(h){released.push(h.agent);if(live.get(h.agent.id)===h.agent)live.delete(h.agent.id)}
  })
  const a={groupId:'one',sessionId:'a'}
  const starting=r.start([a,{groupId:'two',sessionId:'b'}])
  await inside.promise
  await assert.rejects(r.deleteAdmin(a),{code:'NOT_READY'})
  const original=live.get('a'), other={id:'a'}
  live.set('a',other)
  gate.resolve()
  await assert.rejects(starting,e=>e.errors[0].code==='FOREIGN_HANDLE')
  await Promise.all([r.close(),r.close()])
  assert.equal(live.get('a'),other)
  assert.equal(released[0],original)
  assert.equal(released.length,2)
})

// Independent runtime and conditional document ports. No DSH process.
async function harness(t){
  const base=process.cwd()
  const root=mkdtempSync(resolve('tests/review/G3-scratch-'))
  const dataDir=join(root,'data'), cwd=join(root,'cwd')
  mkdirSync(cwd);mkdirSync(dataDir,{mode:0o700})
  const f={calls:[],live:new Map(),files:new Map(),facts:new Map([['m','live']])}
  t.after(async()=>{
    try {await f.api?.close();await f.store?.close()}
    finally {process.chdir(base);rmSync(root,{recursive:true,force:true})}
  })
  process.chdir(cwd)
  const config={dataDir,workspaces:[cwd]},pin=provisionKey(config)
  const canonical={executionHostId:'test',directoryId:'home'},profileId='R'
  const acquire=({sessionId:s})=>{
    const agent={id:s}
    f.live.set(s,agent)
    return {agent}
  }
  const store=f.store=openStore(dataDir)
  const ports={store,profileId,key:()=>loadKey(config,pin),cwd:()=>cwd,fence:fn=>fn(()=>true),
    caller:e=>e===owner?{kind:'owner'}:undefined,sessionCaller:()=>undefined,
    resolve:s=>({sessionId:s,profileId,status:f.facts.get(s),owned:true,location:canonical}),
    runtime:{
      live:s=>f.live.get(s),read:s=>['live','archived'].includes(f.facts.get(s))?'present':'missing',
      createOwnedAdmin(x){f.facts.set(x.sessionId,'live');return acquire(x)},
      resumeOwnedAdmin:acquire,
      disposeOwned({agent}){f.calls.push('release');if(f.live.get(agent.id)===agent)f.live.delete(agent.id)},
      permanentlyDelete(s){
        f.calls.push('delete')
        assert(!f.live.has(s))
        if(f.refuse)throw Error('refused')
        f.facts.set(s,f.unknown?'unknown':'absent')
        return [s]
      }
    },
    files:location=>{
      const read=p=>f.files.get(p)??null
      const matches=(p,h)=>(read(p)?digest(read(p)):null)===h
      return {profileId,location,read,
        writeAtomic(p,b,h){if(!matches(p,h))return false;f.files.set(p,b);return true},
        removeAtomic:(p,h)=>matches(p,h)&&f.files.delete(p)}
    },cleanGroupMemory:()=>true}
  f.open=()=>{f.api=createLifecycle(ports);return f.api.start()}
  await f.open()
  f.row=()=>f.api.snapshot(groupId)
  f.cmd=async(action,extra={})=>f.api.command(owner,{groupId,action,actor:'owner',
    correlationId:randomUUID(),expectedRevision:(await f.row())?.revision??null,...extra})
  f.binding={canonical,mode:'group'}
  f.s=(await f.cmd('create',f.binding)).sessionId
  f.del=()=>f.cmd('delete_admin_session',{sessionId:f.s})
  return f
}

test('R2 foreign same-ID substitution blocks lifecycle delete and survives explicit group termination',async t=>{
  const f=await harness(t), foreign={id:f.s}
  f.live.set(f.s,foreign)
  await assert.rejects(f.del(),e=>e.code==='HANDLE_BUSY'&&e.restartNeeded)
  assert.equal((await f.row()).record.state,'active')
  assert.deepEqual(f.calls,[])
  const end=await f.cmd('delete_group',{confirmed:true})
  assert.equal(end.cleanup,'complete')
  assert.equal(f.live.get(f.s),foreign)
  assert.deepEqual(f.calls,['release'])
  assert.equal((await f.row()).tombstone.input.payload.state,'deleted')
})

test('R3 refused delete, cold retry with returned ID but unknown fact, independent absence on restart',async t=>{
  const f=await harness(t)
  f.refuse=true
  await assert.rejects(f.del(),/DELETE_FAILED/)
  assert.equal((await f.row()).record.state,'active')
  await assert.rejects(f.api.withGroup(groupId,1,()=>assert.fail()),/HANDLE_BUSY/)
  f.refuse=false;f.unknown=true
  await assert.rejects(f.del(),/UNVERIFIED/)
  assert.equal((await f.row()).record.state,'active')
  await f.api.close()
  f.facts.set(f.s,'absent')
  await f.open()
  assert.equal((await f.row()).record.state,'pending_rebind')
  const next=await f.cmd('rebind',f.binding)
  assert.notEqual(next.sessionId,f.s)
  assert.deepEqual((await f.row()).history,[f.s])
  assert.deepEqual(f.calls,['release','delete','delete'])
})

test('R4 concurrent delete intents use one effect, immutable prior queue and stale event',async t=>{
  const f=await harness(t)
  await f.cmd('add_member',{sessionId:'m'})
  const row=await f.row(), b=currentBinding(row,'m')
  const event={groupId,action:'archived',actor:'runtime',profileId:'R',sessionId:'m',
    bindingId:b.bindingId,expectedRevision:row.revision,correlationId:randomUUID()}
  await f.store.transaction(tx=>tx.insert('queue','q',{groupId,status:'queued'}))
  const winners=await Promise.allSettled([f.del(),f.del()])
  assert.equal(winners.filter(w=>w.status==='fulfilled').length,1)
  assert.equal(winners.find(w=>w.status==='rejected').reason.message,'VERSION_CONFLICT')
  assert.deepEqual(f.calls,['release','delete'])
  assert.deepEqual(await f.api.observe(event),{ignored:true})
  assert.deepEqual(currentBinding(await f.row(),'m'),b)
  assert.deepEqual(await f.store.transaction(tx=>tx.get('queue','q')),{groupId,status:'queued'})
  await assert.rejects(f.cmd('rebind',{mode:'group',canonical:{executionHostId:'test',directoryId:'elsewhere'}}))
  assert.equal((await f.row()).record.state,'pending_rebind')
})

test('R5 close then start must not report a successful barrier with no live handle',async t=>{
  const f=await harness(t)
  await f.api.close()
  assert.equal(f.live.size,0)
  await assert.rejects(f.api.snapshot(groupId),/NOT_READY/)
  const outcome=await f.api.start().then(()=> 'resolved',()=> 'rejected')
  console.log('R5 after close start='+outcome+' live='+f.live.size+' snapshot=NOT_READY')
  assert.equal(outcome,'rejected')
})

test('R6 junction in member path refuses read, creation and correction with no destination change',async t=>{
  const f=await fixture(t)
  const dest=join(f.local,'redirect')
  mkdirSync(dest)
  symlinkSync(dest,dirname(f.memberFile),'junction')
  const file=join(dest,basename(f.memberFile))
  await assert.rejects(f.write(f.m,member,'new'),/REDIRECT/)
  assert(!existsSync(file))
  writeFileSync(file,'untouched')
  await assert.rejects(f.read(f.m,member),/REDIRECT/)
  await assert.rejects(f.correct(member,'edit'),/REDIRECT/)
  assert.equal(readFileSync(file,'utf8'),'untouched')
})

test('R7 external empty edit, stale owner CAS, immutable read set and terminal cleanup retry',async t=>{
  const f=await fixture(t)
  const before=await f.read(f.m,member)
  const saved=await f.write(f.m,member,'retained')
  assert.deepEqual(before.versions,{memberRevision:null})
  assert(Object.isFrozen(saved.versions))
  await f.write(f.admin,group,'original')
  writeFileSync(f.groupFile,'')
  const empty=await f.read(f.m,group)
  assert(empty.revision&&empty.body==='')
  writeFileSync(f.groupFile,'external')
  await assert.rejects(f.correct(group,'edit',empty.revision),/VERSION_CONFLICT/)
  assert.equal(readFileSync(f.groupFile,'utf8'),'external')
  f.failRemove=true
  assert.equal((await f.cmd('delete_group',{confirmed:true})).cleanup,'pending')
  await f.close();await f.open()
  await assert.rejects(f.read(f.m,member),/DELETED/)
  f.failRemove=false
  assert.equal((await f.cmd('retry_cleanup')).cleanup,'complete')
  assert(!existsSync(f.groupFile))
  assert.equal(readFileSync(f.memberFile,'utf8'),'retained')
})

for(const paused of [false,true])test('R8 suspended write must agree with M2.4, prior owner pause='+paused,async t=>{
  const f=await fixture(t)
  const first=await f.write(f.m,member,'first')
  if(paused){
    await f.cmd('pause')
    await assert.rejects(f.write(f.m,member,'second',first.revision),/PAUSED/)
  }
  await f.cmd('delete_admin_session',{sessionId:f.admin.agent.session.id})
  const row=await f.row(), {location,bindingId}=currentBinding(row,id)
  const {state,adminSessionId}=row.record
  const decision=await createAccess({identity:f.api.identity,
    caller:()=>({kind:'session',sessionId:id,location}),
    facts:()=>({groupId,state,adminSessionId,location,memberSessionId:id,current:{sessionId:id,bindingId}})
  }).authorize(f.m,{groupId,operation:'write_member_memory',targetSessionId:id})
  assert.equal(decision.code,'PENDING_REBIND')
  const outcome=await f.write(f.m,member,'second',first.revision).then(()=> 'accepted',e=>e.message)
  const phases=await f.store.transaction(tx=>tx.audit().map(x=>x.value)
    .filter(x=>x.expectedRevision===first.revision).map(x=>x.phase))
  const bytes=readFileSync(f.memberFile,'utf8')
  console.log('R8', {paused,state,ownerPaused:row.ownerPaused,access:decision.code,outcome,phases,bytes})
  assert.deepEqual({outcome,phases,bytes},{outcome:'PENDING_REBIND',phases:[],bytes:'first'})
})
