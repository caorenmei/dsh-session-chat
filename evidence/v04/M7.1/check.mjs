import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { inventory } from '../../../tools/release/pack.mjs'

const evidence = 'evidence/v04/M7.1'
const sums = evidence+'/SHA256SUMS'
const lf = path => readFileSync(path,'utf8').replaceAll('\r\n','\n')
const artifact = JSON.parse(lf(evidence+'/manifest.json'))
const digest = path => createHash('sha256').update(lf(path)).digest('hex')
assert.equal(artifact.files.length,41)
inventory(artifact.files.map(f=>f.path))
assert.equal(lf(evidence+'/artifact.sha256'),
  artifact.sha256+'  '+artifact.artifact+'\n'+digest(evidence+'/manifest.json')+'  manifest.json\n')
const results = lf(evidence+'/results.txt')
assert.deepEqual([...results.matchAll(/^ℹ pass (\d+)$/gm)].map(m=>m[1]),['7','7','4'])
assert.equal(results.match(/^ℹ skipped 0$/gm)?.length,3)
assert.equal(results.match(/^exit 0$/gm)?.length,8)
assert.equal(results.split(artifact.sha256).length-1,3)
assert.match(lf(evidence+'/yaml.txt'),/Workflow YAML parsed.*\nexit 0\n$/)
for (const {path,sha256} of artifact.files) assert.equal(digest(path),sha256,path)
const files = ['.github/workflows/release.yml','scripts/build.mjs','tests/bootstrap/bootstrap.test.mjs',
  'spikes/v04/integration/local.cjs',...artifact.files.map(entry => entry.path),
  ...[evidence,'tools/release','tests/release'].flatMap(dir => readdirSync(dir).map(name => dir+'/'+name))]
const text = files.sort().filter(path => path !== sums).map(path => digest(path)+'  '+path+'\n').join('')
if (process.argv.includes('--write')) writeFileSync(sums,text)
else assert.equal(lf(sums),text)
console.log(files.filter(path => path !== sums).length,'LF-normalized files,',artifact.files.length,'artifact sources verified')
