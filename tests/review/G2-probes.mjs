import {spawnSync,execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync, mkdtempSync,statSync,writeSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {openStore} from '../../src/host/store/index.js'
import {setup, group, exact} from '../host/identity/fixture.js'
import {sessionPorts,selfCheck} from '../../src/host/tools/index.js'
import {createAccess} from '../../src/host/access/index.js'
const [node,script,mode,dir]=process.argv
const block='x'.repeat(16384)
const key={sender:{kind:'owner'},requestId:'r'}
function die(){
  writeSync(1,'kill '+mode)
  process.kill(process.pid,'SIGKILL')
  setInterval(()=>{},1000)
}
if(mode){
  const db=openStore(dir)
  await db.transaction(tx=>{
    tx.insertReceipt({key,committed:{kind:'message',messageId:'m'},contentDigest:'d'},{operation:'send'})
    tx.appendAudit('new')
    for(let i=0;i<640;i++) tx.put('rows',String(i),'new'+block)
    if(mode==='before')die()
  })
  die()
}
const git=(...args)=>execFileSync('git',args)
console.log(process.version,process.platform,git('rev-parse','HEAD').toString().trim())
const changed=git('diff','--name-only','6ceb9b3','HEAD').toString().trim().split('\n')
const covered=new Set()
for(let i=1;i<=4;i++){
  const path='evidence/v04/M2.'+i+'/SHA256SUMS'
  const blob=file=>git('show','HEAD:'+file)
  assert.deepEqual(readFileSync(path),blob(path))
  covered.add(path)
  const paths=new Set()
  for(const line of blob(path).toString().trim().split('\n')){
    const [sum,file]=line.split('  ')
    assert(!paths.has(file))
    paths.add(file)
    covered.add(file)
    const bytes=blob(file)
    assert(!bytes.includes(13))
    assert.equal(createHash('sha256').update(bytes).digest('hex'),sum)
    assert.equal(readFileSync(file,'utf8').replaceAll('\r\n','\n'),bytes.toString())
  }
  console.log(path,paths.size,'unique committed LF hashes OK')
}
assert(changed.every(file=>covered.has(file)))
console.log('diff covered',changed.length,'contracts drift',git('diff','--name-only','619ff19','HEAD','--','packages/contracts').length)
for(const phase of ['before','after']){
  const path=mkdtempSync(resolve('.tmp/G2-'))
  const db=openStore(path)
  await db.transaction(tx=>{
    for(let i=0;i<640;i++) tx.insert('rows',String(i),'old'+block)
    tx.appendAudit('old')
  })
  await db.close()
  const child=spawnSync(node,[script,phase,path],{encoding:'utf8',timeout:30000,windowsHide:true})
  assert.ifError(child.error)
  console.log(child.stdout,child.status,child.signal,child.stderr,'journal',statSync(resolve(path,'store/host.sqlite-journal')).size)
  assert.equal(child.stdout,'kill '+phase)
  assert(child.signal==='SIGKILL'||(process.platform==='win32'&&child.status===1))
  const next=openStore(path)
  await next.transaction(tx=>{
    const rows=tx.scan('rows')
    const fresh=rows.filter(x=>x.value==='new'+block).length
    const old=rows.filter(x=>x.value==='old'+block).length
    const receipt=!!tx.receipt(key)
    console.log(phase,{old,fresh,receipt,audit:tx.audit()})
    assert.deepEqual([old,fresh,receipt,tx.audit().length],phase==='before'?[640,0,false,1]:[0,640,true,2])
  })
  await next.close()
}
const cleanup=[]
try {
  const f=await setup({after:fn=>cleanup.push(fn)})
  let db=openStore(f.config.dataDir)
  cleanup.push(()=>db.close())
  await db.transaction(tx=>tx.insert('accepted',group,f.record()))
  // Serialized single-client fixture. No production fence or distributed recovery.
  const read=id=>db.transaction(tx=>tx.get('accepted',id)??null)
  f.ports.store={
    read,
    associated:async(id,loc)=>(await read(group)).entries.some(b=>b.sessionId===id||
      (b.location.executionHostId===loc.executionHostId&&b.location.directoryId===loc.directoryId))?[group]:[],
    exclusive:(id,work)=>work({read:()=>read(id),accept:(expected,next)=>db.transaction(tx=>{
      if(tx.get('accepted',id).revision!==expected)return false
      tx.put('accepted',id,next)
      return true
    })})
  }
  const ports=sessionPorts(f.ports)
  const check=selfCheck(ports)
  const exec=f.exec('m')
  const lookup={groupId:group,operation:'write_member_memory',targetSessionId:'m'}
  const service=createAccess({...ports,transaction:work=>work({...ports,run:cb=>db.transaction(cb),
    facts:(r,tx)=>{
      const g=tx.get('accepted',r.groupId)
      const {sessionId,bindingId,location}=g.entries.find(b=>b.sessionId===r.caller.sessionId)
      return {groupId:group,state:g.state,adminSessionId:g.adminSessionId,current:{sessionId,bindingId},location}
    }})})
  const apply=()=>service.write(exec,lookup,tx=>{tx.appendAudit('intent')})
  async function observe(label,role,allowed){
    const result=await check({groupId:group},exec)
    const decision=await apply()
    console.log(label,JSON.stringify(result),decision)
    assert.equal(result.value[0].identity.role,role)
    assert.equal(decision.allowed,allowed)
  }
  await observe('initial','member',true)
  const prior=(await read(group)).entries[1]
  const bytes=f.other.read(exact)
  f.other.offline=true
  await observe('offline','unknown',false)
  f.other.offline=false
  await f.api.change(group,2,{action:'remove',...prior})
  await observe('retired remote slot','unknown',false)
  const added=await f.api.change(group,3,{action:'add',sessionId:'m'})
  assert.notEqual(added.bindingId,prior.bindingId)
  await db.close()
  db=openStore(f.config.dataDir)
  await observe('reopen and rejoin','member',true)
  const current=f.other.read(exact)
  f.other.data.set(exact,bytes)
  await observe('old generation','unknown',false)
  f.other.data.set(exact,current)
  f.facts.a.status='archived'
  await db.transaction(tx=>{const g=tx.get('accepted',group);g.state='paused';tx.put('accepted',group,g)})
  await observe('paused','member',false)
  f.facts.a.status='absent'
  await db.transaction(tx=>{const g=tx.get('accepted',group);g.state='pending_rebind';tx.put('accepted',group,g)})
  await observe('pending','member',false)
  await f.api.change(group,4,{action:'terminate'})
  await db.close()
  db=openStore(f.config.dataDir)
  await observe('terminal reopen','none',false)
  const audit=await db.transaction(tx=>tx.audit())
  console.log('committed intents',audit)
  assert.equal(audit.length,2)
}finally{
  for(const fn of cleanup.reverse())await fn()
}
console.log('Independent checks complete')
