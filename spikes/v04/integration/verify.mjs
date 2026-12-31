import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const dir = resolve(import.meta.dirname, '../../../evidence/v04/M1.3')
function read(stage) {
  const rows = readFileSync(resolve(dir, stage + '.ndjson'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.ok(rows.at(-1).announced && !rows.at(-1).failed)
  const steps = rows.filter(r => r.line?.startsWith('M13 ')).map(r => JSON.parse(r.line.slice(4)))
  const step = name => steps.find(s => s.step === name)
  const dom = name => rows.find(r => r.label === name).dom
  if (stage !== 'restart') {
    assert.ok(rows.some(r => r.path === '/' && r.status === 200))
    assert.ok(rows.some(r => r.chromeClosed && r.result[0] === 0))
    const click = rows.findIndex(r => r.clicked === '继续')
    assert.ok(click > 0)
    for (const marker of ['factory','applied','header registered','pane registered'])
      assert.ok(rows.slice(0, click).some(r => r.console === 'M13 ' + marker))
    for (const { label } of rows.filter(r => r.label))
      assert.ok(readFileSync(resolve(dir, label + '.png')).length > 1000)
  }
  return { rows, steps, step, dom }
}
const control = read('control')
assert.match(control.dom('control-initial').text, /预览版说明/)
assert.match(control.dom('control-after').text, /登录 DeepSeek 账号/)
const { rows, steps, step, dom } = read('seed')
const { ids } = step('host')
assert.notEqual(control.rows[0].home, rows[0].home)
assert.ok(dom('member').buttons.includes('M13 Groups'))
assert.ok(rows.some(r => r.console === 'M13 open ' + ids.member))
for (const label of ['pane','return']) assert.ok(dom(label).text.includes('M13 fixture group · ' + ids.member))
for (const role of ['nonmember','unknown']) {
  const text = dom(role).text
  assert.equal(text.split('M13 ' + role).length, 3)
  assert.doesNotMatch(text, /M13 Groups|M13 fixture group/)
}
console.log('Control, registrations and per-session DOM checks passed')
function check(snapshot, delivered, previous) {
  const { events, sessionId, step } = snapshot
  const inserts = events.filter(e => e.type === 'agent/inbox/spliced' &&
    e.data.inserted.some(x => x.source?.rpcId === 'm13-next'))
  assert.equal(inserts.length, 1)
  assert.equal(inserts[0].data.target, 'next-turn')
  assert.equal(inserts[0].data.inserted.length, 1)
  const id = inserts[0].data.inserted[0].id
  assert.ok(id)
  if (previous) assert.equal(id, previous)
  const messages = events.filter(e => e.type === 'user/message' && e.data?.source?.rpcId === 'm13-next')
  assert.equal(messages.length, Number(delivered))
  if (delivered) {
    assert.equal(messages[0].data.id, id)
    const turns = events.filter(e => e.type === 'turn/start')
    assert.ok(events.find(e => e.type === 'turn/end').i < turns[1].i && turns[1].i < messages[0].i)
  }
  console.log(step, sessionId, id, 'delivered', delivered)
  return id
}
for (const role of ['nonmember','member']) {
  const calls = steps.filter(s => s.step === 'prompt' && s.requestId === 'm13-next' && s.sessionId === ids[role])
  assert.equal(calls.length, 2)
  assert.ok(calls.every(c => c.held && c.response.accepted))
  const held = step(role + '-held')
  assert.equal(held.sessionId, ids[role])
  assert.ok(!held.events.some(e => e.type === 'turn/end'))
  const id = check(held, false)
  if (role === 'nonmember') check(step('drained'), true, id)
  else {
    const restart = read('restart')
    assert.equal(restart.rows[0].home, rows[0].home)
    assert.equal(restart.step('live-before-read').live, false)
    assert.ok(restart.steps.some(s => s.requestId === 'm13-next' && s.response.accepted))
    for (const name of ['cold','after-resolve','after-replay','published-plus-5s','after-fresh']) {
      const snapshot = restart.step(name)
      assert.equal(snapshot.sessionId, ids.member)
      check(snapshot, name === 'after-fresh', id)
      if (name === 'after-fresh') {
        const ends = snapshot.events.filter(e => e.type === 'turn/end')
        assert.deepEqual(ends.map(e => e.data.reason.kind), ['interrupted', 'completed', 'completed'])
        const fresh = snapshot.events.find(e => e.type === 'user/message' && e.data?.source?.rpcId === 'm13-fresh')
        assert.ok(fresh.i > ends[1].i && fresh.i < ends[2].i)
      } else assert.equal(snapshot.events.filter(e => e.type === 'turn/start').length, 1)
    }
  }
}
