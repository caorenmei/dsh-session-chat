import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,linkSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,
  realpathSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {assemble} from '../../src/bootstrap/assemble.js'
import {initialize,runtimeDirectory} from '../../src/host/integration/index.js'
import {openStore} from '../../src/host/store/index.js'
import {policy} from '../host/dispatch/fixture.js'

function fixture(t) {
  const base=process.cwd(), prior=process.env.DSH_INSTALL_DIR
  mkdirSync('.tmp',{recursive:true})
  const root=realpathSync.native(mkdtempSync(resolve('.tmp/e4-start-')))
  const profile=join(root,'profile'), dataDir=join(profile,'groups-v04')
  mkdirSync(profile)
  mkdirSync(join(root,'work'))
  writeFileSync(join(profile,'groups-host.json'),JSON.stringify({policy,provision:true}))
  // Only the public SDK factories and Cordis registry are doubles here.
  for(const [name,source] of [['dsh-agent','export function installModelSelection(){}'],
    ['dsh-tools','export const defineTool = x => x']]) {
    mkdirSync(join(root,name,'lib'),{recursive:true})
    writeFileSync(join(root,name,'lib/index.js'),source)
  }
  process.env.DSH_INSTALL_DIR=join(root,'dsh')
  process.chdir(profile)
  t.after(()=>{
    process.chdir(base)
    rmSync(root,{recursive:true,force:true})
    if(prior===undefined) delete process.env.DSH_INSTALL_DIR
    else process.env.DSH_INSTALL_DIR=prior
  })
  const stops=[], tools=new Map(), routes=new Set()
  const ctx={baseUrl:pathToFileURL(profile).href,agents:new Map(),
    workspaceRegistry:{list:()=>[{getSessionHeaders:()=>[]}],environments:{mainDirectory:()=>join(root,'work')}},agentPresets:{resolve:id=>({id})},
    tools:{register(tool){tools.set(tool.name,tool);ctx.effect(()=>()=>tools.delete(tool.name))}},
    webServer:{register(route){routes.add(route);return ()=>routes.delete(route)}},
    effect(start){stops.push(start())}}
  async function dispose(){
    await Promise.all(stops.splice(0).reverse().map(fn=>fn()))
    assert.equal(routes.size,0)
    assert.equal(tools.size,0)
  }
  return {ctx,dispose,tools,routes,profile,dataDir,marker:join(dataDir,'clean-install.json')}
}

test('unload after Host registration but before ready drains SQLite, route and scoped registrations',async t=>{
  const {ctx,dispose,tools,routes,dataDir}=fixture(t)
  const entered=Promise.withResolvers(), pending=Promise.withResolvers()
  const startup=assemble(ctx,[initialize,(_,state)=>{entered.resolve(state);return pending.promise}])
  const state=await Promise.race([entered.promise,startup])
  assert.equal(state.phase,'starting')
  assert.throws(()=>openStore(dataDir))
  assert.equal(routes.size,1)
  assert.equal(tools.size,8)
  const old=tools.get('group_self_check')
  await dispose()
  pending.resolve()
  await assert.rejects(startup,{name:'AbortError'})
  assert.equal(state.phase,'disposed')
  await assert.rejects(old.execute({},{}),{name:'AbortError'})
  const store=openStore(dataDir)
  assert.equal(await store.transaction(tx=>tx.scan('integration.keys').length),1)
  await store.close()
  const next=await assemble(ctx,[initialize])
  assert.equal(next.phase,'ready')
  assert.equal(routes.size,1)
  assert.equal(tools.size,8)
  await dispose()
})

const expected='{"format":"groups-fresh-v1","version":"0.4.0"}'

test('Desktop runtime directory is resolved from host argv when DSH_INSTALL_DIR is absent',t=>{
  const root=mkdtempSync(resolve('.tmp/install-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const host=join(root,'node_modules','@deepseek-ai','dsh-desktop-host','lib','index.js')
  const bundled=join(root,'node_modules','@deepseek-ai','dsh')
  mkdirSync(join(root,'node_modules','@deepseek-ai','dsh-desktop-host','lib'),{recursive:true})
  mkdirSync(bundled,{recursive:true})
  writeFileSync(join(bundled,'package.json'),JSON.stringify({name:'@deepseek-ai/dsh',version:'0.4.0-rc.2'}))
  const argv=[process.execPath,host]
  assert.equal(runtimeDirectory({},argv),resolve(bundled))
  assert.equal(runtimeDirectory({DSH_INSTALL_DIR:'C:/custom'},argv),'C:/custom')
  assert.throws(()=>runtimeDirectory({},[process.execPath,join(root,'other','lib','index.js')]),
    /DSH installation unavailable/)
})

test('Desktop profile cwd permits fresh install and both restart settings without replacing keys',async t=>{
  const {ctx,dispose,profile,dataDir,marker}=fixture(t)
  const start=()=>assemble(ctx,[initialize])
  const configure=provision=>writeFileSync(join(profile,'groups-host.json'),JSON.stringify({policy,provision}))
  configure(false)
  await assert.rejects(start(),/provisioning disabled/)
  assert.equal(existsSync(dataDir),false)
  await dispose()
  configure(true)
  assert.equal((await start()).phase,'ready')
  await dispose()
  assert.equal(readFileSync(marker,'utf8'),expected)
  assert.ok(lstatSync(marker).isFile())
  if(process.platform!=='win32') assert.equal(lstatSync(marker).mode & 0o777,0o600)
  const key=join(dataDir,'identity-v1.pk8')
  const original=readFileSync(key)
  assert.ok(existsSync(join(dataDir,'store','host.sqlite')))
  const store=openStore(dataDir)
  await store.transaction(tx=>tx.insert('test','persist',42))
  await store.close()
  for(const flag of [false,true]) {
    configure(flag)
    assert.equal((await start()).phase,'ready')
    await dispose()
    assert.deepEqual(readFileSync(key),original)
    const reopened=openStore(dataDir)
    assert.equal(await reopened.transaction(tx=>tx.get('test','persist')),42)
    await reopened.close()
  }
  renameSync(key,key+'.saved')
  await assert.rejects(start(),/missing_key/)
  assert.equal(existsSync(key),false)
  await dispose()
})

test('registered workspace containing data directory is unsafe even when cwd is the profile',async t=>{
  const {ctx,profile,dataDir,dispose}=fixture(t)
  ctx.workspaceRegistry.environments.mainDirectory=()=>profile
  await assert.rejects(assemble(ctx,[initialize]),/unsafe_directory/)
  assert.equal(existsSync(dataDir),false)
  await dispose()
})

test('unmarked directories and unknown markers are rejected before SQLite access',async t=>{
  const {ctx,dataDir,marker,dispose}=fixture(t)
  mkdirSync(dataDir,{mode:0o700})
  async function reject() {
    await assert.rejects(assemble(ctx,[initialize]),/unsupported_store/)
    await dispose()
  }
  await reject()
  assert.deepEqual(readdirSync(dataDir),[])
  writeFileSync(marker,expected)
  await reject()
  assert.deepEqual(readdirSync(dataDir),['clean-install.json'])
  rmSync(marker)
  const store=openStore(dataDir)
  await store.transaction(tx=>tx.insert('messaging.inbox','legacy',{status:'claimed',recipient:{sessionId:'old'}}))
  await store.close()
  const hashes=()=>readdirSync(dataDir,{recursive:true}).sort().map(name=>{
    const path=join(dataDir,name)
    return [name,lstatSync(path).isFile()?createHash('sha256').update(readFileSync(path)).digest('hex'):null]
  })
  for(const content of [null,'{',expected.replace('v1','v2'),expected.replace('0.4.0','0.3.0'),expected+' ']) {
    if(content!==null) writeFileSync(marker,content)
    const before=hashes()
    await reject()
    assert.deepEqual(hashes(),before)
  }
  rmSync(marker)
  writeFileSync(marker+'.other',expected)
  linkSync(marker+'.other',marker)
  await reject()
  rmSync(marker)
  mkdirSync(marker)
  await reject()
})

test('a linked data directory cannot redirect startup to a valid store',async t=>{
  const {ctx,dataDir,dispose}=fixture(t)
  await assemble(ctx,[initialize])
  await dispose()
  renameSync(dataDir,dataDir+'.other')
  symlinkSync(dataDir+'.other',dataDir,'junction')
  await assert.rejects(assemble(ctx,[initialize]),/unsupported_store/)
  await dispose()
})

test('a symlink to valid marker bytes cannot authorize storage',async t=>{
  const {ctx,dataDir,marker,dispose}=fixture(t)
  await assemble(ctx,[initialize])
  await dispose()
  renameSync(marker,marker+'.other')
  try { symlinkSync(marker+'.other',marker,'file') }
  catch(e) { if(e.code==='EPERM') return t.skip('file symlinks unavailable'); throw e }
  await assert.rejects(assemble(ctx,[initialize]),/unsupported_store/)
  await dispose()
})
