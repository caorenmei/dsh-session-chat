import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { pack, root, scratch, verifyTree } from '../../tools/release/pack.mjs'

const app = join(process.env.LOCALAPPDATA ?? '', 'Programs/DeepSeek Harness')
const exe = join(app,'DeepSeek Harness.exe')
const chrome = join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe')
const sdk = join(app,'resources/app.asar/dsh/node_modules/@deepseek-ai')
const cli = ['--expose-internals','--require',join(root,'spikes/v04/integration/local.cjs'),
  join(sdk,'dsh-desktop-host/lib/cli.js')]
const available = process.platform === 'win32' && existsSync(exe) && existsSync(chrome)
const read = file => readFileSync(file,'utf8')
const json = (path,obj) => writeFileSync(path,JSON.stringify(obj))

async function browser(home, env, url) {
  const dir = join(home,'chrome')
  env = {...env, LOCALAPPDATA:join(home,'AppData/Local'), APPDATA:join(home,'AppData/Roaming')}
  for (const path of [env.LOCALAPPDATA,env.APPDATA]) mkdirSync(path,{recursive:true})
  const child = spawn(chrome,['--headless=new','--no-first-run','--no-default-browser-check',
    '--disable-background-networking','--disable-quic','--proxy-server=http://127.0.0.1:1',
    '--disable-sync','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-port=0','--user-data-dir='+dir,'--window-size=1440,960','about:blank'],
    {env,cwd:home,stdio:'ignore',windowsHide:true})
  const closed = once(child,'close')
  let ws
  async function send(method,params={}) {
    const id = ++seq
    const signal = AbortSignal.timeout(8000)
    ws.send(JSON.stringify({id,method,params}))
    for (;;) {
      const [event] = await once(ws,'message',{signal})
      const msg = JSON.parse(event.data)
      if (msg.id !== id) continue
      assert.ok(!msg.error,method)
      return msg.result
    }
  }
  let seq = 0
  try {
    const file = join(dir,'DevToolsActivePort')
    for (let i=0; i<450 && !existsSync(file); i++) {
      assert.equal(child.exitCode,null,'early Chrome exit')
      await delay(100)
    }
    const port = parseInt(read(file))
    const pages = await (await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(5000)})).json()
    ws = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl)
    await once(ws,'open',{signal:AbortSignal.timeout(5000)})
    await send('Page.navigate',{url})
    for (let i=0; i<60; i++) {
      await delay(500)
      const {result,exceptionDetails} = await send('Runtime.evaluate',{awaitPromise:true,returnByValue:true,
        expression:`(async () => {
          const button = re => [...document.querySelectorAll('button')].find(b => b.offsetWidth && re.test(b.innerText.trim()))
          button(/^(我知道了|知道了|继续|Got it|Continue)$/)?.click()
          const panel = document.querySelector('.dsg-panel')
          if (!panel) { button(/^(Groups|群组)$/)?.click(); return }
          if (!/No groups yet|还没有群组/.test(panel.innerText)) return
          const res = await fetch('/dsh-groups/v04',{method:'POST',headers:{'Content-Type':'application/json'},body:'null'})
          const view = await res.json()
          return [res.status,view.status,view.panel?.empty]
        })()`})
      assert.ok(!exceptionDetails)
      if (result.value) {
        assert.deepEqual(result.value,[200,'ready','no_groups'])
        console.log('Chrome opened Groups panel, owner POST',...result.value)
        return
      }
    }
    assert.fail('Groups panel did not become ready')
  } finally {
    if (ws?.readyState === 1) {
      await send('Browser.close').catch(()=>{})
      ws.close()
    }
    if (!await Promise.race([closed,delay(3000,false,{ref:false})])) child.kill()
    await closed
    console.log('Chrome stopped',child.pid)
  }
}

test('isolated offline DSH manager install and live Web load',{
  skip: !available && !process.env.M71_REQUIRE_DSH && 'requires installed Windows DSH and Chrome'
},async () => {
  const {archive,manifest} = pack()
  const home = scratch()
  console.log(relative(root,archive),manifest.sha256,'DSH_HOME',relative(root,home))
  const profile = join(home,'profiles/web')
  const {SystemRoot, ComSpec, PATHEXT} = process.env
  const env = {SystemRoot,ComSpec,PATHEXT,PATH:join(SystemRoot,'System32'),
    HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,TEMP:home,TMP:home,
    ELECTRON_RUN_AS_NODE:'1',DSH_HOME:home,DSH_INSTALL_DIR:join(sdk,'dsh'),
    npm_config_offline:'true',npm_config_registry:'http://127.0.0.1:1/'}
  const cwd = join(home,'work')
  mkdirSync(cwd)
  const opts = {env,cwd,windowsHide:true}
  const output = execFileSync(exe,[...cli,'plugin','--profile','web','add',archive,'--offline','--ignore-scripts'],
    {...opts,encoding:'utf8',timeout:60000})
  console.log(output.split(/\r?\n/).filter(l => /downloaded|using pnpm/.test(l)).join('\n'))
  const metadata = join(profile,'package.json')
  const pkg = JSON.parse(read(metadata))
  const bundles = pkg.dsh.profile.bundles
  const index = bundles.indexOf(manifest.name)
  assert.ok(index >= 0)
  const installed = realpathSync(join(profile,'node_modules',manifest.name))
  assert.ok(installed.startsWith(profile+sep))
  assert.deepEqual(verifyTree(installed),manifest.files)
  console.log('Manager registered',manifest.name,'verified',manifest.files.length,'files at',relative(profile,installed))

  const name = 'm71-local'
  const adapter = join(profile,'node_modules',name)
  mkdirSync(adapter)
  copyFileSync(join(import.meta.dirname,'adapter.js'),join(adapter,'index.js'))
  json(join(adapter,'package.json'),{name,version:'0.0.1',type:'module',
    exports:{'.':'./index.js','./package.json':'./package.json'},dsh:{bundle:{patch:'./cordis.patch.yml'}}})
  writeFileSync(join(adapter,'cordis.patch.yml'),'- insert:\n    - id: m71-local\n      name: m71-local\n')
  bundles.splice(index,0,name)
  pkg.dependencies[name]='0.0.1'
  json(metadata,pkg)
  json(join(profile,'groups-host.json'),{provision:true,policy:{
    hops:6,deliveries:20,rate:30,quota:100,windowDurationMs:60000,quotaUnit:'test',
    costs:{wake:1,claim:2,reply:3,retry:2,dispatch:5}
  }})
  const host = spawn(exe,[...cli,'--profile','web','--host','127.0.0.1','--port','0','--no-open'],opts)
  const closed = once(host,'close')
  let timer, ready = false, missing = false, origin
  try {
    const url = await new Promise((resolve,reject) => {
      timer = setTimeout(()=>reject(Error('DSH startup timeout')),45000)
      closed.then(()=>reject(Error('early DSH exit')),reject)
      for (const input of [host.stdout,host.stderr]) createInterface({input}).on('line',line => {
        if (/MODULE_NOT_FOUND|Cannot find (module|package)|ENOENT/.test(line)) missing = true
        if (line.includes('M71 offline adapter ready 0.4.0-rc.2')) ready = true
        const match = line.match(/dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=\S+)/)
        if (match) resolve(match[1])
      })
    })
    origin = new URL(url).origin
    assert.ok(ready,'DSH 0.4.0-rc.2 adapter')
    console.log('DSH 0.4.0-rc.2 offline adapter ready')
    await browser(home,env,url)
    assert.equal(host.exitCode,null)
  } finally {
    clearTimeout(timer)
    host.kill()
    await closed
    console.log('DSH stopped',host.pid,'missing file diagnostics',missing)
  }
  assert.equal(missing,false)
  await assert.rejects(fetch(origin,{signal:AbortSignal.timeout(3000)}),
    error => error.cause?.code === 'ECONNREFUSED')
  console.log('Loopback listener closed')
})
