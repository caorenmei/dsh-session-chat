import test from 'node:test'
import assert from 'node:assert/strict'
import { createPublicKey, verify } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { canonicalBytes, is } from '../../../packages/contracts/index.js'
import { dshResolver, loadKey, nativeLocation, provisionKey } from '../../../src/host/identity/index.js'
import { home, remote, group, dir, discovery, exact, fixture, setup } from './fixture.js'

const valid = 'file_and_host_verified'
function uncertain(value) {
  assert.ok(is('Identity', value))
  assert.equal(value.role, 'unknown')
}
const descriptor = dir + 'group.json'
const roster = dir + 'roster.json'
const tombstone = dir + 'tombstone.json'

test('profile cwd permits private keys outside registered workspaces', async t => {
  const {config} = await setup(t)
  const base = process.cwd()
  try {
    process.chdir(config.dataDir)
    const dataDir = join(config.dataDir,'groups-v04')
    mkdirSync(dataDir,{mode:0o700})
    const paths = {...config,dataDir}
    const pin = provisionKey(paths)
    assert.equal(loadKey(paths,pin).keyId,pin)
    assert.throws(() => provisionKey({dataDir,workspaces:[config.dataDir]}),/unsafe_directory/)
  } finally { process.chdir(base) }
})

test('explicit provisioning, independent Ed25519 verification, restart and external pin', async t => {
  const { config, pin, local, ports, work } = await setup(t)
  assert.deepEqual(readdirSync(work), [])
  assert.throws(() => provisionKey(config), /EEXIST/)
  assert.throws(() => provisionKey({ ...config, dataDir: work }), /unsafe_directory/)
  assert.throws(() => provisionKey({ ...config, workspaces: [config.dataDir] }), /unsafe_directory/)
  assert.throws(() => loadKey(config, 'replacement'), /missing_key/)
  const raw = local.read(descriptor)
  const { input, signature } = JSON.parse(raw)
  const key = createPublicKey({ key: readFileSync(join(config.dataDir, 'identity-v1.pk8')),
    type: 'pkcs8', format: 'der' })
  assert.ok(verify(null, canonicalBytes(input), key, Buffer.from(signature, 'base64url')))
  assert.equal(input.keyId, pin)
  assert.equal(input.algorithm, 'Ed25519.DSH.identity.v04')
  assert.deepEqual(ports.key().decode(raw), input.payload)
  assert.deepEqual(Object.keys(ports.key()), ['keyId', 'encode', 'decode'])
})

test('missing, damaged and replaced keys never regenerate or grant, restoration retries', async t => {
  const { config, query, change } = await setup(t)
  const path = join(config.dataDir, 'identity-v1.pk8')
  const original = readFileSync(path)
  renameSync(path, path + '.saved')
  assert.equal((await query()).evidence, 'file_only')
  await assert.rejects(change('refresh'), /missing_key/)
  provisionKey(config)
  uncertain(await query())
  writeFileSync(path, Buffer.concat([original, Buffer.from('!')]))
  assert.equal((await query()).reason, 'missing_key')
  writeFileSync(path, original)
  assert.equal((await query()).role, 'member')
})

test('strict wire format, domain and signature mutations', async t => {
  const { local, ports } = await setup(t)
  const raw = local.read(descriptor)
  const signer = ports.key()
  const { input, signature } = JSON.parse(raw)
  for (const bytes of [Buffer.concat([Buffer.from([0xff]), raw]), Buffer.from(raw + '\n'),
    Buffer.from(raw.toString().replace('"revision":2', '"revision":2,"revision":2')),
    Buffer.from(raw.toString().replace('"revision":2', '"revision":2.00000000000000001')),
    Buffer.from(JSON.stringify({ input, signature: signature + '=' })),
    ...[{ algorithm: 'Ed25519' }, { keyId: 'other' }, { payload: { ...input.payload, version: '0.5' } }]
      .map(x => Buffer.from(JSON.stringify({ input: { ...input, ...x }, signature })))])
    assert.throws(() => signer.decode(bytes))
  for (let i = 0; i < raw.length; i += 5) {
    const mutation = Buffer.from(raw)
    mutation[i] ^= 1 << (i % 8)
    assert.throws(() => signer.decode(mutation))
  }
})

test('native aliases converge and a replacement at the same path changes identity', t => {
  const { work } = fixture(t)
  const real = join(work, 'original')
  const alias = join(work, 'alias')
  mkdirSync(real)
  symlinkSync(real, alias, 'junction')
  const before = nativeLocation('local', real)
  assert.deepEqual(nativeLocation('local', alias), before)
  renameSync(real, real + '-old')
  assert.throws(() => nativeLocation('local', alias))
  mkdirSync(real)
  assert.notDeepEqual(nativeLocation('local', alias), before)
  assert.throws(() => nativeLocation(undefined, real))
})

test('runtime-only caller, minimal identity, same cwd discovery and multiple groups', async t => {
  const { api, query, exec, local, ctx } = await setup(t)
  assert.deepEqual(await query('a'), { role: 'admin', state: 'active', evidence: valid })
  assert.deepEqual(await query(), { role: 'member', state: 'active', evidence: valid })
  assert.deepEqual(await query('x'), { role: 'none', state: 'active', evidence: valid, reason: 'no_binding' })
  uncertain(await api.query({ agent: { session: { id: 'a' } } }, group))
  uncertain(await api.query({ ...exec('m'), host: 'contradiction' }, group))
  assert.equal((await api.query({ ...exec('x'), sessionId: 'a' }, group)).role, 'none')
  await api.change('群/..', null, { action: 'create', adminSessionId: 'new', canonical: home })
  assert.deepEqual(await api.discover(exec('x')), [group, '群/..'])
  assert.ok([...local.data.keys()].every(path => /^g-[a-f0-9]+\/[a-z0-9-]+\.json$/.test(path)))
  local.data.clear()
  assert.deepEqual(await api.discover(exec('x')), [group, '群/..'])
  uncertain(await query('x'))
  ctx.baseUrl = 'different'
  uncertain(await query())
})

test('wrong host with identical directory, case, copy, unowned and unresolved never grant', async t => {
  const { facts, other, local, query, ports } = await setup(t)
  for (const location of [home, { ...remote, directoryId: 'work' }, null, {}]) {
    facts.m.location = location
    uncertain(await query())
  }
  facts.m.location = remote
  for (const bad of [{ profileId: 'x' }, { owned: false }, { status: 'unknown' }, { sessionId: 'a' }]) {
    const original = facts.m
    facts.m = { ...original, ...bad }
    uncertain(await query())
    facts.m = original
  }
  other.data = new Map(local.data)
  uncertain(await query())
  ports.files = () => local
  assert.equal((await query()).state, 'conflict')
})

test('Host record loss, file changes and outages invalidate immediately without repairs', async t => {
  const { query, other, local, store, record } = await setup(t)
  const before = record()
  store.records.clear()
  assert.deepEqual(await query(), { role: 'unknown', state: 'unverified',
    evidence: 'file_only', reason: 'missing_record' })
  store.records.set(group, before)
  for (const target of [other, local]) {
    target.offline = true
    uncertain(await query())
    target.offline = false
    for (const [path, raw] of [...target.data]) {
      target.data.delete(path)
      uncertain(await query())
      assert.ok(!target.data.has(path))
      target.data.set(path, Buffer.from('garbage'))
      uncertain(await query())
      target.data.set(path, raw)
      assert.equal((await query()).role, 'member')
    }
  }
})

test('valid signatures cannot override independent Host claims', async t => {
  const { query, local, other, ports, record } = await setup(t)
  const signer = ports.key()
  for (const [target, path, mutate] of [
    [local, descriptor, p => p.adminSessionId = 'x'],
    [local, roster, p => p.entries[1].bindingId = 'different'],
    [local, discovery, p => p.groupId = 'other'],
    [other, discovery, p => p.canonical = remote],
    [other, exact, p => p.binding.sessionId = 'x'],
    [local, exact, p => p.binding.location = home],
    [local, dir + 'b-61.json', p => p.binding.role = 'member'],
  ]) {
    const raw = target.read(path)
    const claim = signer.decode(raw)
    mutate(claim)
    target.data.set(path, signer.encode(claim))
    assert.equal((await query()).state, 'conflict')
    target.data.set(path, raw)
  }
  record().revoked.push({ ...record().entries[1], revision: 2 })
  uncertain(await query())
})

test('live pause causes, member archive, confirmed admin absence and pending rebind', async t => {
  const { facts, query, record, change } = await setup(t)
  record().state = 'paused'
  assert.equal((await query()).state, 'paused')
  record().state = 'active'
  facts.a.status = 'archived'
  assert.equal((await query()).state, 'paused')
  assert.equal((await query('a')).reason, 'archived')
  facts.m.status = 'archived'
  assert.equal((await query()).reason, 'archived')
  facts.m.status = 'live'
  facts.a.status = 'unknown'
  uncertain(await query())
  facts.a.status = 'absent'
  assert.deepEqual(await query(), { role: 'member', state: 'pending_rebind', evidence: valid })
  assert.equal(record().state, 'active')
  record().state = 'pending_rebind'
  await assert.rejects(change('rebind', { sessionId: 'm' }))
  await change('rebind', { sessionId: 'new' })
  assert.equal((await query('new')).role, 'admin')
  assert.equal((await query()).role, 'member')
  facts.a.status = 'live'
  assert.equal((await query('a')).reason, 'removed')
})

test('fresh rejoin generation rejects delayed removal, isolated replay and whole backup', async t => {
  const { change, facts, local, other, query, record, api } = await setup(t)
  const prior = record().entries[1]
  const snapshots = [new Map(local.data), new Map(other.data)]
  await assert.rejects(change('remove', record().entries[0]))
  await change('remove', prior)
  facts.m.location = home
  assert.equal((await query()).reason, 'removed')
  facts.m.location = remote
  uncertain(await query())
  const current = await change('add', { sessionId: 'm' })
  assert.notEqual(current.bindingId, prior.bindingId)
  await assert.rejects(change('remove', prior))
  await assert.rejects(api.change(group, 2, { action: 'refresh' }), /VERSION_CONFLICT/)
  assert.equal((await query()).role, 'member')
  for (const [index, target] of [local, other].entries()) {
    for (const [path, raw] of snapshots[index]) {
      const latest = target.read(path)
      target.data.set(path, raw)
      assert.equal((await query()).reason, 'revision_mismatch')
      target.data.set(path, latest)
    }
  }
  ;[local.data, other.data] = snapshots
  uncertain(await query())
  await assert.rejects(change('refresh'))
})

test('create guard, interruption, external edit during CAS and partial publication', async t => {
  const { local, record, create, change, query } = fixture(t)
  local.data.set(descriptor, Buffer.from('external'))
  await assert.rejects(create(), /VERSION_CONFLICT/)
  assert.equal(record(), undefined)
  local.data.clear()
  local.interrupt = () => { throw Error('interrupted') }
  await assert.rejects(create(), /interrupted/)
  assert.equal(local.data.size, 0)
  delete local.interrupt
  await create()
  local.interrupt = path => {
    if (path === roster) local.data.set(path, Buffer.from('edit'))
  }
  await assert.rejects(change('refresh'), /VERSION_CONFLICT/)
  assert.equal(record().revision, 1)
  assert.equal(local.read(roster).toString(), 'edit')
  uncertain(await query('a'))
})

test('Host commit refusal and terminal tombstone both block use', async t => {
  const { store, change, local, query, record, create } = await setup(t)
  store.fail = true
  await assert.rejects(change('terminate'), /VERSION_CONFLICT/)
  assert.equal(record().state, 'active')
  uncertain(await query())
  store.fail = false
  local.interrupt = () => assert.fail('must not rewrite a surviving tombstone')
  await change('terminate')
  assert.deepEqual(await query(), { role: 'none', state: 'deleted', evidence: valid, reason: 'deleted' })
  local.data.delete(tombstone)
  uncertain(await query())
  await assert.rejects(change('refresh'))
  await assert.rejects(create())
  assert.equal(record().state, 'deleted')
})

test('DSH resolver refuses unconfirmed hosts, stale handles, unknown ownership and false absence', async t => {
  const { ports, ctx, query, facts } = await setup(t)
  let cwd = 'Work'
  let host = 'local'
  ctx.workingDirectory = { get: () => cwd, host: () => host }
  const options = {
    profileId: 'p', baseUrl: ctx.baseUrl,
    inspect: id => ({ ...facts[id], agentPreset: 'standard' }),
    locate: ({ session, host }) => host === 'local' ? facts[session.id].location : undefined,
  }
  ports.resolve = dshResolver(ctx, options)
  assert.equal((await query()).role, 'member')
  host = undefined
  uncertain(await query())
  host = 'local'
  facts.a.status = 'absent'
  uncertain(await query())
  facts.a.status = 'live'
  facts.a.owned = false
  uncertain(await query())
  facts.a.owned = true
  ports.resolve = dshResolver(ctx, { ...options, locate: () => { cwd += '!'; return remote } })
  uncertain(await query())
})

test('mid-read edit, session move, Host revision race and disposal withhold results', async t => {
  const { local, other, query, facts, record, ports } = await setup(t)
  const raw = local.read(descriptor)
  const read = other.read.bind(other)
  for (const interrupt of [
    () => local.data.delete(descriptor),
    () => { facts.m.location = home },
    () => { record().revision++ },
  ]) {
    other.read = path => {
      if (path === exact) interrupt()
      return read(path)
    }
    uncertain(await query())
    local.data.set(descriptor, raw)
    facts.m.location = remote
    record().revision = 2
  }
  other.read = read
  assert.equal((await query()).role, 'member')
  ports.signal = AbortSignal.abort()
  uncertain(await query())
})

test('one writer wins a generation and disposal during publication cannot accept', async t => {
  const { api, record, query, local, ports, change } = await setup(t)
  const refresh = () => api.change(group, 2, { action: 'refresh' })
  const results = await Promise.allSettled([refresh(), refresh()])
  assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected'])
  assert.equal(record().revision, 3)
  const controller = new AbortController()
  ports.signal = controller.signal
  local.interrupt = () => controller.abort()
  await assert.rejects(change('refresh'), /abort/i)
  assert.equal(record().revision, 3)
  delete ports.signal
  uncertain(await query())
})
