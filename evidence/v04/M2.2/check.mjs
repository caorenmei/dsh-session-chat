import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../../..')
const evidence = 'evidence/v04/M2.2'
const normalize = text => text.replaceAll('\r\n', '\n')
const write = process.argv.includes('--write')

if (write) {
  const app = join(process.env.LOCALAPPDATA, 'Programs/DeepSeek Harness')
  const exe = join(app, 'DeepSeek Harness.exe')
  const pkg = join(app, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json')
  function run(command, args) {
    const result = spawnSync(command, args, {
      cwd: root, windowsHide: true, encoding: 'utf8',
      env: command === exe ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env,
    })
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stdout + result.stderr)
    return normalize(result.stdout + result.stderr)
  }
  const args = ['--test', 'tests/host/store']
  const results = 'node --test tests/host/store\n' + run(process.execPath, args) +
    '\nDSH ' + run(exe, ['-e', 'console.log(require(process.argv[1]).version)', pkg]) +
    'ELECTRON_RUN_AS_NODE=1 "DeepSeek Harness.exe" --test tests/host/store\n' + run(exe, args)
  process.stdout.write(results)
  writeFileSync(join(import.meta.dirname, 'results.txt'), results)
}

const files = [
  'src/host/store/README.md', 'src/host/store/index.js', 'src/host/store/schema.js',
  'tests/host/store/index.js', 'tests/host/store/crash.mjs',
  ...['README.md', 'results.txt', 'check.mjs'].map(name => evidence + '/' + name),
]
const manifest = files.sort().map(file => {
  const bytes = readFileSync(join(root, file))
  const lf = Buffer.from(normalize(bytes.toString()))
  assert.ok(bytes.equals(lf) && !lf.includes(13), 'Expected UTF-8 LF bytes in ' + file)
  return createHash('sha256').update(lf).digest('hex') + '  ' + file + '\n'
}).join('')
const path = join(import.meta.dirname, 'SHA256SUMS')
if (write) writeFileSync(path, manifest)
assert.equal(readFileSync(path, 'utf8'), manifest)
console.log('Verified LF and SHA-256 for', files.length, 'files')
