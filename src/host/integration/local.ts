import { lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { sameLocation } from '../../../packages/contracts/index.js'
import type { Locator } from '../../../packages/contracts/index.js'
import type { RuntimePort } from '../runtime/dsh.js'
import { dshCaller, dshResolver, nativeLocation } from '../identity/index.js'
import { check, digest } from '../identity/keys.js'

// Only registered native directories. Registration survives the loss of an admin.
interface SessionHeader { id: string; createdAt: number; cwd: string }
interface Witness { id: string; stable(): boolean }

export function local(ctx, profileId: string, store, runtime: RuntimePort, signal: AbortSignal) {
  const { workspaceRegistry: registry, workingDirectory: wd, fs } = ctx
  const baseUrl = ctx.baseUrl
  const hostId = 'local-' + profileId
  const roots = () => registry.list().map(w => ({
    id: w.id, path: registry.environments.mainDirectory(w.defaultEnvironmentId)
  }))
  function cwd(locator: Locator) {
    for (const { path } of roots()) {
      try { if (sameLocation(nativeLocation(hostId, path), locator)) return path } catch {}
    }
    throw Error('unreachable')
  }
  const timeout = () => AbortSignal.any([signal, AbortSignal.timeout(5000)])
  async function directory(path: string) {
    const abort = timeout()
    const root = await fs.resolve(path, { signal: abort })
    check(fs.processPath(root) === path && realpathSync.native(path) === path &&
      (await fs.stat(root, abort))?.type === 'directory', 'unreachable')
    return root
  }
  const sessionCaller = dshCaller(ctx, baseUrl)
  // Private read capabilities, never accepted by session tools or targetExec.
  const readers = new WeakMap<object, SessionHeader>()
  function reader(header: SessionHeader) {
    const token = Object.freeze({})
    readers.set(token,header)
    return token
  }
  async function inspectHeader(id: string, expected?: SessionHeader) {
    const workspace = registry.resolveBySession(id)
    check(ctx.baseUrl === baseUrl && workspace?.id && workspace.sessionIds.includes(id),'session_unknown')
    const lease = await ctx.sessionQuery.observeSession(id,{signal:timeout()})
    try {
      const {header,projections} = lease
      check(header.id === id && header.agentPreset === 'standard' && (!expected ||
        header.createdAt === expected.createdAt && header.cwd === expected.cwd),'session_unknown')
      const values = projections?.values
      // DSH projects explicit null for local. Missing projection is not local.
      check(values?.workingDirectoryHost === null && values.workingDirectory,'unreachable')
      const path = values.workingDirectory
      const matches = await registry.findByMainDirectory(path)
      check(matches.length === 1 && matches[0].id === workspace.id,'location_mismatch')
      await directory(path)
      const location = nativeLocation(hostId,path)
      const agent = ctx.agents.get(id)
      const status = archived(id) ? 'archived' : 'live'
      const stable = () => ctx.baseUrl === baseUrl && registry.resolveBySession(id)?.id === workspace.id &&
        ctx.agents.get(id) === agent && (!agent || wd.host(agent.session) === undefined &&
          wd.get(agent.session) === path && agent.session.header.createdAt === header.createdAt) &&
        archived(id) === (status === 'archived') && cwd(location) === path
      check(stable(),'session_unknown')
      witnesses?.push({id,stable})
      return {profileId,sessionId:id,owned:true,status,location}
    } finally { lease[Symbol.dispose]() }
  }
  const deleted = id => store.transaction(tx => tx.get('integration.deleted', id))
  const archived = id => registry.archivedSessionIds.includes(id)
  let witnesses: Witness[] | undefined
  const resolver = dshResolver(ctx, {
    profileId, baseUrl,
    async inspect(id) {
      const common = { profileId, sessionId: id, owned: true }
      if (await deleted(id)) {
        check(await runtime.read(id) === 'missing')
        return { ...common, status: 'absent' }
      }
      const { session } = await ctx.sessionQuery.readSession(id)
      check(session.id === id && session.cwd && session.cwd === ctx.agents.get(id)?.session.header.cwd)
      return { ...common, agentPreset: session.agentPreset, status: archived(id) ? 'archived' : 'live' }
    },
    async locate({ host, cwd: path, exec }) {
      check(host === undefined && exec?.host === undefined, 'unreachable')
      await directory(path)
      const location = nativeLocation(hostId, path)
      check(cwd(location) === path)
      return location
    }
  })
  async function resolve(id, exec) {
    const agent = ctx.agents.get(id)
    const header = readers.get(exec)
    if (header) {
      check(header.id === id,'session_unknown')
      return inspectHeader(id,header)
    }
    if (!exec && !agent && !await deleted(id)) return inspectHeader(id)
    const fact = await resolver(id, exec)
    if (fact.status !== 'absent') {
      const path = cwd(fact.location)
      const stable = () => ctx.agents.get(id) === agent && registry.resolveBySession(id)?.id &&
        wd.host(agent.session) === undefined && wd.get(agent.session) === path &&
        archived(id) === (fact.status === 'archived') && sameLocation(nativeLocation(hostId,path), fact.location)
      check(stable())
      witnesses?.push({ id, stable })
    }
    return fact
  }

  async function files(location: Locator, policy?: {binding?: {sessionId: string}}) {
    const path = cwd(location)
    const root = await directory(path)
    async function target(name?: string) {
      check(!name || /^g-[a-f0-9]+\/(?:(?:group|roster|discovery|tombstone|b-[a-f0-9]+)\.json|group\.md|members\/[a-f0-9]+\.md)$/.test(name))
      const abort = timeout()
      let full = path
      for (const part of ['.dsh','groups',...(name ? name.split('/') : [])]) {
        full = join(full,part)
        const stat = lstatSync(full,{throwIfNoEntry:false})
        if (stat) check(!stat.isSymbolicLink() && realpathSync.native(full) === full &&
          (stat.isDirectory() || stat.isFile() && stat.nlink === 1))
      }
      const file = await fs.resolve(full,{signal:abort})
      check(fs.contains(root,file) && fs.processPath(file) === full && cwd(location) === path)
      return { file, abort, info: await fs.stat(file,abort) }
    }
    async function snapshot(name: string) {
      const data = await target(name)
      const { file, info, abort } = data
      if (!info) return { ...data, bytes:null }
      check(info.type === 'file' && info.version !== undefined && info.size <= 4194304)
      const bytes = Buffer.from(await fs.readBytes(file,abort,4194304))
      check((await fs.stat(file,abort))?.version === info.version)
      return { ...data, bytes }
    }
    async function publish(name: string, content: Uint8Array | null, expected: string | null) {
      const { file, abort, info, bytes } = await snapshot(name)
      if ((bytes === null ? null : digest(bytes)) !== expected) return false
      const targetId = policy?.binding?.sessionId
      const targetAgent = targetId && ctx.agents.get(targetId)
      if (targetId) check(targetAgent?.id === targetId && wd.get(targetAgent.session) === path &&
        wd.host(targetAgent.session) === undefined && registry.resolveBySession(targetId)?.id)
      let sandbox
      const policies = (targetId || fs.sandboxMode !== undefined) && ctx.get('sandboxPolicy')
      if (fs.sandboxMode !== undefined || policies) {
        check(policies)
        const agents = targetAgent ? [targetAgent] : registry.list().flatMap(w => w.sessionIds).map(id => ctx.agents.get(id))
          .filter(a => a && wd.get(a.session) === path && wd.host(a.session) === undefined)
        const modes = agents.map(a => policies.resolve({session:a.session}))
        if (!modes.length) modes.push(policies.resolve())
        check(modes.every(p => p.mode === 'danger-full-access' || p.mode === 'workspace-write'))
        if (fs.sandboxMode === undefined) check(modes.every(p => p.mode === 'danger-full-access'))
        sandbox = modes.find(p => p.mode === 'workspace-write') ?? modes[0]
      }
      if (content === null) await fs.deleteFile(file,{version:info.version},abort,sandbox)
      else await fs.writeBytes(file,content,info ? {kind:'replaceIfVersion',version:info.version}
        : {kind:'createIfAbsent'},abort,sandbox)
      return true
    }
    return {
      location, profileId,
      async list() {
        const { file, info, abort } = await target()
        if (!info) return []
        check(info.type === 'directory')
        return (await fs.listDir(file,abort)).filter(e => e.type === 'directory').map(e => e.name)
      },
      read: async name => (await snapshot(name)).bytes,
      writeAtomic: publish, removeAtomic: (name,expected) => publish(name,null,expected)
    }
  }
  return {
    roots, files, cwd, resolve, sessionCaller, reader,
    identityCaller:exec => readers.get(exec)?.id ?? sessionCaller(exec),
    canonical(id) {
      const root = roots().find(w => w.id === id)
      check(root)
      return nativeLocation(hostId,root.path)
    },
    runtime: { ...runtime,
      async createOwnedAdmin(options) {
        const matches = await registry.findByMainDirectory(options.cwd)
        check(matches.length === 1)
        const [workspace] = matches
        const handle = await runtime.createOwnedAdmin(options)
        try {
          await workspace.attachSession(options.sessionId)
          return handle
        } catch (error) {
          await runtime.disposeOwned(handle)
          throw error
        }
      },
      async permanentlyDelete(id) {
        const ids = await runtime.permanentlyDelete(id)
        check(ids.includes(id))
        await store.transaction(tx => {
          for (const gone of ids) tx.insert('integration.deleted',gone,true)
        })
        // Admin deletion always runs inside the lifecycle fence.
        witnesses = witnesses!.filter(w => !ids.includes(w.id))
        return ids
      }
    },
    async fence(work) {
      check(!witnesses)
      witnesses = []
      try {
        return await work(() => !signal.aborted && ctx.baseUrl === baseUrl && !!witnesses && witnesses.every(w => w.stable()))
      } finally { witnesses = undefined }
    }
  }
}
