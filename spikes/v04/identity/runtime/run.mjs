import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const src = import.meta.dirname
const root = resolve(src, '../../../..')
const evidence = join(root, 'evidence/v04/M1.1')
const app = join(process.env.LOCALAPPDATA, 'Programs/DeepSeek Harness')
const exe = join(app, 'DeepSeek Harness.exe')
const packages = join(app, 'resources/app.asar/dsh/node_modules/@deepseek-ai')
mkdirSync(join(root, '.tmp'), { recursive: true })
const home = mkdtempSync(join(root, '.tmp/v04-m11r-'))
const profile = join(home, 'profiles/web')
const name = 'dsh-m11r-probe'
const dest = join(profile, 'node_modules', name)
mkdirSync(dest, { recursive: true })
mkdirSync(evidence, { recursive: true })
for (const f of ['package.json', 'index.js', 'scope.js', 'cordis.patch.yml']) {
  copyFileSync(join(src, f), join(dest, f))
}
writeFileSync(join(profile, 'package.json'), JSON.stringify({
  name: 'dsh-profile-web', private: true,
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', name] } },
  dependencies: { [name]: '0.0.1' }
}))
writeFileSync(join(profile, 'cordis.yml'), '[]\n')
writeFileSync(join(profile, 'cordis.patch.yml'), '[]\n')
mkdirSync(join(home, 'work'))
const { SystemRoot, ComSpec, PATHEXT } = process.env
const env = {
  SystemRoot, ComSpec, PATHEXT, PATH: join(SystemRoot, 'System32'),
  HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home,
  ELECTRON_RUN_AS_NODE: '1', DSH_HOME: home, DSH_INSTALL_DIR: join(packages, 'dsh'),
}
console.log(home)
async function run() {
  const file = join(evidence, 'runtime.ndjson')
  writeFileSync(file, '')
  const start = Date.now()
  const args = ['--expose-internals', '--require', join(src, 'local.cjs'),
    join(packages, 'dsh-desktop-host/lib/cli.js'), '--profile', 'web',
    '--host', '127.0.0.1', '--port', '0', '--no-open']
  function log(data) {
    appendFileSync(file, JSON.stringify({ ms: Date.now() - start, ...data }) + '\n')
  }
  log({ home, exe, args, start, runner: process.version })
  const child = spawn(exe, args, { cwd: home, env: { ...env, M11_SOURCE: src }, windowsHide: true })
  const closed = once(child, 'close')
  let timer
  let ready = false
  let failed = false
  let announced = false
  try {
    const url = await new Promise((done, fail) => {
      timer = setTimeout(() => fail(Error('startup timeout')), 45000)
      closed.then(() => fail(Error('early exit')), fail)
      for (const stream of ['stdout', 'stderr']) {
        createInterface({ input: child[stream] }).on('line', line => {
          const url = stream === 'stdout' && /dsh web: http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/.test(line)
          const safe = line.replace(/([?&]token=)\S+/gi, '$1[redacted]')
          log({ stream, line: safe })
          if (line.startsWith('M11 ')) {
            const event = JSON.parse(line.slice(4))
            if (event.step === 'failure') fail(Error(event.error))
            if (event.step === 'ready') ready = true

          }
          if (url) {
            announced = true
            if (!ready) fail(Error('probe did not complete'))
            else done(line.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/)[0])
          }
        })
      }
    })
    clearTimeout(timer)
    const response = await fetch(new URL('/', url), { redirect: 'manual' })
    log({ root: response.status })
    await response.body.cancel()
    if (response.status !== 401) throw Error('Expected anonymous denial')
  } catch (error) {
    failed = true
    log({ failure: error.message })
    throw error
  } finally {
    clearTimeout(timer)
    if (child.exitCode === null) child.kill()
    const [code, signal] = await closed
    log({ pid: child.pid, code, signal, announced, failed })
    console.log(file)
  }
}
await run()
