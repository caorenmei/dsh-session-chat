import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../../..')
const manifest = 'evidence/v04/M1.1/files.txt'
function list(dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const path = dir + '/' + entry.name
    return entry.isDirectory() ? list(path) : [path]
  })
}
const paths = [...list('spikes/v04/identity'), ...list('evidence/v04/M1.1'),
  'packages/contracts/index.js', 'packages/contracts/schema.js'].filter(p => p !== manifest).sort()
function canonical(path) {
  const bytes = readFileSync(join(root, path))
  const text = bytes.toString('utf8')
  assert.ok(!text.includes('\0') && Buffer.from(text).equals(bytes), 'expected UTF-8 text: ' + path)
  return Buffer.from(text.replaceAll('\r\n', '\n'))
}
const contents = paths.map(path =>
  createHash('sha256').update(canonical(path)).digest('hex').toUpperCase() + '  ' + path + '\n').join('')
if (process.argv.includes('--write')) writeFileSync(join(root, manifest), contents)
assert.equal(canonical(manifest).toString(), contents)
if (process.argv.includes('--lf-copy')) {
  mkdirSync(join(root, '.tmp'), { recursive: true })
  const dest = mkdtempSync(join(root, '.tmp/v04-m11r-lf-'))
  for (const path of [...paths, manifest]) {
    mkdirSync(dirname(join(dest, path)), { recursive: true })
    writeFileSync(join(dest, path), canonical(path))
  }
  console.log(dest)
} else console.log('PASS', paths.length, 'SHA-256 (LF)')
