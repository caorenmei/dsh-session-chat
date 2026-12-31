import {execFileSync,spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const git=(...args)=>execFileSync('git',args,{windowsHide:true})
const sha=b=>createHash('sha256').update(b).digest('hex')
const lf=p=>Buffer.from(readFileSync(p,'utf8').replaceAll('\r\n','\n'))
console.log(process.version,process.platform,process.versions.sqlite)
console.log(git('status','--short').toString(),git('log','-3','--format=%H %s','--name-status').toString())
const covered=new Set()
for(const task of ['M2.2','M2.3','M2.4','M3.1','M3.2','M3.3']){
  const path='evidence/v04/'+task+'/SHA256SUMS'
  const manifest=git('show','HEAD:'+path)
  assert.deepEqual(lf(path),manifest)
  const seen=new Set()
  for(const row of manifest.toString().trimEnd().split('\n')){
    const [sum,p]=row.split('  ')
    assert(!seen.has(p))
    seen.add(p)
    assert.equal(sha(git('show','HEAD:'+p)),sum,p)
    assert.equal(sha(lf(p)),sum,p)
    covered.add(p)
  }
  covered.add(path)
  console.log(task,seen.size,sha(manifest))
}
const diff=git('diff','--name-only','708c497','HEAD').toString().trim().split('\n')
for(const p of diff) assert(covered.has(p),p)
console.log('fully covered',diff.length,'review probes SHA256 LF',sha(lf('tests/review/G3-probes.mjs')))
for(const cmd of ['evidence/v04/M2.2/check.mjs','evidence/v04/M2.3/check.mjs','evidence/v04/M2.4/check.mjs',
  'tests/host/runtime/inventory.mjs','evidence/v04/M3.2/check.mjs','evidence/v04/M3.3/check.mjs',
  'packages/contracts/generate.js --check',
  ...['store','identity','access tests/host/tools','runtime','lifecycle','memory'].map(p=>'--test --test-reporter=spec tests/host/'+p),
  '--test --test-reporter=spec tests/review/G3-probes.mjs']){
  console.log('\n$ node '+cmd)
  const result=spawnSync(process.execPath,cmd.split(' '),{windowsHide:true,timeout:90000})
  process.stdout.write(result.stdout)
  process.stdout.write(result.stderr)
  console.log('exit',result.status)
  if(result.status!==0) process.exitCode=1
}
console.log(git('diff','--exit-code','HEAD').toString(),git('status','--short').toString())
