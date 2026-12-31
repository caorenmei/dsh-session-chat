import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,realpathSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {assemble} from '../../src/bootstrap/assemble.js'
import {initialize} from '../../src/host/integration/index.js'
import {openStore} from '../../src/host/store/index.js'
import {policy} from '../host/dispatch/fixture.js'

test('unload after Host registration but before ready drains SQLite, route and scoped registrations',async t=>{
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
  process.chdir(join(root,'work'))
  t.after(()=>{
    process.chdir(base)
    if(prior===undefined) delete process.env.DSH_INSTALL_DIR
    else process.env.DSH_INSTALL_DIR=prior
  })
  const stops=[], tools=new Map(), routes=new Set()
  const ctx={baseUrl:pathToFileURL(profile).href,agents:new Map(),
    workspaceRegistry:{list:()=>[]},agentPresets:{resolve:id=>({id})},
    tools:{register(tool){tools.set(tool.name,tool);ctx.effect(()=>()=>tools.delete(tool.name))}},
    webServer:{register(route){routes.add(route);return ()=>routes.delete(route)}},
    effect(start){stops.push(start())}}
  async function dispose(){
    await Promise.all(stops.splice(0).reverse().map(fn=>fn()))
    assert.equal(routes.size,0)
    assert.equal(tools.size,0)
  }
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
