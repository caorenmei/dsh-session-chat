import assert from 'node:assert/strict'
import {readFileSync,readdirSync,realpathSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {is} from '../../packages/contracts/index.js'

const root = resolve(import.meta.dirname,'../..')
const rows = readFileSync(join(root,'evidence/v04/M6.1',process.argv.includes('--regression')?'e4':'','e3/e3.ndjson'),'utf8').trim().split('\n').map(JSON.parse)
const dom = label=>rows.find(r=>r.label===label).dom
const events = rows.filter(r=>r.line?.startsWith('M13 ')).map(r=>JSON.parse(r.line.slice(4)))
assert.equal(rows[0].stage,'e3')
assert.equal(rows.at(-1).failed,false)
assert.ok(rows.some(r=>r.chromeClosed))
assert.ok(!rows.some(r=>r.exception || r.status>=400))
assert.equal(events[0].version,'0.4.0-rc.2')
assert.deepEqual(events.filter(e=>e.step==='plan').map(e=>e.instruction),['invalid','split'])
assert.ok(events.some(e=>e.step==='held-before-claim'))
const turns = new Map()
for (const e of events.filter(e=>e.step==='turn')) {
  const wake = JSON.parse(e.hint.content[0].text)
  assert.ok(is('Wake',wake))
  turns.set(wake.deliveryId,e.results.map(r=>JSON.parse(r.content[0].text)))
}
const {attempts,batches} = rows.find(r=>r.work).work
assert.equal(batches.length,1)
assert.ok(is('BatchProgress',batches[0]))
assert.deepEqual(batches[0].tasks.map(t=>t.status),['succeeded','succeeded','cancelled'])
assert.equal(attempts.length,5)
const admin = turns.get(attempts.find(a=>!a.taskId).deliveryId)
assert.equal(admin[0].value[0].identity.role,'admin')
assert.equal(admin[2].value.body,null)
assert.equal(admin[4].code,'INVALID_TARGET')
assert.equal(admin[5].value.batchId,batches[0].batchId)
assert.deepEqual(admin[5],admin[6])
assert.equal(admin[7].value.status,'succeeded')
const first = turns.get(batches[0].tasks[0].deliveryId)
assert.equal(first[0].value[0].identity.role,'member')
assert.equal(first[2].value.body,'admin notes')
assert.equal(first[3].value.body,null)
assert.equal(first[4].code,'FORBIDDEN')
assert.equal(first[5].ok,true)
assert.equal(first[6].code,'FORBIDDEN')
assert.equal(first[7].value.status,'succeeded')
const retry = attempts.find(a=>a.retryOf)
const old = attempts.find(a=>a.deliveryId===retry.retryOf)
assert.equal(old.taskId,retry.taskId)
assert.equal(old.status,'failed')
assert.equal(retry.status,'succeeded')
assert.notEqual(old.reads[0].revision,retry.reads[0].revision)
for (const [item,text] of [[old,'admin notes'],[retry,'owner notes']]) {
  const read = turns.get(item.deliveryId)[2].value
  assert.equal(read.body,text)
  assert.equal(item.reads[0].revision,read.revision)
  assert.equal(item.reads[0].contentHash,createHash('sha256').update(text).digest('hex'))
}
const byBody = body=>[...turns.values()].find(t=>t[1]?.value.work.message?.body===body)
assert.equal(byBody('rejoined')[2].code,'FORBIDDEN')
assert.equal(byBody('continue')[2].value.body,'owner notes')
assert.equal(byBody('continue')[3].ok,true)
assert.match(dom('progress').text,/失败[\s\S]*取消任务/)
assert.match(dom('warning').text,/重复外部操作/)
assert.match(dom('retried').text,/重做来源/)
assert.match(dom('audit').text,/已写入/)
assert.equal(dom('member-memory').memory,'member notes')
assert.equal(dom('member-correction').memory,'owner member notes')
for (const label of ['paused','pending','rebound']) {
  assert.equal(dom(label).memory,'owner notes')
  if (label!=='rebound') assert.ok(!dom(label).buttons.includes('保存纠错'))
}
assert.equal(dom('continued').memory,'new admin notes')
assert.match(dom('deleted').text,/已清理/)
console.log('PASS isolated Web, native tool calls, rejected plan, replay, partial batch, cancellation, warned linked retry, read sets, audit, suspension, rebind and rejoin')

if (process.argv.includes('--inspect')) {
  const home = realpathSync.native(rows[0].home)
  assert.equal(dirname(home),resolve(root,'.tmp'))
  assert.match(home,/v04-m61-[\w-]+$/)
  const path = join(home,'profiles/web/groups-v04/store/host.sqlite')
  assert.equal(realpathSync.native(path),path)
  const db = new DatabaseSync(path,{readOnly:true})
  try {
    const records = name=>db.prepare('SELECT value FROM records WHERE bucket=?').all(name).map(r=>JSON.parse(r.value))
    const [group] = records('lifecycle.groups')
    assert.equal(group.record.state,'deleted')
    assert.equal(group.cleanup,'complete')
    const folder = join(home,'work/.dsh/groups/g-'+Buffer.from(group.record.groupId).toString('hex'))
    assert.equal(realpathSync.native(folder),folder)
    assert.deepEqual(readdirSync(folder).sort(),['members','tombstone.json'])
    const file = join(folder,'members',Buffer.from(old.sessionId).toString('hex')+'.md')
    assert.equal(realpathSync.native(file),file)
    assert.equal(readFileSync(file,'utf8'),'owner member notes')
    const inbox = records('messaging.inbox')
    assert.equal(records('messaging.batches').length,1)
    assert.equal(records('messaging.tasks').length,3)
    assert.equal(inbox.length,7)
    for (const item of attempts) {
      const stored = inbox.find(i=>i.deliveryId===item.deliveryId)
      assert.equal(stored.status,item.status)
      assert.equal(stored.retryOf,item.retryOf)
      assert.deepEqual(stored.memory,Object.fromEntries(item.reads.map(r=>[r.kind+'Revision',r.revision])))
    }
    console.log('PASS stopped SQLite, 1 batch, 3 tasks, 7 deliveries, original read sets preserved, group file removed, member file retained')
  } finally { db.close() }
}
