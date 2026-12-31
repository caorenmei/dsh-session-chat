import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const root = resolve(import.meta.dirname, '../../..')
const evidence = 'evidence/v04/M1.2'
const manifest = join(root, evidence, 'SHA256SUMS')
const files = ['spikes/v04/lifecycle', evidence].flatMap(dir =>
  readdirSync(join(root, dir)).filter(name => name !== 'SHA256SUMS').map(name => dir + '/' + name))
files.push('packages/contracts/index.js', 'packages/contracts/schema.js')
const sums = files.sort().map(path => {
  const digest = createHash('sha256').update(readFileSync(join(root, path))).digest('hex')
  return digest + '  ' + path + '\n'
}).join('')
if (process.argv[2] === '--write') writeFileSync(manifest, sums)
else assert.equal(readFileSync(manifest, 'utf8'), sums)
console.log(files.length, 'files', process.argv[2] === '--write' ? 'indexed' : 'verified')
