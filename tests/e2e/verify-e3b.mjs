import assert from 'node:assert/strict'
import {readFileSync,realpathSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {is} from '../../packages/contracts/index.js'

const root = resolve(import.meta.dirname,'../..')
const dir = join(root,'evidence/v04/M6.1',process.argv.includes('--regression')?'e4':'','e3b')
const raw = readFileSync(join(dir,'e3b.ndjson'),'utf8')
assert.doesNotMatch(raw,/direct-sample/)
const rows = raw.trim().split('\n').map(JSON.parse)
const events = rows.filter(r=>r.line?.startsWith('M13 ')).map(r=>JSON.parse(r.line.slice(4)))
assert.equal(events[0].version,'0.4.0-rc.2')
assert.equal(events[0].stage,'e3b')
assert.equal(rows.at(-1).failed,false)
assert.ok(rows.some(r=>r.chromeClosed && r.result[0]===0))
assert.ok(!rows.some(r=>r.exception || r.failure || r.status>=500))
const ids = Object.fromEntries(events.filter(e=>e.step==='created').map(e=>[e.role,e.sessionId]))
const {messages,attempts,members} = rows.find(r=>r.projection).projection
const admin = members.find(m=>m.role==='admin').sessionId
assert.deepEqual(rows.filter(r=>r.unchanged).map(r=>[r.target,r.rejected.status,r.attempts]),
  [ids.second,'*','@all'].map(id=>[id,409,5]))
assert.equal(messages.length,4)
assert.ok(messages.every(m=>is('PublicRoomEntry',m)))
const [first,answer,pair,response] = messages
assert.deepEqual(messages.map(m=>m.body),['admin-request','Handled · admin-request','paired-request','Handled · paired-request'])
assert.deepEqual(first.mentions,[])
assert.deepEqual(pair.mentions,[ids.member,ids.second])
assert.equal(answer.parentMessageId,first.messageId)
assert.equal(answer.sender.sessionId,admin)
assert.equal(response.parentMessageId,pair.messageId)
assert.equal(response.sender.sessionId,ids.member)
const turns = Map.groupBy(events.filter(e=>e.step==='model'),e=>e.rpcId)
const probes = new Set()
const deliveries = new Map()
let direct,privateReply
for (const [rpc,turn] of turns) {
  const {sessionId,input,tools} = turn[0]
  const names = turn.slice(0,-1).map(e=>e.next)
  assert.ok(names.every(n=>tools.includes(n)) && !tools.includes('group_send'))
  assert.ok(turn.every(e=>e.sessionId===sessionId))
  if (input.probe) {
    probes.add(sessionId)
    assert.deepEqual(names,['group_claim','group_reply','group_room'])
    assert.equal(turn[0].args.deliveryId,direct.input.deliveryId)
    assert.equal(turn[1].args.parentMessageId,direct.messageId)
    for (const e of turn.slice(1,3)) assert.deepEqual(e.outcome,{ok:false,code:'FORBIDDEN'})
    assert.deepEqual(turn[3].outcome,sessionId===ids.nonmember?{ok:false,code:'FORBIDDEN'}:{ok:true,value:messages})
    continue
  }
  assert.ok(is('Wake',input))
  assert.equal(turn[1].args.deliveryId,input.deliveryId)
  assert.equal(turn[1].outcome.value[0].identity.role,sessionId===admin?'admin':'member')
  const claim = turn[2].outcome.value ?? turn[2].outcome
  assert.equal(claim.access,'first')
  const messageId = claim.work?.message.messageId ?? claim.messageId
  const reply = messageId===first.messageId || messageId===pair.messageId && sessionId===ids.member || !claim.work
  assert.deepEqual(names,['group_self_check','group_claim',...(reply?['group_reply']:[]),'group_result'])
  if (reply) {
    assert.equal(turn[2].args.parentMessageId,messageId)
    const result = turn[3].outcome.value.messageId
    if (claim.work) assert.equal(result,messageId===first.messageId?answer.messageId:response.messageId)
    else privateReply = result
  }
  assert.deepEqual(turn.at(-1).outcome,{ok:true,value:{claimId:claim.claimId,status:'succeeded'}})
  deliveries.set(input.deliveryId,{rpc,messageId,sessionId,claimId:claim.claimId})
  if (!claim.work) direct = {messageId,input}
}
assert.deepEqual(probes,new Set([admin,ids.second,ids.nonmember]))
assert.equal(turns.size,9)
assert.equal(attempts.length,6)
assert.equal(deliveries.size,6)
for (const a of attempts) {
  assert.equal(a.status,'succeeded')
  assert.equal(deliveries.get(a.deliveryId).sessionId,a.sessionId)
}
for (const [id,expected] of [[first.messageId,[admin]],[answer.messageId,[admin]],
  [pair.messageId,[ids.member,ids.second]],[response.messageId,[admin]],[direct.messageId,[ids.member]]])
  assert.deepEqual([...deliveries.values()].filter(d=>d.messageId===id).map(d=>d.sessionId).sort(),expected.sort())
for (const [label,pattern] of Object.entries({'admin-reply':/Handled · admin-request/,multi:/M61 second/,
  'member-reply':/Handled · paired-request/,stale:/收件人已变化/,'private-error':/请选择一位收件人/,
  'owner-inbox':/Handled · \[private\]/,'public-only':/paired-request/,'admin-filtered':/管理员 · 运行中/,
  'outsider-filtered':/M61 nonmember/})) {
  const {text} = rows.find(r=>r.label===label).dom
  assert.match(text,pattern)
  if (label!=='owner-inbox') assert.doesNotMatch(text,/\[private\]/)
  assert.ok(readFileSync(join(dir,label+'.png')).length>1000)
}
console.log('PASS Web DOM, 3 rejected sends, 6 closed hints, first claims and terminal results, 3 explicit replies, 3 negative sessions')
if (process.argv.includes('--inspect')) {
  const home = realpathSync.native(rows[0].home)
  assert.equal(dirname(home),join(root,'.tmp'))
  assert.match(home,/v04-m61-[\w-]+$/)
  const file = join(home,'profiles/web/groups-v04/store/host.sqlite')
  assert.equal(realpathSync.native(file),file)
  const db = new DatabaseSync(file,{readOnly:true})
  try {
    const read = bucket => new Map(db.prepare('SELECT id,value FROM records WHERE bucket=?')
      .all('messaging.'+bucket).map(r=>[r.id,JSON.parse(r.value)]))
    const [stored,inbox,outbox,claims,results,wakes] = ['messages','inbox','outbox','claims','results','attempts'].map(read)
    for (const records of [stored,inbox,outbox,claims,results,wakes]) assert.equal(records.size,6)
    assert.equal(read('chains').size,3)
    assert.equal(db.prepare('SELECT count(*) AS count FROM receipts').get().count,6)
    assert.doesNotMatch(JSON.stringify(db.prepare('SELECT value FROM audit').all()),/direct-sample/)
    for (const [id,d] of deliveries) {
      assert.equal(inbox.get(id).source.messageId,d.messageId)
      assert.equal(inbox.get(id).recipient.sessionId,d.sessionId)
      assert.equal(inbox.get(id).status,'succeeded')
      assert.equal(claims.get(id).claimId,d.claimId)
      assert.deepEqual(outbox.get(id).wake,{deliveryId:id,hint:'claim'})
      assert.deepEqual(wakes.get(d.rpc),{deliveryId:id,attempt:1})
    }
    const parent = stored.get(direct.messageId).message
    const reply = stored.get(privateReply).message
    assert.equal(parent.body,'direct-sample')
    assert.deepEqual(parent.scope,{visibility:'private',recipient:{kind:'session',sessionId:ids.member}})
    assert.equal(reply.parentMessageId,parent.messageId)
    assert.equal(reply.chainId,parent.chainId)
    assert.equal(reply.sender.sessionId,ids.member)
    assert.equal(reply.body,'Handled · '+parent.body)
    assert.deepEqual(reply.scope,{visibility:'private',recipient:{kind:'owner'}})
    console.log('PASS stopped SQLite, 3 chains, 6 messages and receipts, exact RPC mappings, private parent and owner endpoint, no private body in audit')
  } finally { db.close() }
}
