// From repository root: node tests/review/G1-rereview-check.mjs
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import * as fs from 'node:fs'
import {join, dirname, resolve} from 'node:path'
const git=(...args)=>execFileSync('git',args)
const sha=b=>createHash('sha256').update(b).digest('hex')
const read=fs.readFileSync
const root=process.cwd()
assert.equal(resolve('tests/review'),import.meta.dirname)
const tmp=fs.mkdtempSync(join(import.meta.dirname,'G1-rereview-copy-'))
const run=(cwd,...args)=>{
  console.log('>',cwd===root?'repo':cwd===tmp?'copy':'LF','node',...args)
  const out=execFileSync(process.execPath,args,{cwd,encoding:'utf8'})
  console.log(out.trim()+'\nexit 0')
  return out.trim()
}
const tree=p=>fs.readdirSync(p,{withFileTypes:true}).flatMap(d=>{
  const f=p+'/'+d.name
  if(d.isDirectory())return tree(f)
  assert(d.isFile())
  return [f]
})
try {
  console.log(process.version,process.platform)
  console.log(git('log','--oneline','--name-status','3a784f9..HEAD').toString())
  console.log(git('status','--short','-uall').toString())
  assert.equal(git('diff','619ff19','--','packages/contracts').length,0)
  assert.equal(git('diff','3a784f9','--','spikes/v04/lifecycle','spikes/v04/integration','evidence/v04/M1.3','evidence/v04/M1.2',':!evidence/v04/M1.2/SHA256SUMS').length,0)
  console.log('Frozen contracts unchanged. M1.2/M1.3 tracked delta limited to M1.2 manifest.')
  const tracked=new Set(git('ls-tree','-r','--name-only','HEAD').toString().trim().split('\n'))
  for(const [i,name] of ['identity','lifecycle','integration'].entries()){
    const base='evidence/v04/M1.'+(i+1)
    const manifest=base+(i?'/SHA256SUMS':'/files.txt')
    const paths=[...tree(base),...tree('spikes/v04/'+name)]
    if(i<2)paths.push('packages/contracts/index.js','packages/contracts/schema.js')
    const rows=read(manifest,'utf8').trim().split(/\r?\n/).map(s=>s.split('  '))
    assert.deepEqual(rows.map(r=>r[1]),paths.filter(p=>p!==manifest).sort())
    let same=0
    for(const [hex,p] of [...rows,[null,manifest]]){
      const raw=read(p)
      const b=p.endsWith('.png')?raw:Buffer.from(raw.toString().replaceAll('\r\n','\n'))
      if(!p.endsWith('.png'))assert(Buffer.from(raw.toString()).equals(raw))
      if(hex)assert.equal(sha(b),hex.toLowerCase(),p)
      if(i===0){
        const oid=createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')
        assert.equal(git('-c','core.safecrlf=false','hash-object','--path='+p,p).toString().trim(),oid,p)
      }
      const match=tracked.has(p)&&git('cat-file','blob','HEAD:'+p).equals(b)
      if(!match)assert(i===0 && p!=='evidence/v04/M1.1/results.txt' && !p.startsWith('packages/'))
      if(match&&hex)same++
      if(!match||!raw.equals(b)||!hex)console.log(p,sha(b),match?'HEAD':'candidate',raw.equals(b)?'raw':'CRLF->LF')
      if(p.endsWith('.ndjson')||p.endsWith('.png'))assert(raw.equals(b))
      if(i<2){
        const f=join(tmp,p)
        fs.mkdirSync(dirname(f),{recursive:true})
        fs.writeFileSync(f,i?b:raw)
      }
    }
    console.log(base,'coverage & SHA256 PASS',rows.length,'HEAD matches excluding manifest',same)
    if(i===0)console.log('Git hash-object clean bytes match LF for all M1.1 paths including files.txt')
    run(root,'spikes/v04/'+name+'/inventory.mjs')
  }
  const inv='spikes/v04/identity/inventory.mjs', verify='spikes/v04/identity/runtime/verify.mjs'
  run(root,verify)
  const lf=run(tmp,inv,'--lf-copy')
  assert.equal(dirname(lf),join(tmp,'.tmp'))
  for(const p of tree(lf))assert(!read(p).includes(13))
  run(lf,inv)
  run(lf,verify)
  run(lf,'--test','--test-reporter=spec','spikes/v04/identity/identity.test.mjs')
  const life='spikes/v04/lifecycle/inventory.mjs'
  run(tmp,life)
  const sums='evidence/v04/M1.2/SHA256SUMS'
  const original=read(join(tmp,sums))
  run(tmp,life,'--write')
  assert(original.equals(read(join(tmp,sums))))
  console.log('Disposable LF regeneration identical to HEAD')
  run(root,'spikes/v04/integration/verify.mjs')
} finally {
  assert.equal(dirname(tmp),import.meta.dirname)
  fs.rmSync(tmp,{recursive:true,force:true})
}
function events(n,phase){
  const rows=read('evidence/v04/M1.'+n+'/'+phase+'.ndjson','utf8').trim().split('\n').map(JSON.parse)
  assert(rows.at(-1).announced&&!rows.at(-1).failed)
  return rows.filter(r=>r.line?.startsWith('M1'+n+' ')).map(r=>({ms:r.ms,...JSON.parse(r.line.slice(4))}))
}
const log=events(1,'runtime')
const seed=log.find(e=>e.step==='seed')
const host=log.find(e=>e.step==='host')
const created=log.filter(e=>e.step==='created')
const count=new Map()
for(const t of log.filter(e=>e.step==='events')){
  const {id,label,sessionId:s}=t
  const select=k=>log.filter(e=>e.step===k&&(e.callId??e.id)===id)
  const owners=select('owner'), scopes=select('scope')
  const x=select('execute')[0]
  count.set(s,(count.get(s)??0)+1)
  assert.equal(t.call.turn,count.get(s))
  assert.equal(t.end.turn,t.call.turn)
  assert.equal(t.message.source.callId,id)
  assert(select('delta')[0].ms<=x.ms&&x.ms<=t.ms)
  assert.deepEqual(owners.map(o=>o.sessionId),x.result.ok?[s,seed.admin]:label.startsWith('forge')?[]:[s])
  for(const o of owners){
    assert.equal(o.headerId,o.sessionId)
    assert.equal(o.original,created[0].cwd)
    assert.equal(o.status,'live')
    assert.equal(o.base,host.base)
    assert.equal(o.workspace,created[0].workspace)
  }
  for(const [j,v] of scopes.entries()){
    assert.equal(v.sessionId,owners[j].sessionId)
    assert.equal(v.location.executionHostId,'local-'+sha(host.base))
    assert.equal(v.location.directoryId,sha(JSON.stringify([v.path,v.dev,v.ino])))
    if(x.result.ok)assert.deepEqual(v.location,seed.location)
  }
  if(x.result.ok)assert.equal(scopes.length,2)
  if(label==='forge-sessionId')assert.equal(x.args.sessionId,seed.admin)
  if(label==='forge-role')assert.equal(x.args.role,'admin')
  if(label==='forge-cwd')assert.equal(x.args.cwd,created[0].cwd)
  console.log(t.ms,label,s.slice(8,16),t.call.turn,JSON.stringify(x.result),scopes.map(v=>v.ino).join(',')||'-',select('denied')[0]?.error??'-')
}
const restart=events(2,'restart')
const {race,first,peer}=restart.find(e=>e.step==='sessions').ids
for(const step of ['resume-refused','delete-refused']){
  const e=restart.find(r=>r.step===step)
  assert.equal(e.name,'SessionAlreadyOwnedError')
  assert(e.message.includes(race))
  console.log(e.ms,step,e.name,race)
}
for(const [id,states] of [[race,['refuse_external','refuse_external']],[first,['active','unknown','unknown','pending_rebind']]]){
  assert.deepEqual(restart.filter(e=>e.step==='decision'&&e.id===id).map(e=>e.state),states)
  console.log(id,states.join(' -> '))
}
assert.deepEqual(events(2,'verify').find(e=>e.step==='controller.list').listed.sort(),[peer,race].sort())
console.log('Survivors peer and race only')
for(const e of events(3,'restart')){
  if(e.events)console.log(e.ms,e.step,e.events.filter(r=>r.type==='turn/end'||r.data?.source?.rpcId).map(r=>r.i+' '+(r.data.reason?.kind??r.data.source.rpcId)).join(', '))
  if(e.requestId)console.log(e.ms,e.requestId,e.response?.accepted)
}
console.log('R2 checks PASS')
