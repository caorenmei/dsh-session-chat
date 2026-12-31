import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

const evidence = 'evidence/v04/M3.1'
const manifest = evidence + '/SHA256SUMS'
const read = path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
const paths = ['src/host/runtime', 'tests/host/runtime', evidence].flatMap(dir =>
  readdirSync(dir).map(file => dir + '/' + file)).filter(path => path !== manifest)
const sums = paths.sort().map(path =>
  createHash('sha256').update(read(path)).digest('hex') + '  ' + path + '\n').join('')
if (process.argv[2] === '--write') writeFileSync(manifest, sums)
else assert.equal(read(manifest), sums)
console.log(paths.length, 'files', process.argv[2] === '--write' ? 'indexed' : 'verified')
