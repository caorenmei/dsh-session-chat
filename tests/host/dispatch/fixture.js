import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createDispatch } from '../../../src/host/dispatch/index.js'
import { createLifecycle } from '../../../src/host/lifecycle/index.js'
import { createMemory } from '../../../src/host/memory/index.js'
import { openStore } from '../../../src/host/store/index.js'
import { provisionKey, loadKey, nativeLocation } from '../../../src/host/identity/index.js'

export const policy = { hops: 4, deliveries: 7, rate: 10, quota: 40, windowDurationMs: 100,
  quotaUnit: 'test', costs: { reply: 3, dispatch: 5, retry: 2, claim: 2, wake: 1 } }
export const owner = {}
export const agent = id => ({ agent: { session: { id } } })
export const pub = (...mentions) => ({ visibility: 'public', mentions })
export const priv = sessionId => ({ visibility: 'private', recipient: { kind: 'session', sessionId } })
export const ok = output => {
  assert.equal(output.ok, true, JSON.stringify(output))
  return output.value
}
export const denied = (output, code) => {
  assert.equal(output.ok, false, JSON.stringify(output))
  if (code) assert.equal(output.code, code)
}

export async function fixture(t, limits = policy) {
  const base = process.cwd()
  const tmp = resolve('.tmp')
  mkdirSync(tmp, { recursive: true })
  const root = mkdtempSync(join(tmp, 'v04-m42-'))
  const dataDir = join(root, 'data')
  const cwd = join(root, 'workspace')
  mkdirSync(dataDir, { mode: 0o700 })
  mkdirSync(cwd)
  process.chdir(cwd)
  const f = { now: 1000, wakes: [], files: new Map(), revision: null }
  t.after(async () => {
    try { await f.lifecycle?.close(); await f.store?.close() }
    finally {
      process.chdir(base)
      assert.ok(root.startsWith(join(tmp, 'v04-m42-')))
      rmSync(root, { recursive: true, force: true })
    }
  })
  const config = { dataDir, workspaces: [cwd] }
  const pin = provisionKey(config)
  const canonical = nativeLocation('local', cwd)
  const profileId = 'fixture'
  const live = new Map()
  const sessions = new Map([['a', 'live'], ['b', 'live']])
  f.sessions = sessions
  const acquire = ({ sessionId }) => {
    sessions.set(sessionId, 'live')
    const agent = { id: sessionId }
    live.set(sessionId, agent)
    return { agent }
  }
  let n = 0
  const ports = {
    profileId, cwd: () => cwd, key: () => loadKey(config, pin), fence: work => work(() => true),
    runtime: {
      read: id => sessions.get(id) === 'live' ? 'present' : 'missing',
      live: id => live.get(id), createOwnedAdmin: acquire, resumeOwnedAdmin: acquire,
      disposeOwned: ({ agent }) => live.delete(agent.id),
      permanentlyDelete(id) { sessions.set(id, 'absent'); return [id] },
    },
    resolve: sessionId => ({ sessionId, profileId, owned: true, status: sessions.get(sessionId),
      ...(sessions.get(sessionId) !== 'absent' && { location: canonical }) }),
    sessionCaller: exec => exec.agent.session.id,
    caller: exec => exec === owner ? { kind: 'owner' } :
      { kind: 'session', sessionId: exec.agent.session.id, location: canonical },
    targetExec: agent, maxTasks: 5, maxInstructionBytes: 100,
    trigger: () => f.trigger, warningShown: () => f.warning,
    planner(instruction) { f.plans.push(instruction); return f.plan },
    files: location => ({
      profileId, location, list: () => [...new Set([...f.files.keys()].map(k => k.split('/')[0]))],
      read: path => f.files.get(path) ?? null,
      writeAtomic(path, bytes, expected) {
        const old = f.files.get(path)
        if ((old ? createHash('sha256').update(old).digest('hex') : null) !== expected) return false
        f.files.set(path, Buffer.from(bytes))
        return true
      },
    }),
    now: () => f.now, id: () => 'i' + ++n, policy: limits,
    transport(...args) { f.wakes.push(args); return !f.failTransport },
  }
  f.configure = options => {
    f.api = createDispatch({ ...ports, lifecycle: f.lifecycle, ...options })
  }
  f.open = async () => {
    f.store = openStore(dataDir)
    const store = { transaction: action => f.store.transaction(tx => {
      const value = action(tx)
      if (f.failCommit && tx.scan(f.trigger ? 'messaging.batches' : 'messaging.messages').length) throw Error('before commit')
      return value
    }) }
    f.lifecycle = createLifecycle({ ...ports, store })
    await f.lifecycle.start()
    f.memory = createMemory({ ...ports, store, lifecycle: f.lifecycle })
    f.configure()
  }
  f.plans = []
  f.plan = [{ sessionId: 'a', instruction: 'one' }, { sessionId: 'b', instruction: 'two' }]
  await f.open()
  f.command = async (action, sessionId) => {
    const result = await f.lifecycle.command(owner, { actor: 'owner', groupId: 'g', action,
      expectedRevision: f.revision, correlationId: 'cmd' + ++n,
      ...(sessionId && { sessionId }), ...(['create', 'rebind'].includes(action) && { mode: 'group', canonical }) })
    f.revision = (await f.lifecycle.snapshot('g')).revision
    return result
  }
  f.admin = (await f.command('create')).sessionId
  for (const id of ['a', 'b']) await f.command('add_member', id)
  f.rows = name => f.store.transaction(tx => tx.scan('messaging.' + name).map(r => r.value))
  f.send = (scope = pub(), requestId = 'send', body = 'hello') =>
    f.api.send(owner, f.revision, { groupId: 'g', requestId, body, scope })
  f.reply = (sessionId, parentMessageId, requestId, mentions) =>
    f.api.reply(agent(sessionId), f.revision, { groupId: 'g', requestId, parentMessageId,
      body: 'response', ...(mentions && { mentions }) })
  f.call = (method, who, ...args) => f.api[method](who === owner ? owner : agent(who), f.revision, 'g', ...args)
  f.claim = (id, deliveryId) => f.call('claim', id, { deliveryId })
  f.result = (id, claimId, status = 'unknown') => f.call('result', id, { claimId, status })
  f.wake = id => f.call('wake', owner, id)
  f.delivery = async (messageId, id) => (await f.rows('inbox')).find(i =>
    i.source.messageId === messageId && (!id || i.recipient.sessionId === id)).deliveryId
  return f
}
