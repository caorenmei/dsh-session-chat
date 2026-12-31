import * as fs from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'

const hash = value => createHash('sha256').update(value).digest('hex')
const failure = code => ({ ok: false, code })

// One isolated profile, one group. No model argument selects a session or root.
export async function setup(ctx, src, profile, workspace, admin, member, log) {
  const load = file => import(pathToFileURL(resolve(src, file)))
  const { ProbeHost } = await load('../host.mjs')
  const { Target, bindingFile, requireFact } = await load('../files.mjs')
  const { is, sameLocation } = await load('../../../../packages/contracts/index.js')
  const host = new ProbeHost()
  const wd = ctx.workingDirectory
  const files = ctx.fs
  const groupId = 'g'
  const base = pathToFileURL(profile + '/').href
  const live = agent => agent?.session?.id && ctx.agents.get(agent.session.id) === agent &&
    ctx.baseUrl === base && ctx.workspaceRegistry.resolveBySession(agent.session.id)?.id === workspace.id

  async function facts(agent, signal, callId) {
    requireFact(live(agent), 'unowned')
    const { session } = agent
    const { session: header } = await ctx.sessionQuery.readSession(session.id)
    requireFact(header.id === session.id && header.agentPreset === 'standard' &&
      header.cwd && header.cwd === session.header.cwd, 'header')
    const remote = wd.host(session)
    const cwd = wd.get(session)
    const status = ctx.workspaceRegistry.archivedSessionIds.includes(session.id) ? 'archived' : 'live'
    log('owner', { callId, sessionId: session.id, headerId: header.id, original: header.cwd,
      workspace: workspace.id, base: ctx.baseUrl, status, cwd, remote: remote ?? null })
    // rc.2 documents undefined as local. Any selected host needs a separate provider.
    requireFact(remote === undefined, 'unsupported host')
    const target = await files.resolve(cwd, { signal })
    requireFact((await files.stat(target, signal))?.type === 'directory', 'missing directory')
    const path = files.processPath(target)
    const stat = fs.lstatSync(path, { bigint: true })
    requireFact(stat.isDirectory() && fs.realpathSync.native(path) === path, 'alias')
    const location = { executionHostId: 'local-' + hash(base),
      directoryId: hash(JSON.stringify([path, String(stat.dev), String(stat.ino)])) }
    log('scope', { callId, sessionId: session.id, path, dev: String(stat.dev), ino: String(stat.ino), location })
    return { path, location, status, session, agent, cwd }
  }

  // Bootstrap only. The fixture signs and publishes before registering the tool.
  const seed = await facts(ctx.agents.get(admin), AbortSignal.timeout(5000), 'seed')
  const other = await facts(ctx.agents.get(member), AbortSignal.timeout(5000), 'seed')
  requireFact(sameLocation(seed.location, other.location), 'seed mismatch')
  const root = join(seed.path, '.dsh', 'groups')
  fs.mkdirSync(root, { recursive: true })
  const disk = new Target(root, seed.location)
  host.targets.set(root, disk)
  for (const fact of [seed, other]) host.sessions.set(fact.session.id, { handle: root, status: fact.status })
  host.create(groupId, admin, [member])
  log('seed', { root, admin, member, location: seed.location })

  // Bridge the asynchronous DSH file service to the synchronous signature verifier.
  // Only fetch the single fixture group, the admin and the current caller.
  async function snapshot(id, signal, callId) {
    disk.check()
    const directory = await files.resolve(root, { signal })
    requireFact(files.processPath(directory) === root, 'redirected root')
    const bytes = new Map()
    for (const file of new Set(['group.json', 'roster.json', 'discovery.json', 'tombstone.json',
      bindingFile(admin), bindingFile(id)])) {
      const path = disk.path(groupId, file)
      const target = await files.resolve(path, { signal })
      requireFact(files.contains(directory, target) && files.processPath(target) === path, 'redirected file')
      const info = await files.stat(target, signal)
      if (!info) continue
      requireFact(info.type === 'file' && fs.lstatSync(path).nlink === 1, 'unsafe file')
      bytes.set(file, Buffer.from(await files.readBytes(target, signal, 65536)))
    }
    log('snapshot', { callId, root, files: [...bytes.keys()] })
    return { location: seed.location, check: () => disk.check(),
      read: (group, file) => group === groupId ? bytes.get(file) : undefined }
  }

  return async function check(args, exec) {
    const agent = exec?.agent
    if (!live(agent)) return failure('CALLER_UNAVAILABLE')
    if (!is('SelfCheckInput', args)) return failure('INVALID_INPUT')
    const { signal, callId, host: selected } = exec
    const sessionId = agent.session.id
    try {
      const local = await facts(agent, signal, callId)
      requireFact(selected === undefined && sameLocation(local.location, seed.location), 'scope mismatch')
      const owner = await facts(ctx.agents.get(admin), signal, callId)
      requireFact(sameLocation(owner.location, seed.location), 'admin moved')
      const caller = { kind: 'session', sessionId, location: local.location }
      requireFact(is('ToolInvocation', { name: 'group_self_check', caller, args }), 'invalid caller')
      if (args.groupId && args.groupId !== groupId) return failure('FORBIDDEN')
      const view = await snapshot(sessionId, signal, callId)
      for (const f of [owner, local]) {
        requireFact(live(f.agent) && wd.get(f.session) === f.cwd && wd.host(f.session) === undefined, 'changed')
        host.sessions.set(f.session.id, { handle: root, status: f.status })
      }
      host.targets.set(root, view)
      const identity = host.identity(caller, view, groupId)
      return { ok: true, value: [{ groupId, identity }] }
    } catch (e) {
      log('denied', { callId, error: e.message })
      return failure('UNVERIFIED')
    }
  }
}
