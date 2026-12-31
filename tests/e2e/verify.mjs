import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { is } from '../../packages/contracts/index.js'

const dir = resolve(import.meta.dirname,'../../evidence/v04/M6.1',process.argv.includes('--e3-baseline')?'e3':'')
const lines = name => readFileSync(join(dir,name+'.ndjson'),'utf8').trim().split('\n').map(x => JSON.parse(x))
const seed = lines('seed'), restart = lines('restart')
const dom = label => [...seed,...restart].find(r => r.label === label).dom.text
const events = rows => rows.filter(r => r.line?.startsWith('M13 ')).map(r => JSON.parse(r.line.slice(4)))
for (const rows of [seed,restart]) {
  assert.equal(rows.at(-1).failed,false)
  assert.ok(rows.some(r => r.chromeClosed))
  assert.ok(rows.findIndex(r => r.line?.includes('bootstrap ready')) > 0)
  assert.ok(rows.findIndex(r => r.line?.includes('bootstrap ready')) < rows.findIndex(r => r.line?.includes('dsh web:')))
  assert.equal(events(rows)[0].version,'0.4.0-rc.2')
  assert.ok(!rows.some(r => r.exception))
}
assert.equal(seed[0].home,restart[0].home)
assert.ok(restart.some(r => r.line === 'Groups restored administrators 1'))
assert.match(dom('created'),/没有合格/)
assert.match(dom('members'),/M61 member · 已点亮/)
assert.match(dom('members'),/M61 nonmember · 未点亮/)
assert.match(dom('switch'),/不会获得群权限/)
assert.match(dom('pane'),/成员 · 运行中/)
assert.match(dom('private'),/已完成 · 已完成/)
assert.match(dom('pause'),/暂停发送/)
assert.match(dom('pending'),/待重绑管理员/)
assert.match(dom('rebound'),/public-one/)
assert.match(dom('cold'),/已发送领取提示/)
assert.match(dom('restart-restored'),/已完成 · 已完成 · 已完成/)
assert.match(dom('restart-revoked'),/已关闭群组页/)
assert.match(dom('restart-removed'),/没有合格/)
assert.match(dom('restart-deleted'),/已清理/)
for (const label of ['private','pending','rebound','cold','restart-restored','restart-removed'])
  assert.doesNotMatch(dom(label),/private-two|group_claim|group_result/)
const admin = label => dom(label).match(/([\da-f-]{36}) · 管理员/)[1]
assert.notEqual(admin('created'),admin('rebound'))
assert.equal(admin('rebound'),admin('restart-restored'))
const prompts = new Map()
const bodies = []
for (const t of [...events(seed),...events(restart)].filter(e => e.step === 'turn')) {
  const {content,source} = t.hint
  assert.equal(content.length,1)
  const wake = JSON.parse(content[0].text)
  assert.ok(is('Wake',wake))
  prompts.set(source.rpcId,wake.deliveryId)
  if (t.results.length !== 3) continue
  const [self,claim,result] = t.results.map(m => JSON.parse(m.content[0].text))
  assert.equal(self.value[0].identity.role,'member')
  assert.equal(self.value[0].identity.evidence,'file_and_host_verified')
  assert.equal(claim.value.access,'first')
  assert.equal(result.value.status,'succeeded')
  assert.equal(result.value.claimId,claim.value.claimId)
  bodies.push(claim.value.work.message.body)
}
assert.deepEqual(bodies,['public-one','private-two','cold-three'])
assert.equal(prompts.size,4)
const ids = [...prompts.values()]
assert.equal(new Set(ids).size,3)
assert.equal(ids[2],ids[3])
console.log('PASS Web + restart, different administrator, signed membership, 3 claims/results, 4 distinct queue request IDs')
console.log(JSON.stringify([...prompts]))
