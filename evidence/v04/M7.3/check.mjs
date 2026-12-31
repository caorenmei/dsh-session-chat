import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { hash, inventory, verifyTree } from '../../../tools/release/pack.mjs'

const dir = 'evidence/v04/M7.3'
const read = file => readFileSync(file,'utf8').replaceAll('\r\n','\n')
const digest = file => createHash('sha256').update(read(file)).digest('hex')
const log = read(dir+'/live.txt')
const [current,sim] = ['manifest','simulated'].map(name=>JSON.parse(read(dir+'/'+name+'.json')))
assert.equal(read(dir+'/manifest.json'),read('evidence/v04/M7.1/manifest.json'))
assert.equal(read(dir+'/results.txt'),read('evidence/v04/M7.1/results.txt'))
const docs = ['docs/v0.4/user/guide.md','docs/v0.4/release/release-notes.md']
for (const file of docs) {
  const links = [...read(file).matchAll(/\]\(([^)]+)\)/g)]
  assert.ok(links.some(([,path])=>path.endsWith('/M7.3/README.md')))
  for (const [,path] of links) assert.ok(existsSync(resolve(dirname(file),path)),path)
}
assert.doesNotMatch(read('README.md'),/\]\((?!https?:)/)
if (process.argv.includes('--local')) {
  const tree = resolve('.tmp',log.match(/current .tmp\\(v04-m73-\w+)\\/)[1],'package')
  const load = file => import(pathToFileURL(join(tree,file)))
  const {is} = await load('packages/contracts/index.js')
  const {planning} = await load('src/host/integration/workflows.js')
  const {memoryPath} = await load('src/host/memory/files.js')
  const config = JSON.parse(read(docs[0]).split('```json')[1].split('```')[0])
  assert.equal(config.provision,true)
  assert.ok(is('BudgetPolicy',config.policy))
  const plan = service => planning(config.planner,()=>service,new AbortController().signal).planner('example')
  await plan({plan:async()=> '[]'})
  await assert.rejects(plan(undefined))
  assert.equal(memoryPath('A','Z'),'g-41/members/5a.md')
  assert.equal(memoryPath('A'),'g-41/group.md')
  console.log('Extracted policy, planner bounds, missing service and memory paths verified')
}
assert.equal(current.files.length,41)
assert.equal(sim.simulated,true)
assert.equal(sim.version,'0.4.0-rc.1')
assert.equal(current.version,'0.4.0')
assert.deepEqual(current.files.filter(f=>f.path!=='package.json'),sim.files.filter(f=>f.path!=='package.json'))
for (const {path,sha256} of current.files) assert.equal(digest(path),sha256,path)
for (const m of [current,sim]) {
  inventory(m.files.map(f=>f.path))
  assert.ok(log.includes(m.artifact+' '+m.sha256))
  if (process.argv.includes('--local')) {
    const folder = log.match(/current .tmp\\(v04-m73-\w+)\\/)[1]
    const path = resolve('.tmp',folder)
    assert.equal(hash(join(path,m.artifact)),m.sha256)
    assert.deepEqual(verifyTree(join(path,m.simulated?'SIMULATED':'package'),m.simulated),m.files)
  }
}
for (const [phrase,n] of [['Loopback listener closed',7],['isolated home removed',2],
  ['exit 0 missing file diagnostics false',7],['stopped SQLite',7],['same group, revision and admin',4],
  ['pluginManager.setBundleEnabled',2],['admin handle false group tools 0',1],
  ['41 installed hashes match',14],['admin handle true group tools 8',6],
  ['retained page { status: 405, absent: true',1],['retained page { status: 200, absent: false',1]]) {
  assert.equal(log.split(phrase).length-1,n,phrase)
}
assert.ok(read(dir+'/regress.txt').includes(current.sha256))
assert.match(read(dir+'/regress.txt'),/ℹ pass 9\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0/)
assert.match(read(dir+'/cleanup.txt'),/checked: 16\. Matching test processes remaining: 0\./)
assert.ok(log.endsWith('exit 0\n'))
assert.ok(read(dir+'/results.txt').includes(current.sha256))
const sums = dir+'/SHA256SUMS'
const files = [...docs,...current.files.map(f=>f.path),'scripts/build.mjs','.github/workflows/release.yml',
  'tests/bootstrap/bootstrap.test.mjs','tests/host/dispatch/fixture.js','tests/integration/live.test.js',
  'tests/review/G5-r2-grant.mjs','spikes/v04/integration/local.cjs',
  ...[dir,'tools/release','tests/release','evidence/v04/M7.1'].flatMap(d=>readdirSync(d).map(f=>d+'/'+f))]
  .filter(f=>f!==sums).sort()
const index = files.map(f=>digest(f)+'  '+f+'\n').join('')
if (process.argv.includes('--write')) writeFileSync(sums,index)
else assert.equal(read(sums),index)
console.log(files.length,'LF-normalized files, 41 artifact inputs, seven stopped Web launches verified')
