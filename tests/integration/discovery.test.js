import test from 'node:test'
import assert from 'node:assert/strict'
import {realpathSync} from 'node:fs'
import {local} from '../../src/host/integration/local.js'
import {snapshot} from '../../src/host/integration/ui.js'
import {folder} from '../../src/host/identity/documents.js'

test('cold inspection needs explicit local projection, registered ownership and stable header, never an execution caller',async()=>{
  const path=realpathSync.native('.tmp')
  const workspace={id:'workspace',sessionIds:['cold']}
  const header={id:'cold',createdAt:1,cwd:path,agentPreset:'standard'}
  const values={workingDirectory:path}
  let disposed=0, matches=[workspace]
  const ctx={baseUrl:'test',agents:new Map(),workspaceRegistry:{
    list:()=>[workspace],resolveBySession:()=>workspace,archivedSessionIds:[],
    findByMainDirectory:()=>matches,environments:{mainDirectory:()=>path}
  },sessionQuery:{observeSession:()=>({header,projections:{values},[Symbol.dispose](){disposed++}})},
  fs:{resolve:p=>p,processPath:p=>p,stat:()=>({type:'directory'})}}
  const p=local(ctx,'test',null,{},new AbortController().signal)
  const reader=p.reader({...header})
  const inspect=()=>p.resolve('cold',reader)
  assert.throws(()=>p.sessionCaller(reader))
  assert.throws(()=>p.identityCaller({id:'cold'}))
  await assert.rejects(inspect(),/unreachable/)
  values.workingDirectoryHost={id:'remote'}
  await assert.rejects(inspect(),/unreachable/)
  values.workingDirectoryHost=null
  assert.equal((await inspect()).status,'live')
  ctx.workspaceRegistry.archivedSessionIds.push('cold')
  assert.equal((await inspect()).status,'archived')
  matches=[workspace,workspace]
  await assert.rejects(inspect(),/location_mismatch/)
  header.createdAt++
  await assert.rejects(inspect(),/session_unknown/)
  assert.equal(disposed,6)
})

test('file discovery without retained groups isolates malformed names and bounds observation errors',async()=>{
  const headers=['cold','bad'].map(id=>({header:{id,agentPreset:'standard',createdAt:1}}))
  const ctx={workspaceRegistry:{archivedSessionIds:[]},sessionQuery:{
    listSessions:()=>headers,readSession:id=>({session:headers.find(h=>h.header.id===id).header,events:[]})
  }}
  const ports={reader:h=>h,roots:()=>[],resolve(id){
    if(id==='bad')throw Error('private path')
    return {location:{executionHostId:'h',directoryId:'d'}}
  },files:()=>({list:()=>['g-broken',folder('orphan'),folder('orphan')]})}
  const identity={role:'unknown',state:'unverified',reason:'missing_record',evidence:'file_only'}
  const result=await snapshot(ctx,{ports,lifecycle:{identity:{query:()=>identity}},
    store:{transaction:fn=>fn({scan:()=>[]})}})
  assert.deepEqual(result.issues,['unreadable','unreachable'])
  assert.deepEqual(result.directory[0].target,{sessionId:'cold',icon:'unknown',groups:[{groupId:'orphan',identity}]})
  assert.deepEqual(result.panes,[])
  assert.deepEqual(result.panel,{groups:[{groupId:'orphan',state:'unverified',reason:'missing_record'}]})
  assert.ok(!JSON.stringify(result).includes('private path'))
})
