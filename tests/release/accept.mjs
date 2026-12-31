import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { hash, pack, root, scratch, verifyTree } from '../../tools/release/pack.mjs'
import { add, available, config, isolated, web } from './live.mjs'

const read = path => JSON.parse(readFileSync(path))
const write = (path,data) => writeFileSync(path,JSON.stringify(data,null,2)+'\n')
assert.ok(available)
const current = pack()
assert.equal(current.manifest.files.length,41)
assert.equal(current.manifest.version,'0.4.0')
const {name} = current.manifest
const output = current.dir

function bundle(folder) {
  const stage = join(output,folder)
  const [info] = JSON.parse(execFileSync('cmd.exe',['/d','/c','npm','pack','--offline','--ignore-scripts',
    '--json','--pack-destination','..'],{cwd:stage,windowsHide:true}))
  return join(output,info.filename)
}

function simulated() {
  const stage = join(output,'SIMULATED')
  cpSync(current.tree,stage,{recursive:true})
  const metadata = join(stage,'package.json')
  const version = '0.4.0-rc.1'
  write(metadata,{...read(metadata),version})
  const archive = bundle('SIMULATED')
  const files = current.manifest.files.map(f=>f.path==='package.json'?{...f,sha256:hash(metadata)}:f)
  const manifest = {...current.manifest,simulated:true,version,files,artifact:relative(output,archive),sha256:hash(archive)}
  write(join(output,'simulated.json'),manifest)
  return {archive,manifest}
}

function adapter() {
  const dir = join(output,'adapter')
  mkdirSync(dir)
  for (const file of ['adapter.js','control.js']) copyFileSync(join(import.meta.dirname,file),join(dir,file))
  write(join(dir,'package.json'),{name:'m71-local',version:'0.0.1',type:'module',
    exports:{'.':'./adapter.js','./package.json':'./package.json'},dsh:{bundle:{patch:'./cordis.patch.yml'}}})
  writeFileSync(join(dir,'cordis.patch.yml'),'- insert:\n    - id: m71-local\n      name: m71-local\n')
  return bundle('adapter')
}

const previous = simulated()
const external = adapter()
for (const {archive,manifest} of [current,previous]) {
  console.log(manifest.simulated?'SIMULATED':'current',relative(root,archive),manifest.sha256)
}

function verify(run,{manifest,archive},enabled=true) {
  const pkg = read(join(run.profile,'package.json'))
  assert.equal(pkg.dsh.profile.bundles.filter(b=>b===name).length,Number(enabled))
  assert.ok(pkg.dependencies[name].includes(manifest.artifact))
  const dir = realpathSync(join(run.profile,'node_modules',name))
  assert.ok(dir.startsWith(run.profile+sep))
  assert.equal(read(join(dir,'package.json')).version,manifest.version)
  assert.equal(hash(archive),manifest.sha256)
  assert.deepEqual(verifyTree(dir,manifest.simulated),manifest.files)
  console.log('manager',manifest.version,'selected',enabled,'41 installed hashes match')
}

// Serialized into an isolated Chrome page. Only synthetic IDs leave the page.
async function observe(expected,disabled) {
  const button = re => [...document.querySelectorAll('button')].find(b=>b.offsetWidth && re.test(b.innerText.trim()))
  button(/^(我知道了|知道了|继续|Got it|Continue)$/)?.click()
  const entry = button(/^(Groups|群组)$/)
  const panel = document.querySelector('.dsg-panel')
  const post = body => fetch('/dsh-groups/v04',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  if (disabled) return {status:(await post(null)).status,absent:!entry && !panel,buttons:document.querySelectorAll('button').length}
  if (!panel) { entry?.click(); return }
  if (!expected && !/No groups yet|还没有群组/.test(panel.innerText)) return
  if (expected && !panel.innerText.includes(expected.group)) return
  let res = await post(null)
  let view = await res.json()
  if (!expected) {
    if (view.panel?.empty !== 'no_groups') return {error:'not empty'}
    res = await post({type:'create',requestId:'m73-create',workspaceId:view.workspaces[0].id})
    view = await res.json()
    const groupId = view.rooms[0].groupId
    res = await post({type:'send',groupId,revision:view.revisions[groupId],requestId:'m73-send',body:'offline test'})
    view = await res.json()
  }
  return {status:res.status,ready:view.status,instance:view.instance,count:view.rooms?.length,
    message:view.rooms?.[0]?.messages[0]?.messageId,body:view.rooms?.[0]?.messages[0]?.body,queue:view.rooms?.[0]?.deliveries.length,
    group:view.rooms?.[0]?.groupId,admin:view.rooms?.[0]?.members[0]?.sessionId,
    role:view.rooms?.[0]?.members[0]?.role,state:view.panel?.groups[0]?.state,revision:view.revisions?.[view.rooms?.[0]?.groupId]}
}

async function phase(run,state,disabled,enable) {
  const file = name => join(run.home,name)
  for (const name of ['stop','working','reply']) rmSync(file(name),{force:true})
  await web(run,async send=>{
    let result
    for (let i=0;i<60 && !result;i++) {
      await delay(disabled?5000:500)
      const response = await send('Runtime.evaluate',{awaitPromise:true,returnByValue:true,
        expression:'('+observe+')('+JSON.stringify(state.saved??null)+','+disabled+')'})
      assert.ok(!response.exceptionDetails)
      result = response.result.value
    }
    assert.ok(result,'Groups panel timeout')
    if (disabled) {
      assert.ok(result.buttons>0 && result.absent && result.status===405,JSON.stringify(result))
      console.log('Web loaded, Groups entry and panel absent, POST 405')
    } else {
      const {instance,...saved} = result
      assert.ok(instance && instance!==state.instance && saved.group && saved.admin && saved.revision,JSON.stringify(result))
      assert.ok(saved.message && saved.body==='offline test' && saved.queue===1,JSON.stringify(result))
      console.log('public message and one delivery verified')
      assert.deepEqual([saved.status,saved.ready,saved.count,saved.state,saved.role],[200,'ready',1,'active','admin'])
      if (state.saved) assert.deepEqual(saved,state.saved)
      console.log('Groups panel, POST 200 ready, new Host,',state.saved?'same group, revision and admin':'empty then created active group and admin')
      state.saved = saved
      state.instance = instance
    }
    write(file('request.tmp'),{admin:state.saved.admin,enable})
    renameSync(file('request.tmp'),file('request'))
    for (let i=0;i<100 && !existsSync(file('reply'));i++) await delay(100)
    const reply = read(file('reply'))
    assert.ok(!reply.error,reply.error)
    assert.equal(reply.handle,!disabled)
    assert.equal(reply.tools.length,disabled?0:8)
    assert.equal(new Set(reply.tools).size,reply.tools.length)
    console.log('admin handle',reply.handle,'group tools',reply.tools.length)
    if (enable!==undefined) {
      console.log('pluginManager.setBundleEnabled',name,enable)
      await delay(3500)
      const retained = await send('Runtime.evaluate',{awaitPromise:true,returnByValue:true,
        expression:'('+observe+')(null,true)'})
      console.log('retained page',retained.result.value)
      assert.equal(retained.result.value.absent,!enable)
      assert.equal(retained.result.value.status,enable?200:405)
    }
  })
}

// Conservative stop condition, even if a generation might have been revoked.
function screen(rows) {
  const sessions = new Set()
  for (const row of rows) if (row.status==='claimed') {
    const id = row.recipient.sessionId
    assert.ok(id && !sessions.has(id),'hold for overlapping grant review')
    sessions.add(id)
  }
}
const claim = {status:'claimed',recipient:{sessionId:'fixture'}}
assert.throws(()=>screen([claim,claim]),/overlapping grant/)
console.log('synthetic overlapping claims rejected')

function stopped(run,state) {
  const db = new DatabaseSync(join(run.profile,'groups-v04','store','host.sqlite'),{readOnly:true})
  try {
    const rows = db.prepare("SELECT value FROM records WHERE bucket='messaging.inbox'").all().map(r=>JSON.parse(r.value))
    screen(rows)
    assert.equal(rows.length,1)
    assert.equal(rows[0].recipient.sessionId,state.saved.admin)
    assert.ok(rows[0].deliveryId)
    state.delivery ??= rows[0].deliveryId
    assert.equal(rows[0].deliveryId,state.delivery)
    console.log('stopped SQLite, same delivery,',rows[0].status,'no duplicate claimed session')
  } finally { db.close() }
}

async function exercise(simulation) {
  const home = scratch()
  try {
    const run = isolated(home)
    run.env.M73 = '1'
    console.log(simulation?'SIMULATED version cycle':'clean install',relative(root,home))
    const settings = join(run.profile,'groups-host.json')
    const state = {}
    const initial = simulation?previous:current
    add(run,initial.archive)
    verify(run,initial)
    add(run,external)
    verify(run,initial)
    write(settings,config)
    await phase(run,state,false)
    stopped(run,state)
    write(settings,{...config,provision:false})
    const pin = hash(settings)
    for (const [candidate,disabled,enable] of simulation?[[current,false],[previous,false]]:
      [[current,false,false],[current,true,true],[current,false]]) {
      if (simulation) add(run,candidate.archive)
      verify(run,candidate,!disabled)
      assert.equal(hash(settings),pin)
      await phase(run,state,disabled,enable)
      stopped(run,state)
      verify(run,candidate,enable??!disabled)
      assert.equal(hash(settings),pin)
      console.log('policy preserved, provisioning off')
    }
  } finally {
    rmSync(home,{recursive:true,force:true,maxRetries:10,retryDelay:300})
    assert.ok(!existsSync(home))
    console.log('isolated home removed')
  }
}

await exercise(false)
await exercise(true)
