import { cpSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { browser } from './browser.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const src = import.meta.dirname
const root = resolve(src, '../..')
const e4 = process.argv.includes('--e4')
const e3b = process.argv.includes('--e3b')
const e3 = process.argv.includes('--e3')
const evidence = join(root, 'evidence/v04/M6.1',e4?'e4':process.argv.includes('--regression')?'e4/'+(e3b?'e3b':'e3'):e3b?'e3b':e3?'e3':'')
const app = join(process.env.LOCALAPPDATA, 'Programs/DeepSeek Harness')
const exe = join(app, 'DeepSeek Harness.exe')
const packages = join(app, 'resources/app.asar/dsh/node_modules/@deepseek-ai')
mkdirSync(join(root, '.tmp'), { recursive: true })
const home = mkdtempSync(join(root, '.tmp/v04-m61-'))
const profile = join(home, 'profiles/web')
const name = 'dsh-m13-probe'
const dest = join(profile, 'node_modules', name)
mkdirSync(dest, { recursive: true })
mkdirSync(evidence, { recursive: true })
for (const f of ['package.json', 'index.js', 'cordis.patch.yml']) {
  if(f==='index.js') copyFileSync(join(src,'provider.js'),join(dest,f))
  else if(f==='package.json') writeFileSync(join(dest,f),JSON.stringify({name,version:'0.0.1',type:'module',exports:{'.':'./index.js','./package.json':'./package.json'},dsh:{bundle:{patch:'./cordis.patch.yml'}}}))
  else copyFileSync(join(root,'spikes/v04/integration',f),join(dest,f))
}
writeFileSync(join(profile, 'package.json'), JSON.stringify({
  name: 'dsh-profile-web', private: true,
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', name,'@dsh-groups/plugin'] } },
  dependencies: { [name]: '0.0.1','@dsh-groups/plugin':'0.4.0' }
}))
writeFileSync(join(profile, 'cordis.yml'), '[]\n')
writeFileSync(join(profile, 'cordis.patch.yml'), '[]\n')
const ids = Object.fromEntries(['member','nonmember','unknown',...(e3b||e4?['second']:[])].map(k => [k,'session-' + randomUUID()]))
mkdirSync(join(home, 'work'))
writeFileSync(join(home,'fixture.json'), JSON.stringify(ids))
const plugin = join(profile,'node_modules/@dsh-groups/plugin')
for (const file of ['src','packages/contracts','package.json','cordis.patch.yml'])
  cpSync(join(root,file),join(plugin,file),{recursive:true})
writeFileSync(join(profile,'groups-host.json'),JSON.stringify({provision:true,...(e3 && {planner:{maxTasks:4,maxInstructionBytes:1000,maxResponseBytes:4096,timeoutMs:2000}}),policy:{
  hops:6,deliveries:20,rate:30,quota:100,windowDurationMs:60000,quotaUnit:'test',
  costs:{wake:1,claim:2,reply:3,retry:2,dispatch:5}
}}))
const { SystemRoot, ComSpec, PATHEXT } = process.env
const env = {
  SystemRoot, ComSpec, PATHEXT, PATH: join(SystemRoot, 'System32'),
  HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home,
  ELECTRON_RUN_AS_NODE: '1', DSH_HOME: home, DSH_INSTALL_DIR: join(packages, 'dsh'),
}
console.log(home)
const stages = e4 ? ['e4seed','e4cold'] : e3b ? ['e3b'] : e3 ? ['e3'] : ['seed','restart']
for (const stage of stages) writeFileSync(join(evidence, stage + '.ndjson'), '')
async function phase(stage) {
  const file = join(evidence, stage + '.ndjson')
  const start = Date.now()
  const args = ['--expose-internals', '--require', join(root,'spikes/v04/integration/local.cjs'),
    join(packages, 'dsh-desktop-host/lib/cli.js'), '--profile', 'web',
    '--host', '127.0.0.1', '--port', '0', '--no-open']
  function log(data) {
    appendFileSync(file, JSON.stringify({ ms: Date.now() - start, ...data }) + '\n')
  }
  log({ stage, home, exe, args, start, runner: process.version })
  const child = spawn(exe, args, { cwd: join(home,'work'), env: { ...env, M13_STAGE: stage }, windowsHide: true })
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
          if (line.startsWith('M13 ')) {
            const event = JSON.parse(line.slice(4))
            if (event.step === 'failure') fail(Error(event.error))
            if (event.step === 'ready') ready = true
            if (event.step === 'post-start') done()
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
    await browser({ url, home, evidence, env, log, stage })
  } catch (error) {
    failed = true
    log({ failure: error.message })
    throw error
  } finally {
    clearTimeout(timer)
    if (child.exitCode === null) child.kill()
    const [code, signal] = await closed
    log({ pid: child.pid, code, signal, announced, failed })
    console.log(stage, file)
  }
}
for (const stage of stages) {
  await phase(stage)
  if (stage==='e4seed') {
    const {loadKey} = await import('../../src/host/identity/index.js')
    const {discoveryPath} = await import('../../src/host/identity/documents.js')
    const {group} = JSON.parse(readFileSync(join(home,'groups.json')))
    const base = join(home,'work/.dsh/groups')
    const {input} = JSON.parse(readFileSync(join(base,discoveryPath(group))))
    process.chdir(join(home,'work'))
    const signer = loadKey({dataDir:join(profile,'groups-v04'),workspaces:[join(home,'work')]},input.keyId)
    const file = join(base,discoveryPath('orphan'))
    mkdirSync(resolve(file,'..'))
    writeFileSync(file,signer.encode({...input.payload,groupId:'orphan'}))
  }
}
