import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '../../..')
const app = join(process.env.LOCALAPPDATA, 'Programs/DeepSeek Harness')
const packages = join(app, 'resources/app.asar/dsh/node_modules/@deepseek-ai')
mkdirSync(join(root, '.tmp'), { recursive: true })
const home = mkdtempSync(join(root, '.tmp/v04-m31-'))
const profile = join(home, 'profiles/web')
const name = 'dsh-m31-smoke'
const dest = join(profile, 'node_modules', name)
mkdirSync(dest, { recursive: true })
mkdirSync(join(home, 'work'))
writeFileSync(join(dest, 'package.json'), JSON.stringify({
  name, version: '0.0.1', type: 'module', exports: './index.js', dsh: { bundle: { patch: './cordis.patch.yml' } }
}))
writeFileSync(join(dest, 'cordis.patch.yml'), '- insert:\n    - id: '+ name + '\n      name: ' + name + '\n')
writeFileSync(join(dest, 'index.js'), 'export * from ' + JSON.stringify(pathToFileURL(join(import.meta.dirname, 'fixture.mjs')).href))
writeFileSync(join(profile, 'package.json'), JSON.stringify({
  name: 'dsh-profile-web', private: true, dependencies: { [name]: '0.0.1' },
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', name] } }
}))
for (const file of ['cordis.yml', 'cordis.patch.yml']) writeFileSync(join(profile, file), '[]\n')
const { SystemRoot, ComSpec, PATHEXT } = process.env
const env = {
  SystemRoot, ComSpec, PATHEXT, PATH: join(SystemRoot, 'System32'),
  HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home,
  ELECTRON_RUN_AS_NODE: '1', DSH_HOME: home, DSH_INSTALL_DIR: join(packages, 'dsh')
}
console.log(process.version, home)
for (const stage of ['seed', 'restart']) {
  const child = spawn(join(app, 'DeepSeek Harness.exe'), [
    '--expose-internals', '--require', join(root, 'spikes/v04/lifecycle/local.cjs'),
    join(packages, 'dsh-desktop-host/lib/cli.js'), '--profile', 'web',
    '--host', '127.0.0.1', '--port', '0', '--no-open'
  ], { cwd: home, env: { ...env, M31_STAGE: stage }, windowsHide: true })
  const closed = once(child, 'close')
  let timer
  try {
    await new Promise((resolve, reject) => {
      let passed = false
      timer = setTimeout(() => reject(Error('timeout')), 45000)
      closed.then(() => reject(Error('early exit')), reject)
      for (const input of [child.stdout, child.stderr]) {
        createInterface({ input }).on('line', line => {
          if (line.startsWith('M31 ')) console.log(line)
          if (line.startsWith('M31 FAIL')) reject(Error('fixture failed'))
          if (line === 'M31 PASS ' + stage) passed = true
          if (/dsh web: http:\/\/127\.0\.0\.1:\d+\/\?token=/.test(line)) {
            if (passed) resolve()
            else reject(Error('announcement before success'))
          }
        })
      }
    })
  } finally {
    clearTimeout(timer)
    child.kill()
    console.log(stage, child.pid, 'closed', ...await closed)
  }
}
