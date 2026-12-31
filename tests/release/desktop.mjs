// Windows Desktop acceptance. Never target an existing profile.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { openStore } from '../../src/host/store/index.js'
import { hash, pack, root, verifyTree } from '../../tools/release/pack.mjs'
import { config } from './live.mjs' // Explicit test budget, no planner.

const output = resolve(process.argv[2] ?? join(root,'evidence/v04/M7.3/desktop'))
const app = join(process.env.LOCALAPPDATA ?? '', 'Programs/DeepSeek Harness')
const exe = join(app,'DeepSeek Harness.exe')
const sdk = join(app,'resources/app.asar/dsh/node_modules/@deepseek-ai')
const read = path => JSON.parse(readFileSync(path))
const write = (path,value) => writeFileSync(path,JSON.stringify(value,null,2)+'\n')
const redact = text => text.replace(/(token=)[^\s&"']+/gi,'$1[redacted]')
const summary = {result:'FAIL',node:process.version,testFixture:config,launches:[],cleanup:[]}
const hidden = {windowsHide:true,encoding:'utf8',stdio:'pipe'}
let candidate

async function poll(label,check,ms=30000) {
  const until = Date.now()+ms
  do {
    const result = await check()
    if (result) return result
    await delay(250)
  } while (Date.now()<until)
  throw Error('Timeout: '+label)
}

async function isolated(work) {
  const home = mkdtempSync(join(root,'.tmp/v04-desktop-'))
  const profile = join(home,'profiles/desktop')
  const cwd = join(home,'work')
  const env = {...process.env,HOME:home,USERPROFILE:home,DSH_HOME:home,
    LOCALAPPDATA:join(home,'AppData/Local'),APPDATA:join(home,'AppData/Roaming'),
    TEMP:join(home,'temp'),TMP:join(home,'temp')}
  for (const key of ['ELECTRON_RUN_AS_NODE','DSH_PROFILE','DSH_PROFILE_DIR','DSH_INSTALL_DIR','DSH_NODE_EXECUTABLE'])
    delete env[key]
  const pids = []
  const cleanup = {home:home.split(sep).pop(),pids}
  summary.cleanup.push(cleanup)
  try {
    for (const dir of [cwd,env.LOCALAPPDATA,env.APPDATA,env.TEMP]) mkdirSync(dir,{recursive:true})
    await work({home,profile,cwd,env,pids,data:join(profile,'groups-v04'),
      settings:join(profile,'groups-host.json'),metadata:join(profile,'package.json')})
  } finally {
    try {
      // Return only matching PIDs. The path is supplied via env, never in the query command line.
      const check = '$ErrorActionPreference="Stop"; Get-CimInstance Win32_Process | Where-Object { '+
        '$_.CommandLine -like ("*" + $env:DSH_HOME + "*") -or '+
        '($env:TEST_PIDS.Split(",") -contains [string]$_.ProcessId -and $_.Name -eq "DeepSeek Harness.exe") '+
        '} | Select-Object -ExpandProperty ProcessId'
      cleanup.remaining = execFileSync('powershell.exe',['-NoProfile','-Command',check],
        {...hidden,env:{...env,TEST_PIDS:pids.join(',')},timeout:20000}).trim().split(/\s+/).filter(Boolean)
      assert.deepEqual(cleanup.remaining,[])
    } finally {
      rmSync(home,{recursive:true,force:true,maxRetries:10,retryDelay:300})
      cleanup.removed = !existsSync(home)
      assert.ok(cleanup.removed)
    }
  }
}

function add(run,archive) {
  const env = {...run.env,ELECTRON_RUN_AS_NODE:'1',DSH_INSTALL_DIR:join(sdk,'dsh'),
    npm_config_offline:'true',npm_config_registry:'http://127.0.0.1:1/'}
  execFileSync(exe,['--expose-internals',join(sdk,'dsh-desktop-host/lib/cli.js'),
    'plugin','--profile','desktop','add',archive,'--offline','--ignore-scripts'],
    {...hidden,cwd:run.cwd,env,timeout:90000})
}

function verify(run) {
  const {archive,manifest} = candidate
  const {name,version,files} = manifest
  const pkg = read(run.metadata)
  assert.equal(pkg.dsh.profile.bundles.filter(b=>b===name).length,1)
  const spec = pkg.dependencies[name].replace(/^file:/,'')
  assert.equal(realpathSync(resolve(run.profile,spec)),realpathSync(archive))
  const dir = realpathSync(join(run.profile,'node_modules',name))
  assert.ok(dir.startsWith(realpathSync(run.profile)+sep))
  assert.equal(read(join(dir,'package.json')).version,version)
  assert.equal(hash(archive),manifest.sha256)
  assert.deepEqual(verifyTree(dir),files)
  return {name,version,files:files.length,sha256:manifest.sha256,registrations:1}
}

function controlBundle() {
  const name = 'm73-control'
  const cwd = join(candidate.dir,name)
  mkdirSync(cwd)
  copyFileSync(join(import.meta.dirname,'control.js'),join(cwd,'control.js'))
  writeFileSync(join(cwd,'index.js'),"import { monitor } from './control.js'\nexport function apply(ctx) { monitor(ctx,process.env.DSH_HOME) }\n")
  write(join(cwd,'package.json'),{name,version:'0.0.1',type:'module',
    exports:{'.':'./index.js','./package.json':'./package.json'},dsh:{bundle:{patch:'./cordis.patch.yml'}}})
  writeFileSync(join(cwd,'cordis.patch.yml'),'- insert:\n    - id: m73-control\n      name: m73-control\n')
  const [info] = JSON.parse(execFileSync('cmd.exe',['/d','/c','npm','pack','--offline','--ignore-scripts',
    '--json','--pack-destination','..'],{...hidden,cwd}))
  return join(candidate.dir,info.filename)
}

async function request({home},admin,enable) {
  const file = name => join(home,name)
  write(file('request.tmp'),{admin,enable})
  renameSync(file('request.tmp'),file('request'))
  await poll('control reply',()=>existsSync(file('reply')))
  const reply = read(file('reply'))
  rmSync(file('reply'))
  assert.ok(!reply.error,reply.error)
  return reply
}

async function query(run,admin,enabled) {
  const {handle,tools} = await request(run,admin)
  assert.equal(handle,enabled)
  assert.equal(tools.length,enabled?8:0)
  assert.equal(new Set(tools).size,tools.length)
  return {handle,tools}
}

async function portNumber() {
  const server = createServer().listen(0,'127.0.0.1')
  await once(server,'listening')
  const {port} = server.address()
  server.close()
  return port
}

function evaluator(ws) {
  let id = 0
  return async (fn,...args) => {
    const expression = '('+fn+')(...'+JSON.stringify(args)+')'
    ws.send(JSON.stringify({id:++id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}))
    const signal = AbortSignal.timeout(10000)
    for (;;) {
      const [event] = await once(ws,'message',{signal})
      const msg = JSON.parse(event.data)
      if (msg.id!==id) continue
      assert.ok(!msg.error && !msg.result.exceptionDetails,'renderer evaluation failed: '+fn.name)
      return msg.result.result.value
    }
  }
}

async function launch(run,name,inspect) {
  console.log(name)
  const port = await portNumber()
  const child = spawn(exe,['--remote-debugging-port='+port],{cwd:run.cwd,env:run.env,windowsHide:true})
  const closed = once(child,'close')
  const log = {name,pid:child.pid}
  summary.launches.push(log)
  run.pids.push(child.pid)
  const streams = {stdout:'',stderr:''}
  for (const key of Object.keys(streams))
    child[key].setEncoding('utf8').on('data',chunk=>{ streams[key]+=chunk })
  let ws
  try {
    const page = await poll('Desktop page',async ()=>{
      assert.equal(child.exitCode,null,'Desktop exited early')
      try {
        const pages = await (await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(2000)})).json()
        return pages.find(p=>p.type==='page' && p.url==='dsh-app://app/')
      } catch { return false }
    },45000)
    ws = new WebSocket(page.webSocketDebuggerUrl)
    await once(ws,'open',{signal:AbortSignal.timeout(5000)})
    const evaluate = evaluator(ws)
    log.desktop = await poll('Desktop user agent',()=>evaluate(()=>navigator.userAgent.match(/dsh-desktop\/([\w.-]+)/)?.[1]))
    assert.equal(log.desktop,candidate.manifest.dshTarget)
    await inspect(evaluate,log,streams)
    assert.equal(child.exitCode,null)
    log.passed = true
  } finally {
    ws?.close()
    try {
      if (child.pid && child.exitCode===null) {
        const kill = spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],hidden)
        // A child can disappear during tree enumeration. Require close and the CIM sweep.
        log.taskkill = kill.status
        if (kill.error) throw kill.error
      }
      await Promise.race([closed,delay(15000,null,{ref:false}).then(()=>assert.fail('Desktop close timeout'))])
      log.stopped = true
      // The product holds SQLite EXCLUSIVE until exit.
      if (log.passed && log.saved) log.stoppedInbox = inbox(run,log.saved)
    } finally {
      for (const [key,value] of Object.entries(streams)) {
        log[key] = name+'.'+key+'.txt'
        writeFileSync(join(output,log[key]),redact(value))
      }
    }
  }
}

// Serialized into the Desktop renderer. No host URL or credentials leave the page.
function dom(open,group) {
  const entry = [...document.querySelectorAll('button')].find(b=>b.offsetWidth && /^(Groups|群组)$/.test(b.innerText.trim()))
  const panel = document.querySelector('.dsg-panel')
  if (open && !panel) entry?.click()
  return {entry:!!entry,panel:!!panel,empty:/No groups yet|还没有群组/.test(panel?.innerText),
    group:!!group && !!panel?.innerText.includes(group)}
}

async function post(body) {
  const response = await fetch('/dsh-groups/v04',{method:'POST',credentials:'same-origin',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  return {http:response.status,view:response.status===200 ? await response.json() : null}
}

async function panel(evaluate,group) {
  return poll('Groups panel '+(group??'empty'),async ()=>{
    const ui = await evaluate(dom,true,group)
    if (group?ui.group:ui.empty) return ui
  })
}

async function ready(evaluate,log,body=null) {
  const {http,view} = await evaluate(post,body)
  assert.equal(http,200)
  assert.equal(view.status,'ready')
  assert.ok(view.instance)
  Object.assign(log,{http,status:view.status,instance:view.instance})
  return view
}

async function disabled(evaluate) {
  return poll('Groups unavailable',async ()=>{
    const ui = await evaluate(dom,false)
    if (ui.entry || ui.panel) return
    const {http} = await evaluate(post,null)
    if (http && http!==200) return {http,...ui}
  })
}

function room(view) {
  assert.equal(view.rooms.length,1)
  const [r] = view.rooms
  assert.ok(r.groupId)
  assert.equal(view.panel.groups[0].state,'active')
  assert.equal(r.members[0].role,'admin')
  assert.ok(r.members[0].sessionId)
  return r
}

function snapshot(view) {
  const {groupId,members,messages,deliveries,attempts} = room(view)
  const admin = members[0].sessionId
  const revision = view.revisions[groupId]
  assert.ok(revision>=1)
  assert.equal(messages.length,1)
  const [{messageId,body}] = messages
  assert.ok(messageId)
  assert.equal(body,'desktop acceptance')
  assert.equal(deliveries.length,1)
  assert.equal(attempts.length,1)
  assert.equal(attempts[0].sessionId,admin)
  const {deliveryId} = attempts[0]
  assert.ok(deliveryId)
  return {groupId,admin,role:'admin',state:'active',messageId,body,deliveryId,revision}
}

function marker(run) {
  const value = read(join(run.data,'clean-install.json'))
  assert.deepEqual(value,{format:'groups-fresh-v1',version:'0.4.0'})
  return value
}

function inbox(run,saved) {
  const db = new DatabaseSync(join(run.data,'store/host.sqlite'),{readOnly:true})
  try {
    const rows = db.prepare("SELECT value FROM records WHERE bucket='messaging.inbox'").all()
    assert.equal(rows.length,1)
    const {recipient,deliveryId,status} = JSON.parse(rows[0].value)
    assert.equal(recipient.sessionId,saved.admin)
    assert.equal(deliveryId,saved.deliveryId)
    return {rows:rows.length,recipient:recipient.sessionId,deliveryId,status}
  } finally { db.close() }
}

async function install(run,name) {
  await launch(run,name,async (evaluate,log,streams)=>{
    await poll('Desktop profile',()=>existsSync(run.metadata) && streams.stdout.includes('dsh web:') &&
      existsSync(join(run.home,'Documents/deepseek-harness/default-workspace')))
    log.initialized = true
  })
  assert.ok(!existsSync(run.data))
  add(run,candidate.archive)
  const installed = verify(run)
  assert.ok(!existsSync(run.data))
  write(run.settings,config)
  return installed
}

async function acceptance(run) {
  summary.install = await install(run,'init')
  const key = join(run.data,'identity-v1.pk8')
  let saved,instance
  await launch(run,'core',async (evaluate,log)=>{
    log.initial = await panel(evaluate)
    const empty = await poll('registered workspace',async ()=>{
      const view = await ready(evaluate,log)
      if (view.workspaces[0]?.id) return view
    })
    assert.equal(empty.panel.empty,'no_groups')
    log.empty = empty.panel.empty
    marker(run)
    assert.ok(existsSync(key) && existsSync(join(run.data,'store/host.sqlite')))
    const workspaceId = empty.workspaces[0].id
    const created = await ready(evaluate,log,{type:'create',requestId:'desktop-create',workspaceId})
    const {groupId,members} = room(created)
    const sent = await ready(evaluate,log,{type:'send',requestId:'desktop-send',groupId,
      revision:created.revisions[groupId],body:'desktop acceptance'})
    log.saved = saved = snapshot(sent)
    assert.equal(saved.groupId,groupId)
    assert.equal(saved.admin,members[0].sessionId)
    instance = sent.instance
    log.ui = await panel(evaluate,groupId)
    log.marker = marker(run)
  })
  const before = hash(key)
  write(run.settings,{...config,provision:false})
  const pin = hash(run.settings)
  async function restored(evaluate,log) {
    log.ui = await panel(evaluate,saved.groupId)
    const view = await ready(evaluate,log)
    log.saved = snapshot(view)
    assert.deepEqual(log.saved,saved)
    assert.notEqual(view.instance,instance)
    instance = view.instance
  }
  await launch(run,'restart',restored)
  assert.equal(hash(key),before)
  assert.equal(hash(run.settings),pin)
  summary.restart = {provision:false,keyUnchanged:true,configUnchanged:true}
  add(run,controlBundle())
  const {admin} = saved
  await launch(run,'disable',async (evaluate,log)=>{
    await restored(evaluate,log)
    await request(run,admin,false)
    log.afterDisable = await query(run,admin,false)
    log.disabled = await disabled(evaluate)
  })
  await launch(run,'cold-disabled',async (evaluate,log)=>{
    log.beforeEnable = await query(run,admin,false)
    log.disabled = await disabled(evaluate)
    await request(run,admin,true)
    log.afterEnable = await query(run,admin,true)
    await restored(evaluate,log)
  })
  await launch(run,'cold-enabled',async (evaluate,log)=>{
    await restored(evaluate,log)
    log.enabled = await query(run,admin,true)
  })
  summary.finalInstall = verify(run)
  assert.equal(hash(key),before)
  assert.equal(hash(run.settings),pin)
}

function hashes(dir) {
  return Object.fromEntries(readdirSync(dir,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>{
    const path = join(f.parentPath,f.name)
    return [path.slice(dir.length+1).replaceAll(sep,'/'),hash(path)]
  }))
}

async function refusal(run) {
  summary.refusalInstall = await install(run,'refusal-init')
  const store = openStore(run.data)
  try {
    await store.transaction(tx=>tx.insert('messaging.inbox','legacy',{deliveryId:'legacy',status:'claimed'}))
  } finally { await store.close() }
  const before = hashes(run.data)
  assert.ok(before['store/host.sqlite'])
  const markerPath = join(run.data,'clean-install.json')
  assert.ok(!existsSync(markerPath))
  await launch(run,'refusal',async (evaluate,log,streams)=>{
    await poll('Groups host disposal and Desktop server',()=>streams.stdout.includes('dsh web:') &&
      /@dsh-groups\/plugin.*host disposed/i.test(streams.stdout))
    log.hostDisposed = true
    log.http = (await evaluate(post,null)).http
    assert.ok(log.http && log.http!==200)
    assert.ok(!existsSync(markerPath))
    assert.deepEqual(hashes(run.data),before)
  })
  const after = hashes(run.data)
  assert.ok(!existsSync(markerPath))
  assert.deepEqual(after,before)
  summary.refusal = {before,after,marker:false}
}

mkdirSync(output,{recursive:true})
try {
  assert.equal(process.platform,'win32','Desktop acceptance requires Windows')
  assert.ok(existsSync(exe),'Desktop executable missing: '+exe)
  candidate = pack()
  const published = process.env.DSH_DESKTOP_ARCHIVE && resolve(process.env.DSH_DESKTOP_ARCHIVE)
  if (published) {
    assert.ok(existsSync(published),'release archive missing: '+published)
    assert.equal(hash(published),candidate.manifest.sha256,'release archive differs from packed candidate')
    candidate.archive = published
    summary.archive = relative(root, published).split(sep).join('/')
  }
  const {sha256,files,artifact} = candidate.manifest
  summary.candidate = {artifact,sha256,files:files.length}
  console.log(artifact,sha256,files.length)
  await isolated(acceptance)
  await isolated(refusal)
  summary.result = 'PASS'
} catch (error) {
  summary.error = redact(error.stack)
  console.error(summary.error)
  process.exitCode = 1
} finally {
  write(join(output,'summary.json'),summary)
  console.log(summary.result,output)
}
