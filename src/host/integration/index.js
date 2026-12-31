import { planning, retryWarnings, turnReader } from './workflows.js'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { is, sameLocation } from '../../../packages/contracts/index.js'
import { openStore } from '../store/index.js'
import { loadKey, provisionKey } from '../identity/index.js'
import { check, digest } from '../identity/keys.js'
import { createDshPort } from '../runtime/index.js'
import { createLifecycle } from '../lifecycle/index.js'
import { createMemory, createMemoryCleanup } from '../memory/index.js'
import { createDispatch } from '../dispatch/index.js'
import { sessionPorts } from '../tools/index.js'
import { local } from './local.js'
import { route } from './ui.js'
import { drain, register, transport } from './work.js'

export async function initialize(ctx,bootstrap) {
  const { signal } = bootstrap
  const profile = fileURLToPath(ctx.baseUrl)
  const profileId = digest(ctx.baseUrl)
  const dataDir = join(profile,'groups-v04')
  const config = JSON.parse(readFileSync(join(profile,'groups-host.json'),'utf8'))
  check(is('BudgetPolicy',config.policy),'Groups requires a Host budget policy')
  const sdk = name => import(pathToFileURL(resolve(process.env.DSH_INSTALL_DIR,'..',name,'lib/index.js')))
  const [{ installModelSelection }, { defineTool }] = await Promise.all([sdk('dsh-agent'),sdk('dsh-tools')])
  await bootstrap.resolveStandardPreset()
  signal.throwIfAborted()
  const registry = ctx.workspaceRegistry
  function workspacePaths() {
    return registry.list().flatMap(w => [
      registry.environments.mainDirectory(w.defaultEnvironmentId),
      ...w.getSessionHeaders().flatMap(h => [h.cwd,ctx.agents.get(h.id)?.session]
        .map(v => typeof v === 'string' ? v : v && ctx.workingDirectory.get(v)).filter(Boolean))
    ])
  }
  for (const path of [process.cwd(),...workspacePaths()]) {
    const diff = relative(realpathSync.native(path),dataDir)
    check(isAbsolute(diff) || diff === '..' || diff.startsWith('..'+sep),'unsafe_directory')
  }
  const fresh = !existsSync(dataDir)
  if (fresh) {
    check(config.provision === true,'Groups key provisioning disabled')
    mkdirSync(dataDir,{mode:0o700})
  }
  check(realpathSync.native(dataDir) === dataDir)
  const store = openStore(dataDir)
  let lifecycle, closing, tail = Promise.resolve()
  const close = () => closing ??= (async () => {
    await tail
    if (lifecycle) await lifecycle.close().catch(() => lifecycle.close())
    await store.close()
  })()
  signal.addEventListener('abort',() => close().catch(() => console.error('Groups cleanup failed')),{once:true})
  ctx.effect(() => close)
  try {
    const ports = local(ctx,profileId,store,createDshPort(ctx,installModelSelection),signal)
    const custody = () => ({dataDir,workspaces:[...new Set(workspacePaths())]})
    if (fresh) {
      const pin = provisionKey(custody())
      await store.transaction(tx => tx.insert('integration.keys',profileId,pin))
    }
    const pin = await store.transaction(tx => tx.get('integration.keys',profileId))
    const key = () => loadKey(custody(),pin)
    key()
    const owner = Object.freeze({})
    const sessions = sessionPorts({ ...ports, profileId, signal, key, caller:ports.sessionCaller,
      store:{
        read:async id => (await lifecycle.snapshot(id))?.record ?? null,
        associated:(id,location) => store.transaction(tx => tx.scan('lifecycle.groups')
          .filter(({value:{record:r}}) => r.entries.some(b => b.sessionId === id || sameLocation(location,b.location)) ||
            r.revoked.some(b => b.sessionId === id)).map(r => r.id))
      }
    })
    Object.assign(ports,{profileId,signal,store,key,
      caller:exec => exec === owner ? {kind:'owner'} : sessions.caller(exec),
      async targetExec(id) {
        check(ctx.workspaceRegistry.resolveBySession(id)?.id)
        if (!ctx.agents.get(id)) await ctx.sessionController.resolveAgent(id)
        const exec = {agent:ctx.agents.get(id)}
        check(ports.sessionCaller(exec) === id)
        return exec
      }
    })
    lifecycle = createLifecycle({...ports, cleanGroupMemory:createMemoryCleanup(ports)})
    const restored = await lifecycle.start()
    signal.throwIfAborted()
    console.info('Groups restored administrators',restored.filter(r => r.held).length)
    // Ordinary loads must follow exclusive recovery of every retained admin.
    const rows = await store.transaction(tx => tx.scan('lifecycle.groups'))
    for (const {value:{record}} of rows) {
      if (record.state === 'deleted') continue
      for (const {role,sessionId} of record.entries) {
        if (role !== 'member' || registry.archivedSessionIds.includes(sessionId)) continue
        signal.throwIfAborted()
        try { await ports.targetExec(sessionId) } catch { console.warn('Groups member unavailable') }
      }
    }
    const query = sessions.identity.query
    sessions.identity.query = async (exec,id) => {
      const identity = await query(exec,id)
      return is('EffectiveMember',identity) ? lifecycle.identity.query(exec,id) : identity
    }
    const memory = createMemory({...ports,lifecycle})
    const turn = turnReader(ctx,store,ports.sessionCaller)
    const warnings = retryWarnings(owner)
    const api = createDispatch({...ports,lifecycle,policy:config.policy,id:randomUUID,now:Date.now,
      ...planning(config.planner,() => ctx.get('groupPlanner'),signal),
      trigger:turn, warningShown:warnings.warningShown,
      transport:transport(ctx,signal)})
    function run(task) {
      const result = tail.then(() => { signal.throwIfAborted(); return task() })
      tail = result.catch(() => {})
      return result
    }
    const service = { turn, warnings, run, ports, owner, memory, lifecycle, store, api }
    register(ctx,defineTool,service,sessions)
    await run(async () => {
      const {failures} = await drain(service,true)
      if (failures.length) console.warn('Groups unresolved startup hints',failures.length)
    })
    signal.throwIfAborted()
    ctx.effect(() => route(ctx,service))
  } catch (error) {
    await close()
    throw error
  }
}
