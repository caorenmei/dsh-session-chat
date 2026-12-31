import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve, dirname } from 'node:path'
import { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync, lstatSync,
  readdirSync, unlinkSync, renameSync } from 'node:fs'
import { openStore } from '../../../src/host/store/index.js'
import { loadKey, nativeLocation, provisionKey } from '../../../src/host/identity/index.js'
import { digest } from '../../../src/host/identity/keys.js'
import { createLifecycle } from '../../../src/host/lifecycle/index.js'
import { createMemory, createMemoryCleanup } from '../../../src/host/memory/index.js'

export const owner = {}
export const id = '../m:组\\x'
export const groupId = '../g/组'
export const group = { groupId, kind: 'group' }
export const member = { groupId, kind: 'member' }
const hex = s => Buffer.from(s).toString('hex')
export const groupPath = 'g-' + hex(groupId) + '/group.md'
export const memberPath = 'g-' + hex(groupId) + '/members/' + hex(id) + '.md'

export async function fixture(t) {
  const tmp = resolve('.tmp')
  mkdirSync(tmp, { recursive: true })
  const root = mkdtempSync(join(tmp, 'v04-m33-'))
  const dir = name => {
    const path = join(root, name)
    mkdirSync(path, { mode: 0o700 })
    return path
  }
  const dataDir = dir('host')
  const local = dir('local')
  const remote = dir('remote')
  const config = { dataDir, workspaces: [local, remote] }
  const base = process.cwd()
  process.chdir(local)
  const f = {}
  t.after(async () => {
    try { if (f.store) await f.close() }
    finally {
      process.chdir(base)
      assert.ok(root.startsWith(join(tmp, 'v04-m33-')))
      rmSync(root, { recursive: true, force: true })
    }
  })

  const pin = provisionKey(config)
  const canonical = nativeLocation('local', local)
  const other = nativeLocation('remote', remote)
  const profileId = 'fixture'
  const sessions = new Map([[id, 'live'], ['guest', 'live']])
  const live = new Map()
  const actors = new Map()
  function actor(sessionId) {
    const exec = { agent: { session: { id: sessionId } } }
    actors.set(exec, sessionId)
    return exec
  }
  Object.assign(f, { canonical, sessions, m: actor(id), guest: actor('guest'), local: join(local, '.dsh/groups'),
    remote: join(remote, '.dsh/groups'), valid: true })
  for (const path of [f.local, f.remote]) mkdirSync(path, { recursive: true })
  const locationOf = sessionId => sessionId === id ? other : canonical
  function acquire({ sessionId }) {
    sessions.set(sessionId, 'live')
    const agent = { id: sessionId }
    live.set(sessionId, agent)
    return { agent }
  }
  const ports = {
    profileId, key: () => loadKey(config, pin), cwd: () => local, fence: task => task(() => f.valid),
    runtime: {
      read: s => ['live', 'archived'].includes(sessions.get(s)) ? 'present' : 'missing',
      live: s => live.get(s), createOwnedAdmin: acquire, resumeOwnedAdmin: acquire,
      disposeOwned: ({ agent }) => live.delete(agent.id),
      permanentlyDelete(s) { sessions.set(s, 'absent'); return [s] },
    },
    caller(exec) {
      if (exec === owner) return { kind: 'owner' }
      const sessionId = actors.get(exec)
      if (sessionId) return { kind: 'session', sessionId, location: locationOf(sessionId) }
    },
    sessionCaller: exec => actors.get(exec),
    resolve(sessionId) {
      const status = sessions.get(sessionId)
      return { sessionId, profileId, owned: true, status,
        ...(status === 'absent' ? {} : { location: locationOf(sessionId) }) }
    },
    files(location, policy) {
      if (policy) f.policy = policy
      const home = location.executionHostId === 'remote' ? f.remote : f.local
      assert.deepEqual(location, home === f.remote ? other : canonical)
      function safe(path) {
        assert.match(path, /^g-[a-f0-9]+\/(?:members\/)?[a-z0-9-]+\.(?:json|md)$/)
        let file = home
        for (const part of path.split('/')) {
          file = join(file, part)
          const stat = lstatSync(file, { throwIfNoEntry: false })
          if (stat?.isSymbolicLink() || stat?.isFile() && stat.nlink > 1) throw Error('REDIRECT')
        }
        return file
      }
      function read(path) {
        if (path.endsWith('.md') && f.denyRead) throw Error('SANDBOX')
        const file = safe(path)
        return lstatSync(file, { throwIfNoEntry: false }) ? readFileSync(file) : null
      }
      return {
        profileId: policy && f.wrongProfile ? 'other' : profileId,
        location, list: () => readdirSync(home), read,
        writeAtomic(path, bytes, expected) {
          if (path.endsWith('.md')) {
            if (f.denyWrite) throw Error('PERMISSION')
            f.beforeWrite?.()
          }
          const prior = read(path)
          if ((prior ? digest(prior) : null) !== expected) return false
          const file = safe(path)
          mkdirSync(dirname(file), { recursive: true })
          writeFileSync(file + '.stage', bytes)
          renameSync(file + '.stage', file)
          if (policy && f.interrupt) f.valid = false
          return true
        },
        removeAtomic(path, expected) {
          if (path.endsWith('.md') && f.failRemove) return false
          if (digest(read(path)) !== expected) return false
          unlinkSync(safe(path))
          return true
        },
      }
    },
  }
  f.open = async () => {
    ports.store = f.store = openStore(dataDir)
    ports.cleanGroupMemory = f.clean = createMemoryCleanup(ports)
    f.api = createLifecycle(ports)
    await f.api.start()
    f.service = createMemory({ ...ports, lifecycle: f.api, maxBytes: 32 })
  }
  f.close = async () => { await f.api.close(); await f.store.close() }
  await f.open()
  f.row = () => f.api.snapshot(groupId)
  f.cmd = async (action, fields) => {
    const result = await f.api.command(owner, { action, groupId, actor: 'owner', correlationId: randomUUID(),
      expectedRevision: (await f.row())?.revision ?? null,
      ...(['create', 'rebind'].includes(action) ? { mode: 'group', canonical } : {}), ...fields })
    f.revision = (await f.row()).revision
    if (['create', 'rebind'].includes(action)) f.admin = actor(result.sessionId)
    return result
  }
  f.read = (exec, slot, target) => f.service.read(exec, f.revision, slot, target)
  f.write = (exec, slot, body, expectedRevision = null) =>
    f.service.write(exec, f.revision, { ...slot, body, expectedRevision })
  f.correct = (slot, body, expectedRevision = null) =>
    f.service.correct(owner, f.revision, { ...slot, body, expectedRevision }, slot === member ? id : undefined)
  f.groupFile = join(f.local, groupPath)
  f.memberFile = join(f.remote, memberPath)
  await f.cmd('create')
  await f.cmd('add_member', { sessionId: id })
  return f
}
