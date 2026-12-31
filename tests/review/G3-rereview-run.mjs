import {execFileSync,spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const git=(...args)=>execFileSync('git',args,{windowsHide:true,maxBuffer:16000000})
const sha=b=>createHash('sha256').update(b).digest('hex')
const local=p=>p.endsWith('.png')?readFileSync(p):Buffer.from(readFileSync(p,'utf8').replaceAll('\r\n','\n'))
console.log(process.version,process.platform,process.versions.sqlite)
console.log(git('log','-4','--format=%H %s','--name-status').toString())
git('diff','--exit-code','619ff19','HEAD','--','packages/contracts')
console.log('contracts unchanged since 619ff19')
const covered=new Set()
for(const task of ['M1.1','M1.2','M1.3','M2.1','M2.2','M2.3','M2.4','M3.1','M3.2','M3.3']){
  const path='evidence/v04/'+task+(task==='M1.1'?'/files.txt':'/SHA256SUMS')
  const manifest=git('show','HEAD:'+path)
  assert.deepEqual(local(path),manifest)
  const seen=new Set()
  for(const row of manifest.toString().trimEnd().split('\n')){
    const [sum,p]=row.split('  ')
    assert(!seen.has(p))
    seen.add(p)
    assert.equal(sha(git('show','HEAD:'+p)),sum.toLowerCase(),p)
    assert.equal(sha(local(p)),sum.toLowerCase(),p)
    if(task.startsWith('M3')) covered.add(p)
  }
  if(task.startsWith('M3')) covered.add(path)
  console.log(task,seen.size,sha(manifest))
}
const diff=git('diff','--name-only','708c497','HEAD').toString().trim().split('\n')
const review=['reviews/v04/G3-review.md','tests/review/G3-probes.mjs','tests/review/G3-results.txt','tests/review/G3-run.mjs']
assert.deepEqual(diff.filter(p=>!covered.has(p)),review)
for(const p of diff.filter(p=>!review.includes(p))) assert.match(p,/^(evidence\/v04\/M3\.[123]|(src|tests)\/host\/(runtime|lifecycle|memory))\//)
console.log('M3 manifest covered',diff.length-review.length,'plus prior review only')
for(const p of [...review,'tests/review/G3-rereview-probes.mjs','tests/review/G3-rereview-run.mjs'])console.log(p,sha(local(p)))
for(const cmd of ['spikes/v04/identity/inventory.mjs','spikes/v04/lifecycle/inventory.mjs','spikes/v04/integration/inventory.mjs',
  'scripts/m21-inventory.mjs','evidence/v04/M2.2/check.mjs','evidence/v04/M2.3/check.mjs','evidence/v04/M2.4/check.mjs',
  'tests/host/runtime/inventory.mjs','evidence/v04/M3.2/check.mjs','evidence/v04/M3.3/check.mjs',
  'packages/contracts/generate.js --check',
  ...['packages/contracts/contracts.test.js','tests/host/store','tests/host/identity','tests/host/access tests/host/tools',
      'tests/host/runtime','tests/host/lifecycle','tests/host/memory','tests/review/G3-probes.mjs','tests/review/G3-rereview-probes.mjs']
    .map(p=>'--test --test-reporter=spec '+p)]){
  console.log('\n$ node '+cmd)
  const result=spawnSync(process.execPath,cmd.split(' '),{windowsHide:true,timeout:90000})
  process.stdout.write(result.stdout)
  process.stdout.write(result.stderr)
  console.log('exit',result.status)
  if(result.status!==0) process.exitCode=1
}
git('diff','--exit-code','HEAD')
console.log('tracked tree clean',git('status','--short').toString())
