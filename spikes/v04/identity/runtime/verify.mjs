import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { win32 } from 'node:path'
import { is } from '../../../../packages/contracts/index.js'

const raw = readFileSync(new URL('../../../../evidence/v04/M1.1/runtime.ndjson', import.meta.url), 'utf8')
assert.doesNotMatch(raw, /token=(?!\[redacted\])/i)
const rows = raw.trim().split('\n').map(line => JSON.parse(line))
const events = rows.filter(r => r.line?.startsWith('M11 ')).map(r => JSON.parse(r.line.slice(4)))
const all = step => events.filter(e => e.step === step)
function one(step, predicate = () => true) {
  const matches = all(step).filter(predicate)
  assert.equal(matches.length, 1, step)
  return matches[0]
}
const { home } = rows[0]
assert.match(home, /\\.tmp\\v04-m11r-[\w-]+$/)
const host = one('host')
assert.equal(host.version, '0.4.0-rc.2')
assert.equal(host.profile, win32.join(home, 'profiles/web'))
assert.equal(host.base, 'file:///' + host.profile.replaceAll('\\', '/') + '/')
const seed = one('seed')
const cwd = win32.join(home, 'work')
assert.equal(seed.root, win32.join(cwd, '.dsh/groups'))
const created = all('created')
const ids = created.map(e => e.sessionId)
assert.equal(ids.length, 3)
assert.equal(new Set(ids).size, 3)
const [admin, member, outsider] = ids
assert.equal(seed.admin, admin)
assert.equal(seed.member, member)
for (const e of created) {
  assert.equal(e.cwd, cwd)
  assert.equal(e.preset, 'standard')
  assert.ok(e.workspace && e.workspace === created[0].workspace)
}
assert.equal(one('execute', e => !e.id).result.code, 'CALLER_UNAVAILABLE')
const expected = {
  admin: 'admin', member: 'member', shared: 'none',
  'forge-sessionId': 'INVALID_INPUT', 'forge-role': 'INVALID_INPUT', 'forge-cwd': 'INVALID_INPUT',
  return: 'member', 'missing-binding': 'unknown', remote: 'UNVERIFIED', move: 'UNVERIFIED',
  'missing-directory': 'UNVERIFIED', alias: 'member', replacement: 'UNVERIFIED'
}
const turns = all('events')
assert.deepEqual(turns.map(e => e.label), Object.keys(expected))
assert.equal(new Set(turns.map(e => e.id)).size, turns.length)
assert.equal(all('execute').length, turns.length + 1)
for (const { label, id, sessionId, call, message, end } of turns) {
  const delta = one('delta', e => e.id === id)
  const exec = one('execute', e => e.id === id)
  assert.equal(delta.declared, true)
  assert.equal(sessionId, label === 'admin' ? admin : label === 'shared' || label.startsWith('forge-') ? outsider : member)
  assert.equal(exec.session, sessionId)
  assert.equal(call.callId, id)
  assert.equal(call.name, 'group_self_check')
  assert.deepEqual(JSON.parse(call.arguments), delta.args)
  assert.deepEqual(exec.args, delta.args)
  assert.equal(message.toolCallId, id)
  assert.equal(message.isError, false)
  assert.equal(end.reason.kind, 'completed')
  const result = JSON.parse(message.content[0].text)
  assert.deepEqual(result, exec.result)
  assert.ok(is('SelfCheckOutput', result))
  assert.equal(result.ok ? result.value[0].identity.role : result.code, expected[label])
  const snapshots = all('snapshot').filter(e => e.callId === id)
  assert.deepEqual(snapshots.map(e => e.root), result.ok ? [seed.root] : [])
  if (label.startsWith('forge-')) {
    assert.deepEqual(Object.keys(exec.args), [label.slice(6)])
    continue
  }
  const owner = all('owner').find(e => e.callId === id)
  assert.equal(owner.sessionId, sessionId)
  assert.equal(owner.headerId, sessionId)
  assert.equal(owner.workspace, created[0].workspace)
  assert.equal(owner.base, host.base)
  assert.equal(owner.remote?.id, label === 'remote' ? 'offline-probe' : undefined)
  const scopes = all('scope').filter(e => e.callId === id)
  if (label === 'remote' || label === 'missing-directory') {
    assert.equal(scopes.length, 0)
    if (label === 'remote') assert.equal(owner.remote.cwd, cwd)
    assert.equal(one('denied', e => e.callId === id).error,
      label === 'remote' ? 'unsupported host' : 'missing directory')
  } else if (!result.ok) {
    assert.notEqual(scopes[0].location.directoryId, seed.location.directoryId)
    assert.equal(scopes[0].path, label === 'replacement' ? cwd : win32.join(home, 'moved'))
  } else {
    assert.deepEqual(scopes[0].location, seed.location)
    assert.equal(scopes[0].path, cwd)
    assert.equal(result.value.length, 1)
    const { identity } = result.value[0]
    assert.equal(identity.evidence, label === 'missing-binding' ? 'unknown' : 'file_and_host_verified')
    if (label === 'shared') assert.equal(identity.reason, 'no_binding')
  }
}
assert.equal(one('junction').resolved, cwd)
one('ready')
assert.ok(rows.some(r => r.root === 401))
const last = rows.at(-1)
assert.ok(last.pid && last.announced && !last.failed && last.signal === 'SIGTERM')
console.log('PASS', turns.length, 'DSH turns + missing context, Web denial and CLI exit')
