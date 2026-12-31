import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { inventory } from '../../../tools/release/pack.mjs'

const dir = 'evidence/v04/M7.1'
export const read = path => readFileSync(path,'utf8').replaceAll('\r\n','\n')
const digest = path => createHash('sha256').update(read(path)).digest('hex')
const log = name => read(dir+'/'+name)
const sha = 'dfbf7852655ed9387ad928086a99a754cbb3a24a83edefef77504614ecd1e7da'
const manifestHash = 'f84e65ed77ee47a1d8437f42e9339a9a037e913da3d6b794a35e561825136416'
export const manifest = JSON.parse(log('manifest.json'))
assert.equal(digest(dir+'/manifest.json'),manifestHash)
assert.equal(manifest.sha256,sha)
assert.equal(manifest.files.length,42)
const paths = manifest.files.map(f=>f.path)
inventory(paths)
for (const {path,sha256} of manifest.files) assert.equal(digest(path),sha256,path)
assert.equal(log('artifact.sha256'),sha+'  '+manifest.artifact+'\n'+manifestHash+'  manifest.json\n')

export function passed(output,n) {
  assert.equal(output.match(/^✔ /gm)?.length,n)
  assert.ok(output.includes('ℹ tests '+n+'\nℹ suites 0\nℹ pass '+n+
    '\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\n'))
  assert.deepEqual(output.match(/^exit .*$/gm),['exit 0'])
  assert.ok(output.endsWith('exit 0\n'))
}

const runs = log('results.txt').split(/^>>> node /m)
assert.equal(runs.shift(),'')
assert.deepEqual(runs.map(r=>r.split('\n')[0]),['--run build','--run check','--run test',
  '--test tests/release/pack.test.mjs tests/release/load.test.mjs'])
assert.equal(runs[0],'--run build\nHost and Web entries validated (source build)\nexit 0\n')
passed(runs[1],7)
passed(runs[2],7)
passed(runs[3],4)
for (const phrase of [manifest.artifact+' '+sha+' DSH_HOME ',manifest.artifact+' '+sha+' 42 files',
  'Manager registered @dsh-groups/plugin verified 42 files','Chrome opened Groups panel, owner POST 200 ready no_groups',
  'missing file diagnostics false','Loopback listener closed']) assert.ok(runs[3].includes(phrase),phrase)
assert.equal(log('yaml.txt'),'>>> ELECTRON_RUN_AS_NODE=1 "DeepSeek Harness.exe" tests/release/workflow.cjs\n'+
  'Workflow YAML parsed. Triggers, read permission and four commands verified locally.\nexit 0\n')
export const ci = JSON.parse(log('github-actions.txt'))
assert.deepEqual(ci,{workflowName:'Release artifact',databaseId:52982208663,status:'completed',
  conclusion:'success',headSha:'9d6c65ea01b1734e4ddfcae1e8ea063170dfd5dc',
  url:'https://github.com/caorenmei/dsh-ai-group/actions/runs/52982208663'})
for (const value of [sha,ci.url,'9d6c65e','https://github.com/caorenmei/dsh-ai-group/releases/tag/v0.4.0'])
  assert.ok(log('README.md').includes(value))

function walk(folder) {
  return readdirSync(folder,{withFileTypes:true}).flatMap(entry=>{
    const path = folder+'/'+entry.name
    return entry.isDirectory() ? walk(path) : [path]
  })
}
export function verifyIndex(folder,extra,write) {
  const sums = folder+'/SHA256SUMS'
  const files = [...paths,'scripts/build.mjs','.github/workflows/release.yml','.gitattributes',
    'tests/bootstrap/bootstrap.test.mjs','spikes/v04/integration/local.cjs',
    ...[dir,'tools/release','tests/release'].flatMap(walk),...extra].filter(path=>path!==sums).sort()
  const index = files.map(path=>digest(path)+'  '+path+'\n').join('')
  if (write) writeFileSync(sums,index)
  assert.equal(read(sums),index)
  console.log(folder,files.length,'LF-normalized files and 42 artifact inputs verified')
}
verifyIndex(dir,[],import.meta.main && process.argv.includes('--write'))
export { walk }
