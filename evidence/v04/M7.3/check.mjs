import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, inventory, verifyTree } from '../../../tools/release/pack.mjs'

const dir = 'evidence/v04/M7.3'
const read = file => readFileSync(file,'utf8').replaceAll('\r\n','\n')
const digest = file => createHash('sha256').update(read(file)).digest('hex')
const log = read(dir+'/live.txt')
const [current,sim] = ['manifest','simulated'].map(name=>JSON.parse(read(dir+'/'+name+'.json')))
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
  ['pluginManager.setBundleEnabled',2],['admin handle false group tools 0',1]]) {
  assert.equal(log.split(phrase).length-1,n,phrase)
}
assert.ok(read(dir+'/regress.txt').includes(current.sha256))
assert.ok(read(dir+'/results.txt').includes(current.sha256))
const sums = dir+'/SHA256SUMS'
const files = [...current.files.map(f=>f.path),'scripts/build.mjs','.github/workflows/release.yml',
  'tests/bootstrap/bootstrap.test.mjs','tests/host/dispatch/fixture.js','tests/integration/live.test.js',
  'tests/review/G5-r2-grant.mjs','spikes/v04/integration/local.cjs',
  ...[dir,'tools/release','tests/release','evidence/v04/M7.1'].flatMap(d=>readdirSync(d).map(f=>d+'/'+f))]
  .filter(f=>f!==sums).sort()
const index = files.map(f=>digest(f)+'  '+f+'\n').join('')
if (process.argv.includes('--write')) writeFileSync(sums,index)
else assert.equal(read(sums),index)
console.log(files.length,'LF-normalized files, 41 artifact inputs, seven stopped Web launches verified')
