// Isolated Web regression only. Desktop release acceptance is separate.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { hash, pack, root, scratch, verifyTree } from '../../tools/release/pack.mjs'
import { add, available, config, isolated, web } from './live.mjs'

const read = path => JSON.parse(readFileSync(path))
const write = (path,data) => writeFileSync(path,JSON.stringify(data,null,2)+'\n')
assert.ok(available)
const current = pack()
assert.equal(current.manifest.files.length,42)
assert.equal(current.manifest.version,'0.4.0')
const {name} = current.manifest
const output = current.dir

function bundle(folder) {
  const stage = join(output,folder)
  const [info] = JSON.parse(execFileSync('cmd.exe',['/d','/c','npm','pack','--offline','--ignore-scripts',
    '--json','--pack-destination','..'],{cwd:stage,windowsHide:true}))
  return join(output,info.filename)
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

const external = adapter()
console.log('current',relative(root,current.archive),current.manifest.sha256)

function verify(run) {
  const {manifest,archive} = current
  const pkg = read(join(run.profile,'package.json'))
  assert.equal(pkg.dsh.profile.bundles.filter(b=>b===name).length,1)
  assert.ok(pkg.dependencies[name].includes(manifest.artifact))
  const dir = realpathSync(join(run.profile,'node_modules',name))
  assert.ok(dir.startsWith(run.profile+sep))
  assert.equal(read(join(dir,'package.json')).version,manifest.version)
  assert.equal(hash(archive),manifest.sha256)
  assert.deepEqual(verifyTree(dir),manifest.files)
  console.log('manager',manifest.version,manifest.files.length,'installed hashes match')
}

// Serialized into an isolated Chrome page. Only synthetic IDs leave the page.
async function observe(expected) {
  const button = re => [...document.querySelectorAll('button')].find(b=>b.offsetWidth && re.test(b.innerText.trim()))
  button(/^(我知道了|知道了|继续|Got it|Continue)$/)?.click()
  const entry = button(/^(Groups|群组)$/)
  const panel = document.querySelector('.dsg-panel')
  const post = body => fetch('/dsh-groups/v04',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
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

async function phase(run,state) {
  const file = name => join(run.home,name)
  for (const name of ['stop','working','reply']) rmSync(file(name),{force:true})
  await web(run,async send=>{
    let result
    for (let i=0;i<60 && !result;i++) {
      await delay(500)
      const response = await send('Runtime.evaluate',{awaitPromise:true,returnByValue:true,
        expression:'('+observe+')('+JSON.stringify(state.saved??null)+')'})
      assert.ok(!response.exceptionDetails)
      result = response.result.value
    }
    assert.ok(result,'Groups panel timeout')
    const {instance,...saved} = result
    assert.ok(instance && instance!==state.instance && saved.group && saved.admin && saved.revision,JSON.stringify(result))
    assert.ok(saved.message && saved.body==='offline test' && saved.queue===1,JSON.stringify(result))
    console.log('public message and one delivery verified')
    assert.deepEqual([saved.status,saved.ready,saved.count,saved.state,saved.role],[200,'ready',1,'active','admin'])
    if (state.saved) assert.deepEqual(saved,state.saved)
    console.log('Groups panel, POST 200 ready, new Host,',state.saved?'same group, revision and admin':'empty then created active group and admin')
    state.saved = saved
    state.instance = instance
    write(file('request.tmp'),{admin:state.saved.admin})
    renameSync(file('request.tmp'),file('request'))
    for (let i=0;i<100 && !existsSync(file('reply'));i++) await delay(100)
    const reply = read(file('reply'))
    assert.ok(!reply.error,reply.error)
    assert.equal(reply.handle,true)
    assert.equal(reply.tools.length,8)
    assert.equal(new Set(reply.tools).size,reply.tools.length)
    console.log('admin handle',reply.handle,'group tools',reply.tools.length)
  })
}

function stopped(run,state) {
  const db = new DatabaseSync(join(run.profile,'groups-v04','store','host.sqlite'),{readOnly:true})
  try {
    const rows = db.prepare("SELECT value FROM records WHERE bucket='messaging.inbox'").all().map(r=>JSON.parse(r.value))
    assert.equal(rows.length,1)
    assert.equal(rows[0].recipient.sessionId,state.saved.admin)
    assert.ok(rows[0].deliveryId)
    state.delivery ??= rows[0].deliveryId
    assert.equal(rows[0].deliveryId,state.delivery)
    console.log('stopped SQLite, same delivery,',rows[0].status)
  } finally { db.close() }
}

async function exercise() {
  const home = scratch()
  try {
    const run = isolated(home)
    run.env.M73 = '1'
    console.log('clean install',relative(root,home))
    const settings = join(run.profile,'groups-host.json')
    const state = {}
    add(run,current.archive)
    verify(run)
    add(run,external)
    verify(run)
    write(settings,config)
    await phase(run,state)
    stopped(run,state)
    const directory = join(run.profile,'groups-v04')
    const key = join(directory,'identity-v1.pk8')
    const before = hash(key)
    assert.deepEqual(read(join(directory,'clean-install.json')),{format:'groups-fresh-v1',version:'0.4.0'})
    write(settings,{...config,provision:false})
    const pin = hash(settings)
    await phase(run,state)
    stopped(run,state)
    verify(run)
    assert.equal(hash(settings),pin)
    assert.equal(hash(key),before)
    console.log('policy and key preserved, provisioning off')
  } finally {
    rmSync(home,{recursive:true,force:true,maxRetries:10,retryDelay:300})
    assert.ok(!existsSync(home))
    console.log('isolated home removed')
  }
}

await exercise()
