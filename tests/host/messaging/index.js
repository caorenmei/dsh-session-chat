import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, ok, denied, priv, pub, owner, agent, policy } from './fixture.js'

test('owner routing, public projection and untrusted input', async t => {
  const f = await fixture(t)
  ok(await f.send())
  assert.deepEqual((await f.rows('inbox')).map(i => i.recipient.sessionId), [f.admin])
  ok(await f.send(pub('a', 'b'), 'multi'))
  assert.deepEqual((await f.rows('inbox')).map(i => i.recipient.sessionId).sort(), [f.admin,'a','b'].sort())
  for (const who of ['a', 'b', f.admin, owner]) assert.equal(ok(await f.call('room', who)).length, 2)
  denied(await f.call('room', 'x'))
  const input = { groupId: 'g', scope: pub(), requestId: 'x', body: 'text' }
  denied(await f.api.send(agent('a'), f.revision, input))
  denied(await f.api.send(owner, f.revision, { ...input, sender: { kind: 'owner' } }))
  denied(await f.api.send({}, f.revision, input))
  for (const scope of [pub('a','*'), pub('a','x'), pub('a','a'), priv('x'),
    { visibility: 'private', recipient: { kind: 'owner' } }]) denied(await f.send(scope, 'x'))
  f.sessions.set('b', 'archived')
  denied(await f.send(pub('a','b'), 'x'))
  assert.equal((await f.rows('messages')).length, 2)
  assert.equal((await f.rows('outbox')).length, 3)
})

test('private endpoints, human thread only and zero fan-out reply', async t => {
  const f = await fixture(t)
  const { messageId } = ok(await f.send(priv('a'), 'p', 'private text'))
  const d = await f.delivery(messageId)
  for (const id of ['b', f.admin]) {
    denied(await f.call('message', id, messageId))
    denied(await f.claim(id, d))
    denied(await f.reply(id, messageId, 'r'))
  }
  denied(await f.reply('a', messageId, 'r', []))
  const r = ok(await f.reply('a', messageId, 'r'))
  denied(await f.reply('a', r.messageId, 'new'))
  for (const id of ['a', owner]) {
    assert.equal(ok(await f.call('message', id, messageId)).body, 'private text')
    assert.equal(ok(await f.call('message', id, r.messageId)).scope.recipient.kind, 'owner')
  }
  denied(await f.call('message', f.admin, r.messageId))
  assert.deepEqual(ok(await f.call('room', owner)), [])
  assert.equal((await f.rows('inbox')).length, 1)
  assert.equal(JSON.stringify(await f.store.transaction(tx => tx.audit())).includes('private text'), false)
  assert.equal(ok(await f.claim('a', d)).work.message.body, 'private text')
  const admin = ok(await f.send(priv(f.admin), 'admin'))
  assert.equal(ok(await f.claim(f.admin, await f.delivery(admin.messageId))).work.message.sender.kind, 'owner')
})

test('public explicit multi-hop and durable concurrent replay', async t => {
  const f = await fixture(t)
  const [a,b] = await Promise.all([f.send(pub('a','b')), f.send(pub('a','b'))])
  assert.deepEqual(ok(a), ok(b))
  denied(await f.send(pub('b','a')), 'IDEMPOTENCY_CONFLICT')
  denied(await f.send(pub('a','b'), 'send','hello '), 'IDEMPOTENCY_CONFLICT')
  const root = a.value.messageId
  const child = ok(await f.reply('a', root, 'r', ['b']))
  const next = ok(await f.reply('b', child.messageId, 'r'))
  assert.deepEqual(ok(await f.reply('b', child.messageId, 'r')), next)
  denied(await f.reply('b', child.messageId, 'r', []), 'IDEMPOTENCY_CONFLICT')
  denied(await f.reply('a', 'missing', 'bad'))
  const messages = await f.rows('messages')
  assert.equal(new Set(messages.map(r => r.message.chainId)).size, 1)
  assert.equal((await f.rows('chains'))[0].budget.hops.used, 2)
  assert.equal((await f.rows('outbox')).length, 4)
  assert.equal(ok(await f.call('room', 'a'))[2].parentMessageId, child.messageId)
  await f.lifecycle.close()
  await f.store.close()
  await f.open()
  assert.deepEqual(ok(await f.send(pub('a','b'))), a.value)
  assert.equal((await f.rows('messages')).length, 3)
  assert.equal(f.wakes.length, 0)
})

test('hint-only handoff, concurrent claim, first terminal and unknown', async t => {
  const f = await fixture(t)
  const { messageId } = ok(await f.send(priv('a')))
  const d = await f.delivery(messageId)
  f.failTransport = true
  assert.equal(ok(await f.wake(d)).notified, false)
  f.failTransport = false
  assert.equal(ok(await f.wake(d)).attempts, 2)
  assert.notEqual(f.wakes[0][2], f.wakes[1][2])
  for (const [recipient, hint] of f.wakes) {
    assert.equal(recipient, 'a')
    assert.deepEqual(hint, { deliveryId: d, hint: 'claim' })
  }
  ok(await f.send(priv('a')))
  const [first, again] = (await Promise.all([f.claim('a', d), f.claim('a', d)])).map(ok)
  assert.equal(first.access, 'first')
  assert.equal(again.access, 'recovered')
  assert.equal(first.claimId, again.claimId)
  const budget = (await f.rows('chains'))[0].budget
  assert.equal(budget.rate.used, 3)
  assert.equal(budget.quota.used, 4)
  const { claimId } = first
  denied(await f.result('b', claimId))
  const [one, late] = await Promise.all([f.result('a', claimId), f.result('a', claimId, 'failed')])
  assert.equal(ok(one).status, 'unknown')
  denied(late, 'CONFLICT')
  assert.deepEqual(await f.result('a', claimId), one)
  denied(await f.call('result','a',{ claimId, status: 'unknown', detail: 'changed' }))
  denied(await f.claim('a', d))
  denied(await f.wake(d))
  assert.equal(f.wakes.length, 2)
  assert.deepEqual((await f.rows('chains'))[0].budget, budget)
  assert.deepEqual(ok(await f.call('pending', owner)), [])
  assert.equal((await f.rows('results')).length, 1)
})
for (const suspended of ['paused', 'pending_rebind']) {
  test(suspended + ' retains grant and queue without new activity', async t => {
    const f = await fixture(t)
    const { messageId } = ok(await f.send(pub('a','b')))
    const d = await f.delivery(messageId, 'a')
    const queued = await f.delivery(messageId, 'b')
    const grant = ok(await f.claim('a', d))
    const chains = await f.rows('chains')
    if (suspended === 'paused') await f.command('pause')
    else await f.command('delete_admin_session', f.admin)
    denied(await f.send(pub(), 'new'))
    denied(await f.reply('a', messageId, 'r'))
    denied(await f.claim('b', queued))
    denied(await f.wake(queued))
    assert.deepEqual(ok(await f.claim('a', d)), { ...grant, access: 'recovered' })
    ok(await f.result('a', grant.claimId, 'succeeded'))
    ok(await f.result('a', grant.claimId, 'succeeded'))
    assert.deepEqual(await f.rows('chains'), chains)
    assert.equal((await f.rows('messages')).length, 1)
    assert.deepEqual(ok(await f.call('pending', owner)), [queued])
    assert.equal(f.wakes.length, 0)
    await f.command(suspended === 'paused' ? 'resume' : 'rebind')
    ok(await f.claim('b', queued))
  })
}

for (const removalFirst of [true, false]) {
  test('removal serialized with claim, removal first = ' + removalFirst, async t => {
    const f = await fixture(t)
    const { messageId } = ok(await f.send(priv('a')))
    const d = await f.delivery(messageId)
    const remove = () => f.command('remove_member', 'a')
    const claim = () => f.claim('a', d)
    const outputs = await Promise.all(removalFirst ? [remove(), claim()] : [claim(), remove()])
    if (removalFirst) denied(outputs[1])
    else ok(outputs[0])
    denied(await claim())
    if (!removalFirst) denied(await f.result('a', outputs[0].value.claimId))
    await f.command('add_member', 'a')
    denied(await claim())
    denied(await f.wake(d))
    denied(await f.reply('a', messageId, 'r'))
    denied(await f.call('message', 'a', messageId))
    if (!removalFirst) denied(await f.result('a', outputs[0].value.claimId))
    assert.equal((await f.rows('claims')).length, removalFirst ? 0 : 1)
    assert.equal((await f.rows('results')).length, 0)
  })
}

test('late SQLite callback failure rolls back receipt, counters, fan-out and hints', async t => {
  const f = await fixture(t)
  f.failCommit = true
  denied(await f.send(pub('a','b')), 'UNAVAILABLE')
  for (const b of ['keys','chains','inbox','outbox','messages','outboxIds'])
    assert.deepEqual(await f.rows(b), [])
  f.failCommit = false
  ok(await f.send(pub('a','b')))
  assert.equal((await f.rows('inbox')).length, 2)
  assert.equal(f.wakes.length, 0)
})

test('no defaults and policy drift cannot create work or prevent existing recovery', async t => {
  const f = await fixture(t)
  f.configure({ policy: undefined })
  denied(await f.send(), 'BUDGET_EXCEEDED')
  f.configure()
  const { messageId } = ok(await f.send(pub('a','b')))
  const d = await f.delivery(messageId, 'a')
  const grant = ok(await f.claim('a', d))
  for (const p of [null, { ...policy, quota: policy.quota + 1 }]) {
    f.configure({ policy: p })
    denied(await f.reply('a', messageId, 'r'), 'BUDGET_EXCEEDED')
    const other = await f.delivery(messageId, 'b')
    denied(await f.claim('b', other))
    denied(await f.wake(other))
    assert.equal(ok(await f.claim('a', d)).claimId, grant.claimId)
  }
  ok(await f.result('a', grant.claimId))
})

for (const limit of [{ hops: 1 }, { deliveries: 2 }, { quota: 5 }, { rate: 1 }]) {
  test('atomic budget boundary ' + JSON.stringify(limit), async t => {
    const f = await fixture(t, { ...policy, ...limit })
    const root = ok(await f.send(pub('a','b')))
    for (const field of ['rate','deliveries','quota','hops'])
      assert.equal((await f.rows('chains'))[0].budget[field].used, 0)
    const child = ok(await f.reply('a', root.messageId, 'r', ['b']))
    const before = await f.rows('chains')
    f.now += 99
    denied(await f.reply('b', child.messageId, 'next', ['a','b']), 'BUDGET_EXCEEDED')
    assert.deepEqual(await f.rows('chains'), before)
    assert.equal((await f.rows('outbox')).length, 3)
    assert.equal((await f.rows('messages')).length, 2)
    f.now++
    const again = await f.reply('b', child.messageId, 'next', ['a','b'])
    if (limit.rate) {
      ok(again)
      const { budget } = (await f.rows('chains'))[0]
      assert.equal(budget.rate.used, 1)
      assert.equal(budget.hops.used, 2)
      assert.equal(budget.deliveries.used, 3)
      assert.equal(budget.quota.used, 6)
      f.now--
      denied(await f.reply('b', child.messageId, 'backward'))
    } else denied(again)
  })
}

test('no preemption, fresh grant IDs, no charge on failure or recovery', async t => {
  const f = await fixture(t)
  const d1 = await f.delivery(ok(await f.send(pub('a'))).messageId)
  const d2 = await f.delivery(ok(await f.send(pub('a'), 'two')).messageId)
  denied(await f.claim('a', d2))
  denied(await f.wake(d2))
  const first = ok(await f.claim('a', d1))
  denied(await f.claim('a', d2))
  ok(await f.result('a', first.claimId, 'failed'))
  const before = await f.rows('chains')
  f.configure({ id: () => first.claimId })
  denied(await f.claim('a', d2))
  assert.deepEqual(await f.rows('chains'), before)
  f.configure()
  ok(await f.claim('a', d2))
})

test('memory read versions match actual M3.3 observations and cannot be replaced', async t => {
  const f = await fixture(t)
  const d = await f.delivery(ok(await f.send(pub('a'))).messageId)
  const { claimId } = ok(await f.claim('a', d))
  const record = versions => f.call('recordRead', 'a', claimId, versions)
  denied(await record({ groupRevision: null }))
  const slot = { groupId: 'g', kind: 'group' }
  const absent = await f.memory.read(agent('a'), f.revision, slot)
  ok(await record(absent.versions))
  const fresh = await f.memory.write(agent(f.admin), f.revision, { ...slot, body: 'new', expectedRevision: null })
  denied(await record(fresh.versions))
  ok(await f.result('a', claimId))
  assert.deepEqual((await f.rows('inbox'))[0].memory, { groupRevision: null })
})
test('a wrong target context or missing binding file rejects every recipient', async t => {
  const f = await fixture(t)
  f.configure({ targetExec: () => agent('a') })
  denied(await f.send(pub('a','b')))
  f.configure()
  const binding = [...f.files.keys()].find(k => k.endsWith('b-62.json'))
  assert.ok(binding)
  f.files.delete(binding)
  denied(await f.send(pub('a','b')))
  assert.deepEqual(await f.rows('messages'), [])
  assert.deepEqual(await f.rows('chains'), [])
})

test('missing immutable ancestry blocks all effects including recovery', async t => {
  const f = await fixture(t)
  const root = ok(await f.send(pub('a','b')))
  const d = await f.delivery(root.messageId, 'a')
  const grant = ok(await f.claim('a', d))
  const before = await f.rows('chains')
  await f.store.transaction(tx => tx.delete('messaging.roots', tx.scan('messaging.roots')[0].id))
  denied(await f.claim('a', d))
  denied(await f.result('a', grant.claimId))
  denied(await f.reply('b', root.messageId, 'another'))
  denied(await f.wake(await f.delivery(root.messageId, 'b')))
  assert.deepEqual(await f.rows('chains'), before)
  assert.deepEqual(f.wakes, [])
})

test('clock rollover during authorization and exhausted notification quota fail closed', async t => {
  const f = await fixture(t, { ...policy, quota: 1 })
  const d = await f.delivery(ok(await f.send(pub('a'))).messageId)
  let time = f.now
  f.configure({ now: () => { const value = time; time += 100; return value } })
  denied(await f.wake(d))
  assert.equal(f.wakes.length, 0)
  f.configure()
  f.failTransport = true
  ok(await f.wake(d))
  denied(await f.wake(d))
  denied(await f.claim('a', d))
  assert.equal(f.wakes.length, 1)
  assert.equal((await f.rows('outbox'))[0].attempts, 1)
  assert.equal((await f.rows('inbox'))[0].status, 'queued')
})

test('dispatch lookup requires original exact admin route including direct private', async t => {
  const f = await fixture(t)
  const { triggerFacts } = await import('../../../src/host/messaging/index.js')
  const { createAccess } = await import('../../../src/host/access/index.js')
  for (const [scope, expected] of [[priv(f.admin), true], [priv('b'), false],
    [pub(), true], [pub('a'), false], [pub('a', f.admin), true]]) {
    const { messageId } = ok(await f.send(scope, 's' + JSON.stringify(scope)))
    const decision = await f.lifecycle.withGroup('g', f.revision, async (row, run, identity) => {
      const facts = await run(tx => {
        try { return triggerFacts(tx, row, f.admin, messageId) }
        catch { return null }
      })
      assert.equal(!!facts, expected)
      const access = createAccess({ identity,
        caller: () => ({ kind: 'session', sessionId: f.admin, location: row.record.canonical }),
        facts: () => ({ ...facts, groupId: 'g', state: 'active', adminSessionId: f.admin }) })
      return access.authorize(agent(f.admin), { operation: 'dispatch', groupId: 'g', messageId })
    })
    assert.equal(decision.allowed, expected)
  }
})
test('stored request comparison spans operations and preserves optional fields', async t => {
  const f = await fixture(t)
  const root = ok(await f.send())
  const sender = { kind: 'session', sessionId: f.admin }
  const key = { sender, requestId: 'reserved' }
  const args = { groupId: 'g', requestId: key.requestId, instruction: 'test' }
  const { digest } = await import('../../../src/host/messaging/ledger.js')
  const content = { operation: 'dispatch', args }
  await f.store.transaction(tx => tx.insertReceipt({ key, contentDigest: digest(content),
    committed: { kind: 'dispatch', batchId: 'prior' } }, content))
  denied(await f.reply(f.admin, root.messageId, key.requestId), 'IDEMPOTENCY_CONFLICT')
  const a = ok(await f.reply(f.admin, root.messageId, 'r'))
  const reordered = { body: 'response', parentMessageId: root.messageId, requestId: 'r', groupId: 'g' }
  assert.deepEqual(ok(await f.api.reply(agent(f.admin), f.revision, reordered)), a)
  denied(await f.reply(f.admin, root.messageId, 'r', []), 'IDEMPOTENCY_CONFLICT')
  assert.equal((await f.rows('messages')).length, 2)
})

test('revocation denies even terminal replay and prior private reply receipts', async t => {
  const f = await fixture(t)
  const root = ok(await f.send(priv('a')))
  const grant = ok(await f.claim('a', await f.delivery(root.messageId)))
  const r = ok(await f.reply('a', root.messageId, 'r'))
  ok(await f.result('a', grant.claimId, 'succeeded'))
  await f.command('remove_member', 'a')
  await f.command('add_member', 'a')
  denied(await f.reply('a', root.messageId, 'r'))
  denied(await f.call('message', 'a', r.messageId))
  denied(await f.result('a', grant.claimId, 'succeeded'))
  ok(await f.call('message', owner, r.messageId))
})

test('a lost transport response spends one attempt and never resends content', async t => {
  const f = await fixture(t)
  const root = ok(await f.send(priv('b')))
  const d = await f.delivery(root.messageId)
  f.configure({ transport: (...args) => { f.wakes.push(args); throw Error('lost response') } })
  denied(await f.wake(d), 'UNAVAILABLE')
  assert.deepEqual(ok(await f.send(priv('b'))), root)
  assert.equal(f.wakes.length, 1)
  assert.deepEqual(ok(await f.call('pending', owner)), [d])
  f.configure()
  ok(await f.wake(d))
  assert.equal((await f.rows('chains'))[0].budget.rate.used, 2)
  assert.equal((await f.rows('attempts')).length, 2)
  assert.equal((await f.rows('inbox')).length, 1)
  assert.deepEqual(f.wakes[1][1], f.wakes[0][1])
  assert.notEqual(f.wakes[1][2], f.wakes[0][2])
})
test('overdrawn stored counter cannot be reset by window rollover or a reply', async t => {
  const f = await fixture(t)
  const root = ok(await f.send(pub('b')))
  await f.store.transaction(tx => {
    const { id, value } = tx.scan('messaging.chains')[0]
    value.budget.rate.used = value.budget.rate.limit + 1
    tx.put('messaging.chains', id, value)
  })
  f.now += 500
  denied(await f.reply('b', root.messageId, 'r'))
  denied(await f.claim('b', await f.delivery(root.messageId)))
  assert.equal((await f.rows('messages')).length, 1)
  assert.equal((await f.rows('chains'))[0].budget.rate.used, policy.rate + 1)
})

test('worker restart recovers the same grant and terminal response without new authority', async t => {
  const f = await fixture(t)
  const d = await f.delivery(ok(await f.send(priv('a'))).messageId)
  const first = ok(await f.claim('a', d))
  await f.lifecycle.close()
  await f.store.close()
  await f.open()
  const recovered = ok(await f.claim('a', d))
  assert.deepEqual(recovered, { ...first, access: 'recovered' })
  const result = ok(await f.result('a', first.claimId, 'succeeded'))
  await f.lifecycle.close()
  await f.store.close()
  await f.open()
  assert.deepEqual(ok(await f.result('a', first.claimId, 'succeeded')), result)
  denied(await f.claim('a', d))
  assert.equal((await f.rows('chains'))[0].budget.rate.used, 1)
  assert.equal((await f.rows('claims')).length, 1)
})
