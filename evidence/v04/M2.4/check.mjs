import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'

const manifest = 'evidence/v04/M2.4/SHA256SUMS'
const paths = ['packages/contracts/index.js', 'packages/contracts/schema.js', 'tests/host/identity/fixture.js']
for (const dir of ['src/host/identity', 'src/host/store', 'src/host/access', 'src/host/tools',
  'tests/host/access', 'tests/host/tools', 'evidence/v04/M2.4']) {
  for (const name of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (name.isDirectory()) continue
    assert(name.isFile())
    const path = (name.parentPath + '/' + name.name).replaceAll('\\', '/')
    if (path !== manifest) paths.push(path)
  }
}
const lines = paths.sort().map(path => {
  const bytes = Buffer.from(readFileSync(path, 'utf8').replaceAll('\r\n', '\n'))
  const hash = args => execFileSync('git', ['hash-object', ...args], { input: bytes, encoding: 'utf8' }).trim()
  assert.equal(hash(['--no-filters', '--stdin']), hash(['--path=' + path, path]), path)
  return createHash('sha256').update(bytes).digest('hex') + '  ' + path + '\n'
}).join('')
if (process.argv.includes('--write')) writeFileSync(manifest, lines)
assert.equal(readFileSync(manifest, 'utf8').replaceAll('\r\n', '\n'), lines)
console.log('Verified LF SHA-256 and Git clean bytes for', paths.length, 'files')
