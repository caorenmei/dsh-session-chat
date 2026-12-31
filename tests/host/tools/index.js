import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { is } from '../../../packages/contracts/index.js'
import { createAccess } from '../../../src/host/access/index.js'
import { registerSelfCheck, selfCheck, sessionPorts } from '../../../src/host/tools/index.js'
import { setup, group } from '../identity/fixture.js'

const exec = { agent: { session: { id: 'm' } } }
const location = { executionHostId: 'local', directoryId: 'secret' }
const caller = () => ({ kind: 'session', sessionId: 'm', location })
const evidence = 'file_and_host_verified'
const member = { role: 'member', state: 'active', evidence }
const none = { role: 'none', state: 'active', evidence: 'file_only', reason: 'no_binding' }
const unknown = { role: 'unknown', state: 'unverified', evidence: 'file_only', reason: 'missing_key' }
const failure = code => ({ ok: false, code })

test('registered definition projects only own associations and never writes', async () => {
  const calls = []
  const records = { a: member, b: none, c: unknown }
  const identity = {
    discover(context) { assert.equal(context, exec); calls.push('list'); return Object.keys(records) },
    query(context, id) { assert.equal(context, exec); calls.push(id); return records[id] },
    change() { calls.push('write') },
  }
  const tool = registerSelfCheck({ register: definition => definition }, x => x, { caller, identity })
  assert.equal(tool.name, 'group_self_check')
  const text = await tool.execute({}, exec)
  assert.deepEqual(tool.output.render(null, text), [{ type: 'text', text }])
  assert.ok(is('SelfCheckOutput', JSON.parse(text)))
  assert.deepEqual(JSON.parse(text), { ok: true,
    value: Object.entries(records).map(([groupId, identity]) => ({ groupId, identity })) })
  assert.deepEqual(JSON.parse(await tool.execute({ groupId: 'b' }, exec)),
    { ok: true, value: [{ groupId: 'b', identity: none }] })
  assert.deepEqual(calls, ['list', 'a', 'b', 'c', 'list', 'b'])
})

test('forged input rejected before lookup, missing, owner or mismatched runtime unavailable', async () => {
  let count = 0
  const identity = { discover() { count++; return [] } }
  const check = selfCheck({ caller, identity })
  for (const args of [null, [], { groupId: ' ' }, { sessionId: 'm' }, { role: 'admin' },
    { groupId: 'g', cwd: '.' }, { executionHostId: 'local' }, { caller: { kind: 'owner' } },
    { extra: true }, JSON.parse('{"__proto__":{}}')])
    assert.deepEqual(await check(args, exec), failure('INVALID_INPUT'))
  for (const context of [undefined, {}, { agent: { session: { id: 'a' } } }])
    assert.deepEqual(await check({}, context), failure('CALLER_UNAVAILABLE'))
  for (const provider of [undefined, () => ({ kind: 'owner' }), () => { throw Error('secret') }])
    assert.deepEqual(await selfCheck({ caller: provider, identity })({}, exec), failure('CALLER_UNAVAILABLE'))
  assert.equal(count, 0)
})

test('unrelated and missing IDs are identical, discovery failures and malformed answers fail closed', async () => {
  let queries = 0
  const identity = { discover: () => ['g'], query() { queries++; return { ...member, path: 'secret' } } }
  const check = selfCheck({ caller, identity })
  for (const groupId of ['unrelated', 'missing']) {
    assert.deepEqual(await check({ groupId }, exec), failure('FORBIDDEN'))
    const access = createAccess({ caller, identity })
    assert.deepEqual(await access.authorize(exec, { operation: 'read_public', groupId }),
      { allowed: false, code: 'FORBIDDEN' })
  }
  assert.equal(queries, 0)
  assert.deepEqual(await check({}, exec), failure('UNVERIFIED'))
  identity.query = () => { throw Error('secret') }
  assert.deepEqual(await check({}, exec), failure('UNVERIFIED'))
  identity.discover = () => { throw Error('secret') }
  assert.deepEqual(await check({}, exec), failure('UNVERIFIED'))
  identity.discover = () => []
  assert.deepEqual(await check({}, exec), { ok: true, value: [] })
})

test('switching callers during evaluation discards the response', async () => {
  const context = structuredClone(exec)
  const identity = { discover: () => ['g'], query() { context.agent.session.id = 'a'; return member } }
  assert.deepEqual(await selfCheck({ caller, identity })({}, context), failure('CALLER_UNAVAILABLE'))
})

test('real M2.3 signed fixture, overlays, revocation, tombstone and unrelated folder', async t => {
  // Nest the unchanged M2.3 test fixture under the M2.4 scratch root.
  const original = process.cwd()
  mkdirSync('.tmp', { recursive: true })
  const scratch = mkdtempSync(resolve('.tmp', 'v04-m24-'))
  process.chdir(scratch)
  const cleanups = []
  try {
    const f = await setup({ after: fn => cleanups.push(fn) })
    const ports = sessionPorts(f.ports)
    const check = selfCheck(ports)
    const read = async id => {
      const result = await check({ groupId: group }, f.exec(id))
      assert.ok(is('SelfCheckOutput', result))
      assert.equal(result.value.length, 1)
      return result.value[0].identity
    }
    const snapshot = () => structuredClone([f.local.data, f.other.data, f.store.records])
    const before = snapshot()
    assert.deepEqual(await read('a'), { ...member, role: 'admin' })
    assert.deepEqual(await read('m'), member)
    assert.deepEqual(await read('x'), { ...none, evidence })
    assert.deepEqual(snapshot(), before)
    assert.deepEqual(await check({}, structuredClone(f.exec('a'))), failure('CALLER_UNAVAILABLE'))
    const binding = f.record().entries.find(b => b.sessionId === 'm')
    const access = createAccess({ ...ports, facts: () => ({ groupId: group, adminSessionId: 'a',
      state: 'active', current: { sessionId: 'm', bindingId: binding.bindingId }, location: binding.location }) })
    const authorize = () => access.authorize(f.exec('m'), { operation: 'read_public', groupId: group })
    assert.equal((await authorize()).allowed, true)
    f.other.offline = true
    assert.equal((await read('m')).role, 'unknown')
    assert.equal((await authorize()).code, 'UNVERIFIED')
    f.other.offline = false
    f.facts.a.status = 'archived'
    assert.deepEqual(await read('m'), { ...member, state: 'paused' })
    assert.equal((await read('a')).reason, 'archived')
    f.facts.a.status = 'absent'
    assert.deepEqual(await read('m'), { ...member, state: 'pending_rebind' })
    f.facts.a.status = 'live'
    await f.change('remove', { sessionId: 'm', bindingId: binding.bindingId })
    assert.equal((await authorize()).allowed, false)
    await f.change('terminate')
    assert.deepEqual(await read('a'), { role: 'none', state: 'deleted', evidence, reason: 'deleted' })
    assert.equal((await read('m')).role, 'unknown')
  } finally {
    for (const cleanup of cleanups) cleanup()
    process.chdir(original)
    rmSync(scratch, { recursive: true, force: true })
  }
})

test('location resolution failure after caller identification remains unverified', async () => {
  const ports = sessionPorts({ profileId: 'p', caller: () => 'm', resolve: () => { throw Error('path') } })
  assert.deepEqual(await selfCheck(ports)({}, exec), failure('UNVERIFIED'))
})
