import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import pkg from '../package.json' with { type: 'json' }

const root = resolve(import.meta.dirname, '..')
const { LOCALAPPDATA, SystemRoot, ComSpec, PATHEXT } = process.env
const app = join(LOCALAPPDATA, 'Programs/DeepSeek Harness')
const packages = join(app, 'resources/app.asar/dsh/node_modules/@deepseek-ai')
mkdirSync(join(root, '.tmp'), { recursive: true })
const home = mkdtempSync(join(root, '.tmp/v04-m21-'))
const profile = join(home, 'profiles/web')
const dest = join(profile, 'node_modules', pkg.name)
for (const file of ['package.json', ...pkg.files]) {
  mkdirSync(dirname(join(dest, file)), { recursive: true })
  copyFileSync(join(root, file), join(dest, file))
}
writeFileSync(join(profile, 'package.json'), JSON.stringify({
  name: 'dsh-profile-web', private: true,
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', pkg.name] } },
  dependencies: { [pkg.name]: pkg.version },
}))
for (const file of ['cordis.yml', 'cordis.patch.yml']) writeFileSync(join(profile, file), '[]\n')

console.log(process.version, basename(home), pkg.name, pkg.version)
const child = spawn(join(app, 'DeepSeek Harness.exe'), [
  '--expose-internals', '--require', join(import.meta.dirname, 'isolated.cjs'),
  join(packages, 'dsh-desktop-host/lib/cli.js'), '--profile', 'web',
  '--host', '127.0.0.1', '--port', '0', '--no-open',
], {
  cwd: home, windowsHide: true,
  env: {
    SystemRoot, ComSpec, PATHEXT, PATH: join(SystemRoot, 'System32'),
    HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home,
    ELECTRON_RUN_AS_NODE: '1', DSH_HOME: home, DSH_INSTALL_DIR: join(packages, 'dsh'),
  },
})
const closed = once(child, 'close')
let timer, port
let ready = 0, disposed = 0, versionChecked = false
try {
  const url = await new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(Error('Startup timeout')), 45000)
    closed.then(() => reject(Error('Early exit')), reject)
    for (const input of [child.stdout, child.stderr]) {
      createInterface({ input }).on('line', line => {
        const match = line.match(/dsh web: http:\/\/127\.0\.0\.1:(\d+)\/\?token=\S+/)
        if (match) {
          port = Number(match[1])
          console.log('Web 127.0.0.1', port, 'token=[redacted]')
          resolve(match[0].slice('dsh web: '.length))
        } else if (line === pkg.name + ' host bootstrap ready') {
          ready++
          console.log(line)
        } else if (line === pkg.name + ' host disposed') {
          disposed++
          console.log(line)
        } else if (/^DSH 0\.4\.0-rc\.2 Electron Node v[\d.]+$/.test(line)) {
          versionChecked = true
          console.log(line)
        }
      })
    }
  })
  clearTimeout(timer)
  assert.ok(versionChecked, 'Missing runtime version marker')
  assert.equal(ready, 1, 'Expected one Host startup before Web announcement')
  assert.equal(disposed, 0)
  const response = await fetch('http://127.0.0.1:' + port + '/', {
    redirect: 'manual', signal: AbortSignal.timeout(5000),
  })
  await response.body?.cancel()
  console.log('Anonymous GET /', response.status)
  assert.equal(response.status, 401)
  const login = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) })
  await login.body?.cancel()
  const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  const page = await fetch(new URL('/', url), {
    headers: { cookie }, redirect: 'manual', signal: AbortSignal.timeout(5000),
  })
  const html = await page.text()
  assert.equal(page.status, 200)
  const prefix = 'plugins/??' + pkg.name + '/client.js&rev='
  const advertised = html.split('"').find(value => value.startsWith(prefix))
  assert.ok(advertised, 'Web module missing from HTML')
  const client = await fetch(new URL(advertised, url), {
    headers: { cookie }, redirect: 'manual', signal: AbortSignal.timeout(5000),
  })
  console.log('Web entry GET', client.status)
  assert.equal(client.status, 200)
  const source = readFileSync(join(dest, pkg.exports['./client']), 'utf8')
  assert.ok((await client.text()).includes(source.trim()), 'Missing Web bootstrap source')
  console.log('Staged client source matched')
} finally {
  clearTimeout(timer)
  child.stdin.end()
  const fallback = setTimeout(() => child.kill(), 10000)
  const [code, signal] = await closed
  clearTimeout(fallback)
  console.log('Exit', child.pid, code, signal)
  if (port) {
    const socket = createConnection({ host: '127.0.0.1', port })
    try {
      await assert.rejects(once(socket, 'connect'), { code: 'ECONNREFUSED' })
      console.log('After exit ECONNREFUSED')
    } finally {
      socket.destroy()
    }
  }
  assert.equal(code, 0)
}
assert.equal(disposed, 1)
