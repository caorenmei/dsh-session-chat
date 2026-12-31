import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const evidence = 'evidence/v04/M7.1'
const sums = evidence+'/SHA256SUMS'
const lf = path => readFileSync(path,'utf8').replaceAll('\r\n','\n')
const artifact = JSON.parse(lf(evidence+'/manifest.json'))
const digest = path => createHash('sha256').update(lf(path)).digest('hex')
for (const {path,sha256} of artifact.files) assert.equal(digest(path),sha256,path)
const files = ['.github/workflows/release.yml','scripts/build.mjs','tests/bootstrap/bootstrap.test.mjs',
  'spikes/v04/integration/local.cjs',...artifact.files.map(entry => entry.path),
  ...[evidence,'tools/release','tests/release'].flatMap(dir => readdirSync(dir).map(name => dir+'/'+name))]
const text = files.sort().filter(path => path !== sums).map(path => digest(path)+'  '+path+'\n').join('')
if (process.argv.includes('--write')) writeFileSync(sums,text)
else assert.equal(lf(sums),text)
console.log(files.filter(path => path !== sums).length,'LF-normalized files,',artifact.files.length,'artifact sources verified')
