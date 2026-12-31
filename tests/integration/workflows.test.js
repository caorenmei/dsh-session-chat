import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {fixture,agent,owner,pub,ok,denied,policy} from '../host/dispatch/fixture.js'
import {planning,retryWarnings,turnReader} from '../../src/host/integration/workflows.js'
import {command,workView} from '../../src/host/integration/ui.js'
import {register} from '../../src/host/integration/work.js'

const limits = {maxTasks:3,maxInstructionBytes:200,maxResponseBytes:300,timeoutMs:50}
const signal = new AbortController().signal

test('planner requires explicit bounds and lossless bounded JSON, aborts slow adapter',async () => {
  const adapter = raw => planning(limits,()=>({plan:()=>raw}),signal)
  await assert.rejects(planning(undefined,()=>({plan:()=> '[]'}),signal).planner('go'))
  await assert.rejects(planning(limits,()=>undefined,signal).planner('go'))
  for (const raw of ['[{"x":1,"x":2}]','[1,2,3,4]',' '.repeat(301),'{}',[],null])
    await assert.rejects(adapter(raw).planner('go'))
  await assert.rejects(adapter(wait(90,'[]')).planner('go'))
})

async function setup(t) {
  const f = await fixture(t,{...policy,rate:60,quota:200})
  const tools = new Map(), prompts = new Map()
  const ctx = {tools:{register:tool=>tools.set(tool.name,tool)},sessionQuery:{
    readSession:id=>({events:[{type:'turn/start'},...prompts.get(id)]})
  }}
  const turn = turnReader(ctx,f.store,e=>e.agent.session.id)
  const warnings = retryWarnings(owner)
  f.configure({trigger:turn,warningShown:warnings.warningShown,
    ...planning(limits,()=>({plan:instruction=>{
      f.plans.push(instruction)
      return JSON.stringify(f.plan)
    }}),signal)})
  Object.assign(f,{owner,turn,warnings,run:fn=>fn()})
  register(ctx,x=>x,f,{caller:e=>({kind:'session',sessionId:e.agent.session.id})})
  const tool = async (id,name,args)=>JSON.parse(await tools.get('group_'+name).execute(args,agent(id)))
  const act = (type,args)=>command(f,{type,groupId:'g',revision:f.revision,requestId:crypto.randomUUID(),...args})
  async function claim(id) {
    const [,hint,rpcId] = f.wakes.findLast(w=>w[0]===id)
    prompts.set(id,[{type:'user/message',data:{source:{kind:'user',rpcId},content:[{type:'text',text:JSON.stringify(hint)}]}}])
    return ok(await tool(id,'claim',{deliveryId:hint.deliveryId}))
  }
  await act('send',{body:'root',mentions:[f.admin]})
  await claim(f.admin)
  return {f,act,claim,tool,prompts,view:()=>workView(f,'g',f.revision)}
}

test('native turn and grant required, atomic rejection, idempotent batch, partial progress and warned retry',async t=>{
  const {f,tool,claim,act,prompts,view} = await setup(t)
  const input = {groupId:'g',requestId:'plan',instruction:'split'}
  const dispatch = args=>tool(f.admin,'dispatch',args)
  denied(await dispatch({...input,budget:10}),'INVALID_INPUT')
  denied(await tool('a','dispatch',input))
  const prompt = prompts.get(f.admin)[0].data
  const original = prompt.source.rpcId
  prompt.source.rpcId = 'unrelated'
  denied(await dispatch(input))
  assert.equal(f.plans.length,0)
  prompt.source.rpcId = original
  f.plan[1].sessionId = 'stranger'
  denied(await dispatch(input))
  assert.equal(f.wakes.length,1)
  assert.equal((await view()).attempts.length,1)
  assert.deepEqual((await view()).batches,[])
  f.plan[1].sessionId = 'b'
  const batch = ok(await dispatch(input))
  assert.deepEqual(ok(await dispatch(input)),batch)
  assert.deepEqual(f.plans,['split','split'])
  const {claimId} = await claim('a')
  const slot = {kind:'group',groupId:'g'}
  ok(await tool('a','memory_read',slot))
  const corrected = await act('correctMemory',{kind:'group',expectedRevision:null,body:'changed'})
  denied(await tool('a','memory_read',slot))
  ok(await tool('a','result',{claimId,status:'unknown'}))
  const [a,b] = (await view()).batches[0].tasks
  await act('cancelTask',{batchId:batch.batchId,taskId:b.taskId,deliveryId:b.deliveryId})
  const retry = {deliveryId:a.deliveryId,sideEffectsAcknowledged:true}
  await assert.rejects(act('retry',retry))
  const warning = await act('prepareRetry',{deliveryId:a.deliveryId})
  await assert.rejects(act('retry',{...retry,...warning,sideEffectsAcknowledged:false}))
  await assert.rejects(act('retry',{...retry,...warning,deliveryId:b.deliveryId}))
  await act('retry',{...retry,...warning})
  await act('retry',{...retry,...warning})
  await claim('a')
  assert.equal(ok(await tool('a','memory_read',slot)).revision,corrected.revision)
  const {attempts,batches} = await view()
  assert.deepEqual(batches[0].tasks.map(t=>t.status),['claimed','cancelled'])
  assert.equal(attempts.length,4)
  assert.deepEqual(attempts.find(d=>d.deliveryId===a.deliveryId).reads,[{kind:'group',revision:null,contentHash:null}])
  assert.equal(attempts.find(d=>d.retryOf===a.deliveryId).reads[0].contentHash,corrected.contentHash)
})

test('agent slots, owner CAS and audit, suspension, rejoin and rebind continuity',async t=>{
  const {f,tool,act,prompts} = await setup(t)
  const group = {groupId:'g',kind:'group'}
  const member = {...group,kind:'member'}
  const write = {expectedRevision:'',body:'initial'}
  const admin = ok(await tool(f.admin,'memory_write',{...group,...write}))
  prompts.set('a',[{type:'user/message',data:{source:{kind:'user'}}}])
  denied(await tool('a','memory_write',{...group,...write,expectedRevision:admin.revision}))
  denied(await tool(f.admin,'memory_write',{...member,...write,sessionId:'a'}))
  denied(await tool('a','memory_read',{...member,path:'../b.md'}))
  const file = ok(await tool('a','memory_write',{...member,...write}))
  const target = {kind:'member',sessionId:'a'}
  await assert.rejects(act('correctMemory',{...target,expectedRevision:null,body:'conflict'}))
  const fixed = await act('correctMemory',{...target,expectedRevision:file.revision,body:'fixed'})
  assert.deepEqual(fixed.audit.map(e=>e.phase),['committed','intent','committed','intent'])
  assert.equal(fixed.audit[0].role,'owner')
  await f.command('pause')
  const mutation = {...target,expectedRevision:fixed.revision,body:'forbidden'}
  await assert.rejects(act('correctMemory',mutation))
  denied(await tool('a','memory_write',{...member,...write,expectedRevision:fixed.revision}))
  assert.equal(ok(await tool('a','memory_read',member)).body,'fixed')
  await f.command('resume')
  await f.command('remove_member','a')
  await f.command('add_member','a')
  denied(await tool('a','memory_read',member))
  await f.command('delete_admin_session',f.admin)
  await assert.rejects(act('correctMemory',mutation))
  assert.equal((await act('readMemory',{kind:'group'})).body,'initial')
  await f.command('rebind')
  assert.equal((await act('readMemory',{kind:'group'})).revision,admin.revision)
})

test('local scope checks exact target sandbox, cwd and hard links before publishing',async t=>{
  const {local} = await import('../../src/host/integration/local.js')
  const {mkdtempSync,mkdirSync,linkSync,writeFileSync,rmSync} = await import('node:fs')
  const {resolve,join} = await import('node:path')
  const root = mkdtempSync(resolve('.tmp/e3-scope-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const actor = {id:'a',session:{id:'a'}}
  const workspace = {id:'work',sessionIds:['a','other']}
  const writes = []
  let mode = 'read-only', cwd = root
  const ctx = {baseUrl:'test',workspaceRegistry:{list:()=>[workspace],resolveBySession:()=>workspace,
    environments:{mainDirectory:()=>root}},agents:new Map([['a',actor]]),
    workingDirectory:{host:()=>undefined,get:()=>cwd},
    get:name=>name==='sandboxPolicy' && {resolve:({session})=>{
      assert.equal(session,actor.session)
      return {mode}
    }},
    fs:{sandboxMode:'workspace-write',resolve:path=>path,processPath:path=>path,
      stat:path=>path===root?{type:'directory'}:null,contains:(r,path)=>path.startsWith(r),
      writeBytes:(...args)=>writes.push(args)}}
  const ports = local(ctx,'profile',null,{},signal)
  const scope = await ports.files(ports.canonical('work'),{binding:{sessionId:'a'}})
  const name = 'g-67/members/61.md'
  const write = ()=>scope.writeAtomic(name,Buffer.from('text'),null)
  await assert.rejects(write())
  assert.equal(writes.length,0)
  await assert.rejects(scope.read('../outside.md'))
  mode = 'workspace-write'
  cwd = 'elsewhere'
  await assert.rejects(write())
  cwd = root
  ctx.fs.sandboxMode = undefined
  await assert.rejects(write())
  ctx.fs.sandboxMode = 'workspace-write'
  const file = join(root,'.dsh/groups',name)
  for (mode of ['workspace-write','danger-full-access']) {
    assert.equal(await write(),true)
    assert.equal(writes.at(-1)[0],file)
    assert.deepEqual(writes.at(-1)[4],{mode})
  }
  mkdirSync(join(root,'.dsh/groups/g-67/members'),{recursive:true})
  writeFileSync(join(root,'other'),'outside')
  linkSync(join(root,'other'),file)
  await assert.rejects(write())
  assert.equal(writes.length,2)
})
