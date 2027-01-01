import { planning, retryWarnings, turnReader } from './workflows.js'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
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

const marker = JSON.stringify({format:'groups-fresh-v1',version:'0.4.0'})

// Desktop's host process has no DSH_INSTALL_DIR. Its argv[1] lives under
// @deepseek-ai/dsh-desktop-host/lib, a sibling of the bundled @deepseek-ai/dsh.
export function runtimeDirectory(env = process.env, argv = process.argv) {
  if (env.DSH_INSTALL_DIR) return env.DSH_INSTALL_DIR
  if (typeof argv[1] === 'string') {
    const candidate = resolve(dirname(argv[1]), '../../dsh')
    try {
      if (JSON.parse(readFileSync(join(candidate,'package.json'),'utf8')).name === '@deepseek-ai/dsh')
        return candidate
    } catch {}
  }
  throw Error('DSH installation unavailable')
}

function prepareDirectory(dataDir: string,provision: unknown) {
  const fresh = !lstatSync(dataDir,{throwIfNoEntry:false})
  if (fresh) {
    check(provision === true,'Groups key provisioning disabled')
    mkdirSync(dataDir,{mode:0o700})
  }
  const path = join(dataDir,'clean-install.json')
  try {
    check(lstatSync(dataDir).isDirectory() && realpathSync.native(dataDir) === dataDir)
    if (fresh) writeFileSync(path,marker,{flag:'wx',mode:0o600,flush:true})
    const stat = lstatSync(path)
    check(stat.isFile() && stat.nlink === 1 && stat.size === marker.length &&
      realpathSync.native(path) === path && readFileSync(path,'utf8') === marker)
    // openStore treats an absent store directory as permission to create a database.
    if (!fresh) check(lstatSync(join(dataDir,'store')).isDirectory())
  } catch {
    throw Error('unsupported_store')
  }
  return fresh
}

interface Bootstrap {
  signal: AbortSignal
  resolveStandardPreset(): Promise<unknown>
  stop(): void
}

export async function initialize(ctx,bootstrap: Bootstrap) {
  const { signal } = bootstrap
  const profile = fileURLToPath(ctx.baseUrl)
  const profileId = digest(ctx.baseUrl)
  const dataDir = join(profile,'groups-v04')
  const config = JSON.parse(readFileSync(join(profile,'groups-host.json'),'utf8'))
  check(is('BudgetPolicy',config.policy),'Groups requires a Host budget policy')
  const installDir = runtimeDirectory()
  const sdk = (name: string) => import(pathToFileURL(resolve(installDir,'..',name,'lib/index.js')).href)
  const [{ installModelSelection }, { defineTool }] = await Promise.all([sdk('dsh-agent'),sdk('dsh-tools')])
  await bootstrap.resolveStandardPreset()
  signal.throwIfAborted()
  const registry = ctx.workspaceRegistry
  function workspacePaths(): string[] {
    return registry.list().flatMap(w => [
      registry.environments.mainDirectory(w.defaultEnvironmentId),
      ...w.getSessionHeaders().flatMap(h => [h.cwd,ctx.agents.get(h.id)?.session]
        .map(v => typeof v === 'string' ? v : v && ctx.workingDirectory.get(v)).filter(Boolean))
    ])
  }
  // Desktop starts in the profile. Only registered workspace/session paths are custody boundaries.
  for (const path of workspacePaths()) {
    const diff = relative(realpathSync.native(path),dataDir)
    check(isAbsolute(diff) || diff === '..' || diff.startsWith('..'+sep),'unsafe_directory')
  }
  const fresh = prepareDirectory(dataDir,config.provision)
  const store = openStore(dataDir)
  let lifecycle, closing: Promise<void> | undefined, tail: Promise<unknown> = Promise.resolve()
  const close = () => closing ??= (async () => {
    await tail
    try {
      if (lifecycle) await lifecycle.close().catch(() => lifecycle.close())
    } finally { await store.close() }
  })()
  signal.addEventListener('abort',() => close().catch(() => console.error('Groups cleanup failed')),{once:true})
  ctx.effect(() => () => { bootstrap.stop(); return close() })
  try {
    const ports = local(ctx,profileId,store,createDshPort(ctx,installModelSelection),signal)
    const custody = () => ({dataDir,workspaces:[...new Set(workspacePaths())]})
    if (fresh) {
      const pin = provisionKey(custody())
      await store.transaction(tx => tx.insert('integration.keys',profileId,pin))
    }
    const pin = await store.transaction(tx => tx.get('integration.keys',profileId))
    signal.throwIfAborted()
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
    lifecycle = createLifecycle({...ports,sessionCaller:ports.identityCaller, cleanGroupMemory:createMemoryCleanup(ports)})
    const restored = await lifecycle.start()
    signal.throwIfAborted()
    console.info('Groups restored administrators',restored.filter(r => r.held).length)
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
    function run<T>(task: () => Promise<T>) {
      const result = tail.then(async () => {
        signal.throwIfAborted()
        const value = await task()
        signal.throwIfAborted()
        return value
      })
      tail = result.catch(() => {})
      return result
    }
    const service = { instance:randomUUID(), turn, warnings, run, ports, owner, memory, lifecycle, store, api }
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
