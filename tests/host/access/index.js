import { test } from 'node:test'
import assert from 'node:assert/strict'
import { is } from '../../../packages/contracts/index.js'
import { createAccess, operations } from '../../../src/host/access/index.js'

const location = { executionHostId: 'host', directoryId: 'dir' }
const groupId = 'g'
const messageId = 'msg'
const deliveryId = 'delivery'
const claimId = 'claim'
const taskId = 'task'
const batchId = 'batch'
const targetSessionId = 'm'
const adminSessionId = 'a'
const session = sessionId => ({ kind: 'session', sessionId })
const evidence = 'file_and_host_verified'
const unknown = { role: 'unknown', state: 'unknown', evidence: 'unknown', reason: 'unreachable' }
const roles = ['owner', 'admin', 'member', 'none', 'unknown']
const matrix = {
  self_check: 'amnu', create: 'o', pause: 'o', resume: 'o', delete_group: 'o', rebind: 'o',
  delete_admin_session: 'o', add_member: 'o', remove_member: 'o', leave: 'm',
  read_public: 'oam', read_private: 'oam', send_public: 'o', send_private: 'o',
  reply: 'am', claim: 'am', submit_result: 'am', wake: 'o', dispatch: 'a',
  cancel_task: 'o', retry: 'o', read_group_memory: 'oam', write_group_memory: 'a',
  read_member_memory: 'oam', write_member_memory: 'am', correct_memory: 'o', retry_cleanup: 'o',
}

function setup(role, operation) {
  const id = role === 'admin' ? 'a' : 'm'
  const exec = role === 'owner' ? {} : { agent: { session: { id } } }
  const current = { sessionId: id, bindingId: 'b' }
  const state = ({ create: 'new', resume: 'paused', rebind: 'pending_rebind',
    retry_cleanup: 'deleted' })[operation] ?? 'active'
  const lookup = { operation, groupId }
  if (['read_private', 'reply', 'dispatch'].includes(operation)) lookup.messageId = messageId
  if (['claim', 'wake', 'retry'].includes(operation)) lookup.deliveryId = deliveryId
  if (operation === 'submit_result') lookup.claimId = claimId
  if (operation === 'cancel_task') Object.assign(lookup, { batchId, taskId })
  if (['add_member', 'remove_member', 'send_private'].includes(operation)) lookup.targetSessionId = targetSessionId
  if (operation === 'delete_admin_session') lookup.targetSessionId = adminSessionId
  if (operation.endsWith('member_memory')) lookup.targetSessionId = id
  const facts = { groupId, adminSessionId, state, current, location, memberSessionId: 'm',
    eligibleSessionId: 'm', cleanup: 'pending', taskId, batchId, status: 'queued',
    originalBindingId: 'b', targetIdentity: { role: 'member', state: 'active', evidence },
    message: { groupId, messageId, requestId: 'r', chainId: 'c', sender: { kind: 'owner' },
      scope: { visibility: 'private', recipient: session(id) }, body: 'private' },
    item: { groupId, deliveryId, recipient: { ...current }, source: { messageId }, chainId: 'c',
      status: ({ submit_result: 'claimed', retry: 'failed' })[operation] ?? 'queued', memory: {} },
  }
  if (operation === 'submit_result') facts.grant = { claimId, key: { deliveryId, recipient: { ...current } } }
  const ports = {
    caller: () => role === 'owner' ? { kind: 'owner' } : { ...session(id), location },
    identity: {
      discover: () => [groupId],
      query: () => role === 'unknown' ? unknown : role === 'none'
        ? { role, state: 'active', evidence: 'file_only', reason: 'no_binding' }
        : { role, evidence, state: ['deleted', 'new'].includes(facts.state) ? 'active' : facts.state },
    },
    facts: () => facts,
  }
  const service = createAccess(ports)
  return { ports, lookup, facts, exec, service, run: () => service.authorize(exec, lookup) }
}

test('matrix covers all operations for owner, admin, member, file-only and unknown', async () => {
  assert.deepEqual(operations, Object.keys(matrix))
  for (const operation of operations) {
    assert.ok(is('Operation', operation))
    for (const role of roles) {
      const result = await setup(role, operation).run()
      assert.ok(is('AuthorizationResult', result))
      assert.equal(result.allowed, matrix[operation].includes(role[0]), operation + '/' + role)
    }
  }
})

test('owner cannot remove admin, delete another session or repeat completed cleanup', async () => {
  for (const operation of ['remove_member', 'delete_admin_session', 'retry_cleanup']) {
    const { lookup, facts, run } = setup('owner', operation)
    if (operation === 'remove_member') lookup.targetSessionId = facts.memberSessionId = 'a'
    if (operation === 'delete_admin_session') lookup.targetSessionId = 'm'
    facts.cleanup = 'complete'
    assert.equal((await run()).allowed, false)
  }
})

test('cross-session memory, leave, forged actors and mismatched caller location fail', async () => {
  for (const operation of ['leave', 'read_member_memory', 'write_member_memory']) {
    const { lookup, run } = setup('member', operation)
    lookup.targetSessionId = 'a'
    assert.equal((await run()).allowed, false)
  }
  const { lookup, run, facts, exec } = setup('member', 'read_public')
  lookup.caller = { kind: 'owner' }
  assert.equal((await run()).code, 'INVALID_INPUT')
  delete lookup.caller
  facts.location = { ...location, directoryId: 'other' }
  assert.equal((await run()).code, 'UNVERIFIED')
  exec.agent.session.id = 'a'
  assert.equal((await run()).code, 'CALLER_UNAVAILABLE')
})

test('private endpoints only, no reply to session private, no visibility conversion', async () => {
  for (const operation of ['reply', 'read_private', 'dispatch']) {
    const { facts, run } = setup('admin', operation)
    facts.message.scope.recipient = session('m')
    assert.equal((await run()).allowed, false)
    facts.message.sender = session('a')
    facts.message.scope.recipient = { kind: 'owner' }
    facts.message.parentMessageId = 'root'
    assert.equal((await run()).allowed, operation === 'read_private')
  }
  const { lookup, run } = setup('member', 'read_public')
  lookup.messageId = messageId
  assert.equal((await run()).allowed, false)
})

test('paused and pending only permit retained reads and outstanding grant recovery/results', async () => {
  for (const state of ['paused', 'pending_rebind']) {
    for (const operation of ['claim', 'reply', 'write_member_memory', 'read_public', 'submit_result']) {
      const { facts, run, lookup } = setup('member', operation)
      facts.state = state
      assert.equal((await run()).allowed, ['read_public', 'submit_result'].includes(operation))
      if (operation === 'claim') {
        lookup.claimId = claimId
        facts.item.status = 'claimed'
        facts.grant = { claimId, key: { deliveryId, recipient: facts.current } }
        assert.equal((await run()).allowed, true)
        lookup.claimId = 'other'
        assert.equal((await run()).allowed, false)
      }
    }
    for (const op of ['send_public', 'wake', 'retry']) {
      const { facts, run } = setup('owner', op)
      facts.state = state
      assert.equal((await run()).code, state.toUpperCase())
    }
  }
})

test('delivery and grant must match current generation and stored references', async () => {
  for (const op of ['claim', 'submit_result', 'wake', 'retry']) {
    const { facts, run } = setup(['wake', 'retry'].includes(op) ? 'owner' : 'member', op)
    facts.item.recipient.bindingId = 'old'
    assert.equal((await run()).allowed, false)
  }
  const { facts, run } = setup('member', 'submit_result')
  facts.grant.key.recipient.sessionId = 'a'
  assert.equal((await run()).allowed, false)
})

test('fresh authorization inside write fence, sync check before mutation and no reusable decision', async () => {
  const { ports, service, exec, lookup, run, facts } = setup('member', 'write_member_memory')
  assert.equal((await run()).allowed, true)
  const tx = {}
  let inside = false
  let writes = 0
  const apply = actual => { assert.equal(actual, tx); writes++ }
  const query = ports.identity.query
  let live = query()
  ports.transaction = async work => {
    inside = true
    try {
      return await work({ ...ports, identity: { ...ports.identity, query() {
        assert.ok(inside)
        return live
      } }, run: check => check(tx), facts: (_, actual) => { assert.equal(actual, tx); return facts } })
    } finally { inside = false }
  }
  const write = () => service.write(exec, lookup, apply)
  assert.equal((await write()).allowed, true)
  for (live of [unknown, { role: 'none', state: 'active', evidence, reason: 'removed' }])
    assert.equal((await write()).allowed, false)
  live = query()
  facts.state = 'deleted'
  assert.equal((await write()).allowed, false)
  assert.equal(writes, 1)
})

test('reauthorize target sessions and deny switched transaction actors', async () => {
  for (const op of ['send_private', 'wake', 'retry']) {
    const { facts, run } = setup('owner', op)
    facts.targetIdentity = unknown
    assert.equal((await run()).allowed, false)
  }
  const { service, exec, lookup, ports } = setup('member', 'delete_group')
  ports.transaction = work => work({ ...ports, caller: () => ({ kind: 'owner' }) })
  assert.equal((await service.write(exec, lookup, assert.fail)).code, 'CALLER_UNAVAILABLE')
  assert.equal((await service.write(exec, { operation: 'read_public', groupId }, assert.fail)).code,
    'INVALID_INPUT')
})

test('M2.2 synchronous callback sees concurrent state and rolls back failed writes', async t => {
  const { openStore } = await import('../../../src/host/store/index.js')
  const { mkdirSync, mkdtempSync, rmSync } = await import('node:fs')
  const { resolve } = await import('node:path')
  mkdirSync('.tmp', { recursive: true })
  const root = mkdtempSync(resolve('.tmp', 'v04-m24-'))
  const store = openStore(root)
  t.after(async () => {
    await store.close()
    rmSync(root, { recursive: true, force: true })
  })
  const { ports, service, exec, lookup, facts } = setup('member', 'write_member_memory')
  ports.transaction = work => work({
    ...ports, run: check => store.transaction(check), facts: (_, tx) => tx.get('group', groupId),
  })
  const setState = state => store.transaction(tx => tx.put('group', groupId, { ...facts, state }))
  const read = () => store.transaction(tx => tx.get('intent', groupId))
  const apply = tx => { tx.put('intent', groupId, { version: 1 }) }
  await setState('paused')
  assert.equal((await service.write(exec, lookup, apply)).allowed, false)
  assert.equal(await read(), undefined)
  await setState('active')
  await assert.rejects(service.write(exec, lookup, tx => {
    apply(tx)
    throw Error('rollback')
  }), /rollback/)
  assert.equal(await read(), undefined)
  assert.equal((await service.write(exec, lookup, apply)).allowed, true)
  assert.deepEqual(await read(), { version: 1 })
})

test('public dispatch requires a stored trigger for this admin, private reply pins original binding', async () => {
  const { facts, run } = setup('admin', 'dispatch')
  facts.message.scope = { visibility: 'public', mentions: ['m'] }
  assert.equal((await run()).allowed, false)
  facts.message.scope.mentions = []
  assert.equal((await run()).allowed, true)
  facts.message.groupId = 'other'
  assert.equal((await run()).allowed, false)
  const reply = setup('member', 'reply')
  reply.facts.originalBindingId = 'retired'
  assert.equal((await reply.run()).allowed, false)
})

test('missing targets, extra fields and unverified membership cannot grant', async () => {
  const { lookup, run, ports } = setup('admin', 'dispatch')
  delete lookup.messageId
  assert.equal((await run()).allowed, false)
  lookup.role = 'admin'
  assert.equal((await run()).code, 'INVALID_INPUT')
  delete lookup.role
  lookup.messageId = messageId
  ports.identity.query = () => ({ role: 'admin', evidence: 'file_only', state: 'active' })
  assert.equal((await run()).code, 'UNVERIFIED')
  ports.caller = undefined
  assert.equal((await run()).code, 'CALLER_UNAVAILABLE')
})
