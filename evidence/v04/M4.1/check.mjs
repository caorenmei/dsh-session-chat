import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

const evidence = 'evidence/v04/M4.1'
const manifest = evidence + '/SHA256SUMS'
const read = path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
const files = dir => readdirSync(dir).map(name => dir + '/' + name)
const paths = [
  'tests/review/G4-independent.mjs', 'tests/review/G4-probes.mjs',
  'evidence/v04/M4.2/before.txt', 'evidence/v04/M4.2/after.txt',
  ...['src/host/messaging', 'tests/host/messaging', evidence].flatMap(files),
  ...['store', 'identity', 'access', 'runtime', 'lifecycle', 'memory'].flatMap(name =>
    files('src/host/' + name).filter(path => path.endsWith('.js'))),
  'packages/contracts/index.js', 'packages/contracts/schema.js',
].filter(path => path !== manifest).sort()
const hashes = paths.map(path =>
  createHash('sha256').update(read(path)).digest('hex') + '  ' + path + '\n').join('')
if (process.argv[2] === '--write') writeFileSync(manifest, hashes)
else assert.equal(read(manifest), hashes)
console.log(paths.length, 'files', process.argv[2] === '--write' ? 'indexed' : 'verified')

