import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync, linkSync, unlinkSync } from 'node:fs'
import { is } from '../../../packages/contracts/index.js'
import { fixture, group, member, owner, id, groupId } from './fixture.js'

test('canonical admin and remote self writes, explicit audited owner corrections', async t => {
  const f = await fixture(t)
  const g = await f.write(f.admin, group, 'group text')
  assert.equal(g.author.role, 'admin')
  assert.deepEqual(await f.read(f.m, group), g)
  const m = await f.write(f.m, member, 'private text')
  assert.equal(m.author.bindingId, m.bindingId)
  assert.deepEqual(await f.read(owner, member, id), m)
  assert.equal(readFileSync(f.memberFile, 'utf8'), m.body)
  assert.equal(readFileSync(f.groupFile, 'utf8'), g.body)
  assert.equal((await f.read(f.admin, member)).body, null)
  await assert.rejects(f.read(f.admin, member, id))
  await assert.rejects(f.write(f.m, group, 'bad', g.revision))
  await assert.rejects(f.write(owner, group, 'bad', g.revision))
  await f.correct(member, 'corrected', m.revision)
  await f.correct(group, 'fixed', g.revision)
  assert.equal((await f.read(f.m, member)).body, 'corrected')
  const audit = await f.store.transaction(tx => tx.audit())
  assert.equal(audit.filter(({ value }) => value.operation === 'correct_memory' &&
    value.phase === 'committed' && value.author.role === 'owner').length, 2)
  assert.doesNotMatch(JSON.stringify(audit), /private text|corrected|group text/)
})

test('rejects impersonation, extra fields, outsider, stale lifecycle and invalid identity', async t => {
  const f = await fixture(t)
  await assert.rejects(f.read({ agent: f.admin.agent }, group), /CALLER_UNAVAILABLE/)
  await assert.rejects(f.read(f.guest, group), /FORBIDDEN/)
  for (const injected of [{ sessionId: id }, { path: '../../other' }, { role: 'admin' }, { caller: owner }])
    await assert.rejects(f.write(f.admin, { ...member, ...injected }, 'x'), /INVALID_INPUT/)
  await assert.rejects(f.service.correct(f.admin, f.revision,
    { ...member, expectedRevision: null, body: 'x' }, id), /FORBIDDEN/)
  await assert.rejects(f.service.read(f.m, 1, group), /VERSION_CONFLICT/)
  f.sessions.set(id, 'archived')
  await assert.rejects(f.read(f.m, group))
  await assert.rejects(f.correct(member, 'x'))
  f.sessions.set(id, 'live')
  f.valid = false
  await assert.rejects(f.write(f.admin, group, 'x'))
  assert.equal(existsSync(f.groupFile), false)
})

test('absent, empty, BOM and CRLF, fatal UTF-8, nonblank contract and byte bound', async t => {
  const f = await fixture(t)
  const absent = await f.read(f.m, group)
  assert.deepEqual(absent.versions, { groupRevision: null })
  assert.equal(absent.body, null)
  writeFileSync(f.groupFile, '')
  const empty = await f.read(f.m, group)
  assert.ok(empty.revision)
  assert.equal(empty.body, '')
  await assert.rejects(f.write(f.admin, group, 'x'), /VERSION_CONFLICT/)
  const body = '\uFEFF组\r\n' + 'a'.repeat(24)
  const result = await f.write(f.admin, group, body, empty.revision)
  assert.deepEqual(readFileSync(f.groupFile), Buffer.from(body))
  assert.equal((await f.read(f.m, group)).body, body)
  assert.ok(is('MemoryVersions', result.versions))
  assert.ok(Object.isFrozen(result.versions))
  assert.equal(empty.versions.groupRevision, empty.revision)
  await assert.rejects(f.write(f.admin, group, body + 'x', result.revision), /TOO_LARGE/)
  for (const invalid of ['', ' ', '\ud800'])
    await assert.rejects(f.write(f.admin, group, invalid, result.revision), /INVALID_INPUT/)
  writeFileSync(f.groupFile, 'x'.repeat(33))
  await assert.rejects(f.read(f.m, group), /TOO_LARGE/)
  writeFileSync(f.groupFile, Buffer.from([0xff]))
  await assert.rejects(f.read(f.m, group), /encoded data/)
  await assert.rejects(f.write(f.admin, group, 'x', result.revision))
  unlinkSync(f.groupFile)
  assert.equal((await f.read(f.m, group)).revision, null)
})

test('one CAS winner, durable revision, external edits and conditional replacement race', async t => {
  const f = await fixture(t)
  const results = await Promise.allSettled(['a', 'b'].map(body => f.write(f.m, member, body)))
  assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected'])
  assert.match(results[1].reason.message, /VERSION_CONFLICT/)
  const first = results[0].value
  await f.close()
  await f.open()
  assert.deepEqual(await f.read(f.m, member), first)
  const same = await f.write(f.m, member, 'a', first.revision)
  assert.notEqual(first.revision, same.revision)
  writeFileSync(f.memberFile, 'outside')
  await assert.rejects(f.write(f.m, member, 'lost', same.revision), /VERSION_CONFLICT/)
  const external = await f.read(f.m, member)
  assert.equal(external.author, null)
  assert.notEqual(external.contentHash, first.contentHash)
  f.beforeWrite = () => writeFileSync(f.memberFile, 'racing')
  await assert.rejects(f.write(f.m, member, 'lost', external.revision), /VERSION_CONFLICT/)
  assert.equal(readFileSync(f.memberFile, 'utf8'), 'racing')
})

test('scope rejects unreadable, sandbox denial and hard-linked targets without fallback', async t => {
  const f = await fixture(t)
  f.denyRead = true
  await assert.rejects(f.read(f.m, member), /SANDBOX/)
  await assert.rejects(f.write(f.m, member, 'x'), /SANDBOX/)
  f.denyRead = false
  f.denyWrite = true
  await assert.rejects(f.correct(group, 'x'), /PERMISSION/)
  f.denyWrite = false
  await f.write(f.m, member, 'own')
  linkSync(f.memberFile, f.groupFile)
  await assert.rejects(f.read(f.admin, group), /REDIRECT/)
  await assert.rejects(f.write(f.admin, group, 'x'), /REDIRECT/)
  assert.equal(readFileSync(f.memberFile, 'utf8'), 'own')
})

for (const state of ['active', 'paused']) {
  test('pending from ' + state + ' preserves read-only memory until rebind', async t => {
    const f = await fixture(t)
    const old = f.admin
    const g = await f.write(old, group, 'keep')
    const m = await f.write(f.m, member, 'mine')
    const original = f.revision
    const saved = () => f.store.transaction(tx => ({
      heads: tx.scan('memory.heads'), audit: tx.audit(),
    }))
    async function readOnly(reason, adminReason) {
      const before = await saved()
      await assert.rejects(f.write(f.m, member, 'x', m.revision), reason)
      await assert.rejects(f.correct(member, 'x', m.revision), reason)
      await assert.rejects(f.correct(group, 'x', g.revision), reason)
      await assert.rejects(f.write(old, group, 'x', g.revision), adminReason)
      await assert.rejects(f.write(f.m, group, 'x', g.revision))
      assert.deepEqual(await saved(), before)
      assert.equal(readFileSync(f.memberFile, 'utf8'), m.body)
      assert.equal(readFileSync(f.groupFile, 'utf8'), g.body)
      assert.deepEqual(await f.read(f.m, group), g)
      assert.deepEqual(await f.read(f.m, member), m)
      assert.deepEqual(await f.read(owner, member, id), m)
    }
    if (state === 'paused') {
      await f.cmd('pause')
      await readOnly(/PAUSED/, /PAUSED/)
    }
    await f.cmd('delete_admin_session', { sessionId: old.agent.session.id })
    assert.equal((await f.row()).record.state, 'pending_rebind')
    await readOnly(/PENDING_REBIND/, /FORBIDDEN/)
    await f.cmd('rebind')
    await assert.rejects(f.read(old, group))
    await assert.rejects(f.service.write(f.m, original,
      { ...member, body: 'stale', expectedRevision: m.revision }), /VERSION_CONFLICT/)
    assert.deepEqual(await f.read(f.admin, group), g)
    const next = await f.write(f.admin, group, 'continued', g.revision)
    assert.notEqual(g.author.bindingId, next.author.bindingId)
    const fixed = await f.correct(member, 'corrected', m.revision)
    await assert.rejects(f.write(f.m, member, 'stale', m.revision), /VERSION_CONFLICT/)
    assert.deepEqual(await f.read(f.m, member), fixed)
    await f.write(f.m, member, 'updated', fixed.revision)
  })
}

test('revocation retains bytes, rejoin requires explicit correction for old file', async t => {
  const f = await fixture(t)
  const prior = await f.write(f.m, member, 'old')
  await f.cmd('remove_member', { sessionId: id })
  await assert.rejects(f.read(f.m, member))
  await assert.rejects(f.read(f.m, group))
  await assert.rejects(f.write(f.m, member, 'x', prior.revision))
  assert.equal(readFileSync(f.memberFile, 'utf8'), 'old')
  await f.cmd('add_member', { sessionId: id })
  assert.equal((await f.read(owner, member, id)).body, 'old')
  await assert.rejects(f.read(f.m, member), /FORBIDDEN/)
  await assert.rejects(f.write(f.m, member, 'x', prior.revision), /FORBIDDEN/)
  const next = await f.correct(member, 'fresh', prior.revision)
  assert.notEqual(next.bindingId, prior.bindingId)
  assert.deepEqual(await f.read(f.m, member), next)
})

test('terminal cleanup CAS failure, restart, retry, exact replay and no resurrection', async t => {
  const f = await fixture(t)
  await f.write(f.m, member, 'retain')
  await f.write(f.admin, group, 'remove')
  const request = { groupId, canonical: f.canonical, revision: f.revision }
  assert.equal(await f.clean(request), false)
  f.failRemove = true
  assert.equal((await f.cmd('delete_group', { confirmed: true })).cleanup, 'pending')
  assert.equal(readFileSync(f.groupFile, 'utf8'), 'remove')
  await assert.rejects(f.read(owner, group), /DELETED/)
  await f.close()
  await f.open()
  f.failRemove = false
  assert.equal(await f.clean(request), false)
  assert.equal((await f.cmd('retry_cleanup')).cleanup, 'complete')
  assert.equal(existsSync(f.groupFile), false)
  assert.equal(await f.clean({ ...request, revision: f.revision }), true)
  assert.equal(readFileSync(f.memberFile, 'utf8'), 'retain')
  writeFileSync(f.groupFile, 'residual')
  await assert.rejects(f.write(f.admin, group, 'new'), /DELETED/)
  await assert.rejects(f.read(f.m, member), /DELETED/)
  await assert.rejects(f.cmd('create'))
})

test('verified absence completes deletion directly', async t => {
  const f = await fixture(t)
  assert.equal((await f.cmd('delete_group', { confirmed: true })).cleanup, 'complete')
})

test('scope is pinned to target session and profile even for owner corrections', async t => {
  const f = await fixture(t)
  await f.read(f.m, group)
  assert.equal(f.policy.binding.sessionId, f.admin.agent.session.id)
  await f.correct(member, 'correct')
  assert.equal(f.policy.operation, 'correct_memory')
  assert.equal(f.policy.binding.sessionId, id)
  f.wrongProfile = true
  await assert.rejects(f.read(f.m, member), /location_mismatch/)
  await assert.rejects(f.write(f.admin, group, 'x'), /location_mismatch/)
  assert.equal(existsSync(f.groupFile), false)
})

test('loss of fence after publication leaves intent and no false success or overwrite', async t => {
  const f = await fixture(t)
  f.interrupt = true
  await assert.rejects(f.correct(group, 'published'), /UNVERIFIED/)
  f.valid = true
  f.interrupt = false
  const audit = await f.store.transaction(tx => tx.audit())
  const phases = audit.filter(({ value }) => value.operation === 'correct_memory')
  assert.deepEqual(phases.map(({ value }) => value.phase), ['intent'])
  const observed = await f.read(f.m, group)
  assert.equal(observed.author, null)
  assert.equal(observed.body, 'published')
  await assert.rejects(f.correct(group, 'stale'), /VERSION_CONFLICT/)
})
