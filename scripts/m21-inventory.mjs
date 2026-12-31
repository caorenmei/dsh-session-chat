import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import pkg from '../package.json' with { type: 'json' }

const root = new URL('../', import.meta.url)
const folder = 'evidence/v04/M2.1/'
const manifest = new URL(folder + 'SHA256SUMS', root)
const files = [
  'package.json', 'pnpm-workspace.yaml', ...pkg.files,
  'scripts/build.mjs', 'scripts/isolated.cjs', 'scripts/stage.mjs', 'scripts/m21-inventory.mjs',
  'tests/bootstrap/bootstrap.test.mjs',
  folder + 'README.md', folder + 'check.txt', folder + 'stage.txt',
]
const sums = files.sort().map(file => {
  const bytes = readFileSync(new URL(file, root))
  if (bytes.includes(13)) throw Error('Expected LF text in ' + file)
  return createHash('sha256').update(bytes).digest('hex') + '  ' + file + '\n'
}).join('')
if (process.argv.includes('--write')) writeFileSync(manifest, sums)
if (readFileSync(manifest, 'utf8') !== sums) throw Error('M2.1 inventory mismatch')
console.log(files.length, 'M2.1 SHA-256 entries verified')
