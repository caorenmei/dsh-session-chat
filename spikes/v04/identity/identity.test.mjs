import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { is, canonicalBytes } from '../../../packages/contracts/index.js'
import { ProbeHost } from './host.mjs'
import { Target, Signer, bindingFile } from './files.mjs'

const scratch = fileURLToPath(new URL('../../../.tmp/', import.meta.url))
const exact = bindingFile('M')
const verified = 'file_and_host_verified'
const member = { role: 'member', evidence: verified, state: 'active' }
const none = { role: 'none', evidence: verified, state: 'active', reason: 'no_binding' }

function fixture(t) {
  fs.mkdirSync(scratch, { recursive: true })
  const root = fs.mkdtempSync(join(scratch, 'v04-m11-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const host = new ProbeHost()
  function target(handle, executionHostId, directoryId) {
    const path = join(root, handle)
    fs.mkdirSync(path)
    const value = new Target(path, { executionHostId, directoryId })
    host.targets.set(handle, value)
    return value
  }
  const a = target('a', 'host1', 'canonical')
  const b = target('b', 'host1', 'bound')
  const c = target('c', 'host1', 'Bound')
  const d = target('d', 'host2', 'bound')
  for (const [id, handle] of Object.entries({ A: 'a', M: 'b', N: 'b', X: 'c', Y: 'd', Z: 'a' }))
    host.sessions.set(id, { handle, status: 'live' })
  host.create('g', 'A', ['M'])
  const check = host.toolFor('M')
  function identity(id = 'M') {
    const result = host.toolFor(id)({ groupId: 'g' })
    assert.equal(result.ok, true)
    return result.value[0].identity
  }
  return { host, a, b, c, d, check, identity }
}

function uncertain(value, reason) {
  assert.equal(value.role, 'unknown')
  assert.equal(value.state, 'unverified')
  if (reason) assert.equal(value.reason, reason)
}

function snapshot(target) {
  return fs.readdirSync(target.root, { recursive: true }).sort().map(name => {
    const path = join(target.root, name)
    const stat = fs.statSync(path, { bigint: true })
    return [name, stat.mtimeNs, stat.isFile() && fs.readFileSync(path)]
  })
}

test('minimal readonly output, shared directories, filtering and indistinguishable unrelated IDs', t => {
  const { host, a, b, check, identity } = fixture(t)
  host.create('second', 'Z', ['N'])
  host.create('hidden', 'X', [])
  fs.writeFileSync(join(b.root, 'group.md'), 'private memory')
  const before = [snapshot(a), snapshot(b), structuredClone(host.records)]
  assert.deepEqual(identity('A'), { ...member, role: 'admin' })
  assert.deepEqual(identity('Z'), none)
  assert.deepEqual(identity('N'), none)
  assert.deepEqual(check().value.sort((x, y) => x.groupId.localeCompare(y.groupId)), [
    { groupId: 'g', identity: member }, { groupId: 'second', identity: none }
  ])
  assert.deepEqual(check({ groupId: 'g' }), { ok: true, value: [{ groupId: 'g', identity: member }] })
  for (const groupId of ['hidden', 'missing'])
    assert.deepEqual(check({ groupId }), { ok: false, code: 'FORBIDDEN' })
  assert.deepEqual([snapshot(a), snapshot(b), host.records], before)
})

test('off-band session only, no asserted identity, paths, targets or operations', t => {
  const { host } = fixture(t)
  for (const key of ['sessionId', 'role', 'cwd', 'location', 'caller', 'executionHostId', 'join', 'repair'])
    assert.deepEqual(host.toolFor('N')({ groupId: 'g', [key]: 'A' }), { ok: false, code: 'INVALID_INPUT' })
  assert.equal(host.toolFor('missing')().code, 'CALLER_UNAVAILABLE')
  host.sessions.get('M').handle = 'unresolved'
  assert.deepEqual(host.toolFor('M')(), { ok: false, code: 'UNVERIFIED' })
})

test('opaque group/session identifiers are contained, including separators and dot segments', t => {
  const { host, b } = fixture(t)
  host.sessions.set('../M', { handle: 'b', status: 'live' })
  host.create('../g', 'Z', ['../M'])
  assert.deepEqual(host.toolFor('../M')({ groupId: '../g' }).value[0].identity, member)
  assert.throws(() => b.write('g', '../group.json', Buffer.from('x')))
  assert.ok(fs.readdirSync(b.root).every(name => /^g-[0-9a-f]+$/.test(name)))
})

test('canonical input bytes, protected suite and key, strict envelope decoding', t => {
  const { host, b, identity } = fixture(t)
  const path = b.path('g', exact)
  const raw = fs.readFileSync(path, 'utf8')
  const { input, signature } = JSON.parse(raw)
  const { keyId, payload, algorithm } = input
  const reordered = { payload, algorithm, keyId }
  assert.deepEqual(canonicalBytes(input), canonicalBytes(reordered))
  fs.writeFileSync(path, JSON.stringify({ input: reordered, signature }))
  assert.deepEqual(identity(), member)
  for (const edit of [
    raw.replace(algorithm, 'other'), raw.replace(keyId, 'unknown'),
    raw.replace('"revision":1', '"revision":1,"revision":1'),
    raw.replace('"revision":1', '"revision":1.00000000000000001'),
    raw.replace('"0.4"', '"0.5"'), Buffer.concat([Buffer.from([255]), Buffer.from(raw)]),
    raw.replace(signature, signature + '=')
  ]) {
    fs.writeFileSync(path, edit)
    uncertain(identity())
  }
})

for (const [field, value] of [['role', 'admin'], ['sessionId', 'N'], ['bindingId', 'other']]) {
  test('external and freshly signed mismatched ' + field, t => {
    const { host, b, identity } = fixture(t)
    const path = b.path('g', exact)
    const envelope = JSON.parse(fs.readFileSync(path))
    const doc = envelope.input.payload
    doc.binding[field] = value
    if (field === 'role') doc.binding.location = doc.canonical
    assert.ok(is('SignatureEnvelope', envelope))
    fs.writeFileSync(path, JSON.stringify(envelope))
    uncertain(identity(), 'invalid_signature')
    fs.writeFileSync(path, host.signer.encode(doc))
    uncertain(identity(), 'binding_mismatch')
    assert.deepEqual(identity('N'), none)
  })
}

test('signed roster, descriptor, canonical binding and discovery must agree with Host', t => {
  const { host, a, b, identity } = fixture(t)
  for (const [target, file, change] of [
    [a, 'roster.json', p => { p.entries[1].bindingId = 'other' }],
    [a, 'group.json', p => { p.adminSessionId = 'M' }],
    [a, exact, p => { p.groupId = 'other' }],
    [b, 'discovery.json', p => { p.canonical = b.location }]
  ]) {
    const path = target.path('g', file)
    const saved = fs.readFileSync(path)
    const doc = host.signer.decode(saved)
    change(doc)
    fs.writeFileSync(path, host.signer.encode(doc))
    uncertain(identity(), 'binding_mismatch')
    fs.writeFileSync(path, saved)
    assert.deepEqual(identity(), member)
  }
})

test('same session with copied files at different directory or host, and real directory alias', t => {
  const { host, b, c, d, check, identity } = fixture(t)
  const session = host.sessions.get('M')
  for (const target of [c, d]) {
    fs.cpSync(b.root, target.root, { recursive: true })
    session.handle = target === c ? 'c' : 'd'
    uncertain(identity(), 'location_mismatch')
  }
  session.handle = 'b'
  const moved = b.root + '-original'
  fs.renameSync(b.root, moved)
  fs.symlinkSync(moved, b.root, 'junction')
  assert.deepEqual(check(), { ok: false, code: 'UNVERIFIED' })
})

test('missing, truncated or non-file documents give unknown, never repair or revoke', t => {
  const { host, a, b, identity } = fixture(t)
  const records = structuredClone(host.records)
  for (const [target, file] of [[a, 'group.json'], [a, 'roster.json'], [a, exact],
    [b, 'discovery.json'], [b, exact]]) {
    const path = target.path('g', file)
    const saved = fs.readFileSync(path)
    fs.unlinkSync(path)
    uncertain(identity(), 'unreadable')
    if (file === 'discovery.json') uncertain(identity('N'))
    assert.equal(fs.existsSync(path), false)
    fs.mkdirSync(path)
    uncertain(identity())
    fs.rmdirSync(path)
    fs.writeFileSync(path, saved.subarray(0, 20))
    uncertain(identity())
    assert.equal(fs.statSync(path).size, 20)
    fs.writeFileSync(path, saved)
    assert.deepEqual(identity(), member)
  }
  assert.deepEqual(host.records, records)
})

test('missing pin, wrong public key, unknown signer and lost Host record', t => {
  const { host, b, identity } = fixture(t)
  const pin = host.signer.pinned
  host.signer.pinned = undefined
  uncertain(identity(), 'missing_key')
  assert.equal(identity().evidence, 'file_only')
  host.signer.pinned = new Signer().pinned
  uncertain(identity(), 'invalid_signature')
  host.signer.pinned = pin
  const path = b.path('g', exact)
  const saved = fs.readFileSync(path)
  fs.writeFileSync(path, new Signer().encode(host.signer.decode(saved)))
  uncertain(identity(), 'missing_key')
  fs.writeFileSync(path, saved)
  host.records.delete('g')
  uncertain(identity(), 'missing_record')
  assert.equal(identity().evidence, 'file_only')
})

test('replay of one old document or an entire signed snapshot cannot roll back revision', t => {
  const { host, a, b, identity } = fixture(t)
  const old = [a, b].flatMap(target => snapshot(target).filter(row => row[2])
    .map(([name, , data]) => [join(target.root, name), data]))
  host.advance('g')
  assert.deepEqual(identity(), member)
  for (const [path, data] of old) {
    const current = fs.readFileSync(path)
    fs.writeFileSync(path, data)
    uncertain(identity(), 'revision_mismatch')
    fs.writeFileSync(path, current)
  }
  assert.deepEqual(identity(), member)
  for (const [path, data] of old) fs.writeFileSync(path, data)
  uncertain(identity(), 'revision_mismatch')
})

test('canonical directory member, archive, uncertainty, pause and live revalidation', t => {
  const { host, identity } = fixture(t)
  host.create('local', 'A', ['Z'])
  const local = host.toolFor('Z')
  const result = () => local({ groupId: 'local' }).value[0].identity
  assert.deepEqual(result(), member)
  assert.deepEqual(identity('Z'), none)
  host.sessions.get('Z').status = 'archived'
  assert.equal(result().reason, 'archived')
  host.sessions.get('Z').status = 'unknown'
  uncertain(result(), 'session_unknown')
  host.sessions.get('Z').status = 'live'
  host.records.get('local').paused = true
  assert.deepEqual(result(), { ...member, state: 'paused' })
  host.sessions.delete('A')
  uncertain(result(), 'session_unknown')
})

test('valid discovery at a new target cannot move an existing Host binding', t => {
  const { host, b, c, identity } = fixture(t)
  fs.cpSync(b.root, c.root, { recursive: true })
  const path = c.path('g', 'discovery.json')
  const discovery = host.signer.decode(fs.readFileSync(path))
  fs.writeFileSync(path, host.signer.encode({ ...discovery, location: c.location }))
  host.sessions.get('M').handle = 'c'
  uncertain(identity(), 'location_mismatch')
  host.sessions.get('M').handle = 'a'
  uncertain(identity(), 'location_mismatch')
})

test('lost group folder remains associated via Host, never inferred absent', t => {
  const { b, identity } = fixture(t)
  fs.rmSync(join(b.root, 'g-67'), { recursive: true })
  uncertain(identity())
  uncertain(identity('N'))
  assert.deepEqual(fs.readdirSync(b.root), [])
})

test('remove and rejoin change generations, reject old binding even re-signed at new revision', t => {
  const { host, b, identity } = fixture(t)
  const path = b.path('g', exact)
  const old = host.signer.decode(fs.readFileSync(path))
  host.advance('g', 'remove', 'M')
  assert.deepEqual(identity(), { ...none, reason: 'removed' })
  assert.throws(() => host.advance('g', 'remove', 'A'))
  host.advance('g', 'rejoin', 'M')
  assert.deepEqual(identity(), member)
  const group = host.records.get('g')
  assert.equal(group.revoked.get(old.binding.bindingId).revision, 2)
  assert.notEqual(old.binding.bindingId, group.entries[1].bindingId)
  fs.writeFileSync(path, host.signer.encode({ ...old, revision: group.revision }))
  uncertain(identity(), 'binding_mismatch')
})

test('terminal Host record survives loss of signed tombstone and stale active files', t => {
  const { host, a, identity } = fixture(t)
  host.terminate('g')
  assert.deepEqual(identity(), { role: 'none', state: 'deleted', evidence: verified, reason: 'deleted' })
  fs.unlinkSync(a.path('g', 'tombstone.json'))
  uncertain(identity())
  assert.throws(() => host.advance('g'), /CONFLICT/)
  assert.throws(() => host.create('g', 'A', []), /CONFLICT/)
  assert.equal(host.deleted.get('g').revision, 2)
})

test('archived, unknown and permanently absent admin are distinct, pending requires valid files', t => {
  const { host, a, identity } = fixture(t)
  const admin = host.sessions.get('A')
  admin.status = 'archived'
  assert.deepEqual(identity(), { ...member, state: 'paused' })
  assert.equal(identity('A').reason, 'archived')
  admin.status = 'unknown'
  uncertain(identity(), 'session_unknown')
  admin.status = 'absent'
  assert.deepEqual(identity(), { ...member, state: 'pending_rebind' })
  assert.equal(identity('A').reason, 'session_deleted')
  assert.equal(identity('Z').role, 'none')
  fs.unlinkSync(a.path('g', 'group.json'))
  uncertain(identity())
})

test('interruption leaves old target intact, create and replacement conflicts preserve external bytes', t => {
  const { a, b, identity } = fixture(t)
  const before = snapshot(b).filter(row => row[2])
  const data = Buffer.from('staged')
  assert.throws(() => b.write('g', exact, data, () => { throw Error('interrupt') }), /interrupt/)
  assert.deepEqual(snapshot(b).filter(row => row[2]), before)
  assert.deepEqual(identity(), member)
  for (const [target, file] of [[b, 'group.json'], [a, 'roster.json']]) {
    const path = target.path('g', file)
    assert.throws(() => target.write('g', file, data, () => fs.writeFileSync(path, 'external')),
      /VERSION_CONFLICT/)
    assert.equal(fs.readFileSync(path, 'utf8'), 'external')
  }
})

test('partial multi-file publication cannot advance Host or verify mixed generations', t => {
  const { host, a, identity } = fixture(t)
  fs.writeFileSync(a.path('g', 'roster.json'), 'external')
  assert.throws(() => host.advance('g'), /VERSION_CONFLICT/)
  assert.equal(host.records.get('g').revision, 1)
  uncertain(identity(), 'revision_mismatch')
})
