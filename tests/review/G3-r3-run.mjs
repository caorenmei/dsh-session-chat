import assert from 'node:assert/strict'
import {spawnSync,execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,mkdtempSync,mkdirSync,rmSync,copyFileSync} from 'node:fs'
import {resolve,dirname,join} from 'node:path'

process.env.GIT_OPTIONAL_LOCKS='0'
const git=(...args)=>execFileSync('git',args,{windowsHide:true,maxBuffer:16000000})
const lines=(...args)=>git(...args).toString().trimEnd().split('\n').filter(Boolean)
const sha=b=>createHash('sha256').update(b).digest('hex')
const local=p=>p.endsWith('.png')?readFileSync(p):Buffer.from(readFileSync(p,'utf8').replaceAll('\r\n','\n'))
const head=p=>git('show','HEAD:'+p)
const status=()=>lines('status','--short','-uall')
const before=status()
console.log(process.version,process.platform,'SQLite',process.versions.sqlite)
console.log(lines('log','-5','--format=%H %s').join('\n'))
console.log(before.join('\n'))
git('diff','--exit-code','619ff19','--','packages/contracts')
git('diff','--cached','--exit-code')
git('diff','--check','HEAD')
const changed=lines('diff','--name-only','HEAD')
const tracked=lines('diff','--name-only','708c497')
const m3=new Set(), drift=[], hashes=new Map()
const record=p=>{
  const h=sha(local(p))
  hashes.set(p,h)
  return h
}
for(const task of ['M1.1','M1.2','M1.3','M2.1','M2.2','M2.3','M2.4','M3.1','M3.2','M3.3']){
  const p='evidence/v04/'+task+(task==='M1.1'?'/files.txt':'/SHA256SUMS')
  const manifest=head(p)
  const parse=b=>{
    const entries=new Map()
    for(const line of b.toString().trimEnd().split('\n')){
      const [,sum,file]=line.match(/^([a-f0-9]{64})  (.+)$/i)
      assert(!entries.has(file))
      entries.set(file,sum.toLowerCase())
    }
    return entries
  }
  const committed=parse(manifest),tree=parse(local(p))
  assert.deepEqual([...tree.keys()].sort(),[...committed.keys()].sort())
  for(const [file,sum] of committed) assert.equal(sha(head(file)),sum,file)
  for(const [file,sum] of tree){
    const actual=record(file)
    if(actual!==sum){
      drift.push(task)
      console.log('DRIFT',task,file,'listed',sum,'actual',actual)
      assert.equal(file,'src/host/runtime/index.js')
      assert.equal(sum,committed.get(file))
      assert(['M3.2','M3.3'].includes(task))
    }
  }
  if(task.startsWith('M3')) for(const file of [p,...tree.keys()])m3.add(file)
  console.log(task,tree.size,'manifest HEAD verified',sha(manifest),'tree',record(p))
}
const reviews=tracked.filter(p=>!m3.has(p))
assert.deepEqual(reviews,['reviews/v04/G3-review.md','tests/review/G3-probes.mjs','tests/review/G3-results.txt','tests/review/G3-run.mjs'])
for(const p of tracked.filter(p=>m3.has(p)))assert.match(p,/^(evidence\/v04\/M3\.[123]|(src|tests)\/host\/(runtime|lifecycle|memory))\//)
assert.equal(tracked.length-reviews.length,29)
console.log('contracts unchanged since 619ff19, no staged changes, 29 M3 paths since 708c497')
for(const p of changed){
  assert.match(p,/^(evidence\/v04\/M3\.[123]\/(README.md|results.txt|SHA256SUMS)|(src|tests)\/host\/runtime\/index.js)$/)
  console.log('delta',p,sha(head(p)),'=>',record(p))
}
for(const p of [...reviews,...lines('ls-files','--others','--exclude-standard')]){
  assert.match(p,/^(reviews\/v04\/G3(-(r3|rereview))?-?review.md|reviews\/v04\/G3-rereview.md|tests\/review\/G3-(r3-|rereview-)?(probes.mjs|results.txt|run.mjs))$/)
  if(!p.endsWith('r3-results.txt'))console.log('review',p,record(p))
}
const run=(cmd,cwd=process.cwd(),expected=0)=>{
  console.log('\n$ node '+cmd)
  const args=cmd.split(' ').map(x=>x.startsWith('tests/')&&x!=='tests/host/store'?resolve(x):x)
  const r=spawnSync(process.execPath,args,{cwd,windowsHide:true,timeout:90000,encoding:'utf8'})
  process.stdout.write(r.stdout+r.stderr)
  console.log('exit',r.status,'expected',expected)
  if(r.status!==expected||expected&&!r.stderr.includes('AssertionError'))process.exitCode=1
}
for(const cmd of ['spikes/v04/identity/inventory.mjs','spikes/v04/lifecycle/inventory.mjs','spikes/v04/integration/inventory.mjs',
  'scripts/m21-inventory.mjs','evidence/v04/M2.2/check.mjs','evidence/v04/M2.3/check.mjs','evidence/v04/M2.4/check.mjs',
  'tests/host/runtime/inventory.mjs','evidence/v04/M3.2/check.mjs','evidence/v04/M3.3/check.mjs','packages/contracts/generate.js --check'])
  run(cmd,undefined,drift.some(t=>cmd.includes(t))?1:0)
const test='--test --test-reporter=spec '
run(test+'packages/contracts/contracts.test.js')
const root=mkdtempSync(resolve('tests/review/G3-r3-temp-'))
try{
  mkdirSync(join(root,'tests/review'),{recursive:true})
  // Store derives scratch from import.meta.dirname. Isolate its byte-identical files too.
  for(const p of ['src/host/store/index.js','src/host/store/schema.js','tests/host/store/index.js','tests/host/store/crash.mjs']){
    const dest=join(root,p)
    mkdirSync(dirname(dest),{recursive:true})
    copyFileSync(p,dest)
    assert.deepEqual(readFileSync(p),readFileSync(dest))
  }
  console.log('Temporary R3 cwd, byte-checked store copy, all other suites at original paths')
  for(const suite of ['host/store','host/identity','host/access tests/host/tools','host/runtime','host/lifecycle','host/memory',
    'review/G3-probes.mjs','review/G3-rereview-probes.mjs','review/G3-r3-probes.mjs'])run(test+'tests/'+suite,root)
}finally{
  assert.equal(dirname(root),resolve('tests/review'))
  assert(root.startsWith(resolve('tests/review/G3-r3-temp-')))
  rmSync(root,{recursive:true,force:true})
}
assert.deepEqual(status(),before)
for(const [p,h] of hashes)assert.equal(sha(local(p)),h,p)
console.log('Status and reviewed hashes unchanged. Stale dependency inventories:',drift,'unexpected failures:',process.exitCode??0)
