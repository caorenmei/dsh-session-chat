import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { sameLocation } from '../../../packages/contracts/index.js'
import { createIdentity, dshCaller, provisionKey, loadKey } from '../../../src/host/identity/index.js'

export const home = { executionHostId: 'local', directoryId: 'Work' }
export const remote = { ...home, executionHostId: 'remote' }
export const group = '../g'
export const dir = 'g-2e2e2f67/'
export const exact = dir + 'b-6d.json'
export const discovery = dir + 'discovery.json'

class Target {
  data = new Map()
  profileId = 'p'
  constructor(location) { this.location = location }
  list() { return [...new Set([...this.data.keys()].map(path => path.split('/')[0]))] }
  read(path) {
    if (this.offline) throw Error('unreachable')
    return this.data.has(path) ? Buffer.from(this.data.get(path)) : null
  }
  writeAtomic(path, bytes, expected) {
    this.interrupt?.(path)
    const raw = this.read(path)
    const actual = raw === null ? null : createHash('sha256').update(raw).digest('hex')
    if (actual !== expected) return false
    this.data.set(path, Buffer.from(bytes))
    return true
  }
}

class Store {
  records = new Map()
  busy = new Set()
  read(id) { return structuredClone(this.records.get(id) ?? null) }
  associated(id, location) {
    return [...this.records.values()].filter(g => g.entries.some(b =>
      b.sessionId === id || sameLocation(b.location, location))).map(g => g.groupId)
  }
  async exclusive(id, work) {
    if (this.busy.has(id)) throw Error('VERSION_CONFLICT')
    this.busy.add(id)
    try {
      return await work({
        read: () => this.read(id),
        accept: (revision, next) => {
          if (this.fail || (this.read(id)?.revision ?? null) !== revision) return false
          this.records.set(id, structuredClone(next))
          return true
        },
      })
    } finally {
      this.busy.delete(id)
    }
  }
}

export function fixture(t) {
  const original = process.cwd()
  const tmp = resolve('.tmp')
  mkdirSync(tmp, { recursive: true })
  const root = mkdtempSync(resolve(tmp, 'v04-m23-'))
  const work = resolve(root, 'cwd')
  const dataDir = resolve(root, 'private')
  mkdirSync(work)
  mkdirSync(dataDir, { mode: 0o700 })
  process.chdir(work)
  t.after(() => {
    process.chdir(original)
    rmSync(root, { recursive: true, force: true })
  })
  const config = { dataDir, workspaces: [work] }
  const pin = provisionKey(config)
  const store = new Store()
  const agents = new Map()
  const facts = {}
  for (const sessionId of ['a', 'm', 'x', 'new']) {
    agents.set(sessionId, { session: { id: sessionId } })
    facts[sessionId] = { profileId: 'p', sessionId, owned: true, status: 'live',
      location: sessionId === 'm' ? remote : home }
  }
  const ctx = { agents, baseUrl: 'profile', workspaceRegistry: { resolveBySession: () => ({ id: 'w' }) } }
  const local = new Target(home)
  const other = new Target(remote)
  const targets = [local, other]
  const ports = {
    profileId: 'p', store, key: () => loadKey(config, pin),
    caller: dshCaller(ctx, ctx.baseUrl),
    resolve: (id, exec) => exec?.host === undefined ? facts[id] : null,
    files: location => targets.find(target => sameLocation(target.location, location)),
  }
  const api = createIdentity(ports)
  const exec = id => ({ agent: agents.get(id) })
  const query = (id = 'm') => api.query(exec(id), group)
  const record = () => store.records.get(group)
  const change = (action, options = {}) =>
    api.change(group, record()?.revision ?? null, { action, ...options })
  const create = () => change('create', { canonical: home, adminSessionId: 'a' })
  return { api, create, ctx, exec, ports, store, record, change, query, local, other, facts,
    config, pin, root, work }
}

export async function setup(t) {
  const f = fixture(t)
  await f.create()
  await f.change('add', { sessionId: 'm' })
  return f
}
