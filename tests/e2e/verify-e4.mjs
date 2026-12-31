import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {is} from '../../packages/contracts/index.js'

const file = name=>readFileSync(new URL('../../evidence/v04/M6.1/e4/'+name,import.meta.url))
function trace(stage) {
  const rows=file(stage+'.ndjson').toString().trim().split('\n').map(JSON.parse)
  assert.equal(rows.at(-1).failed,false)
  assert.ok(rows.some(r=>r.chromeClosed && r.result[0]===0))
  assert.ok(!rows.some(r=>r.failure || r.exception || r.status>=500))
  for(const {view} of rows.filter(r=>r.view)) {
    assert.ok(is('GroupPanel',view.panel))
    for(const entry of view.directory) assert.ok(is('SwitchConfirmation',entry))
    for(const entry of view.panes) assert.ok(is('MemberPane',entry))
  }
  return rows
}
const seed=trace('e4seed'), rows=trace('e4cold')
const events=rows.filter(r=>r.line?.startsWith('M13 ')).map(r=>JSON.parse(r.line.slice(4)))
assert.ok(!events.some(e=>e.step==='failure'))
const {ids,group}=rows.find(r=>r.verified)
const views=rows.filter(r=>r.view).map(r=>r.view)
const first=views[0]
const event=step=>events.find(e=>e.step===step)
const dom=label=>{
  assert.ok(file(label+'.png').length>1000)
  return rows.find(r=>r.label===label).dom
}
assert.equal(seed.find(r=>r.action==='create').view.panel.groups[0].defaultView.empty,'no_eligible_member')
assert.deepEqual(event('idle').ordinary,[false,false,false])
assert.deepEqual(event('idle').admins,[true,true])
assert.equal(first.panel.groups.find(g=>g.groupId===group).defaultView.sessionId,ids.second)
assert.equal(first.panel.groups.find(g=>g.groupId==='orphan').reason,'missing_record')
const entry=(view,id)=>view.directory.find(d=>d.target.sessionId===id).target
assert.equal(entry(first,ids.nonmember).icon,'unknown')
assert.equal(entry(first,ids.nonmember).groups.find(g=>g.groupId==='orphan').identity.evidence,'file_only')
assert.equal(entry(views[1],ids.nonmember).icon,'unlit')
for(const id of [ids.member,ids.second,...event('released').admins]) assert.equal(entry(views[1],id).icon,'lit')
assert.equal(first.panes.find(p=>p.sessionId===ids.member).groups.length,2)
assert.ok(dom('cancel').text.includes(ids.nonmember))
for(const name of ['unchanged','expired','revoked-dialog','busy']) assert.match(dom(name).text,/目录会话/)
assert.ok(dom('outsider').text.includes('Isolated target '+ids.nonmember))
assert.ok(dom('confirmed').text.includes('Isolated target '+ids.member))
assert.ok(dom('latest').targets.some(([cls,id])=>cls==='dsg-pane' && id===ids.second))
assert.ok(!dom('archived').targets.some(([,id])=>id===ids.second))
assert.ok(dom('before-loss').targets.some(([cls,id])=>cls==='dsg-pane' && id===ids.second))
assert.match(dom('after-loss').text,/已关闭群组页/)
assert.match(dom('empty-default').text,/没有合格/)
assert.match(dom('busy').text,/进行中/)
assert.ok(dom('busy').targets.some(([cls,id])=>cls==='dsg-btn' && id===ids.nonmember))
console.log('PASS cold discovery, orphan, multi-group defaults, exact targets, cancel, expiry, busy, archive and poll loss')
assert.equal(new Set(views.map(v=>v.instance)).size,3)
for(const name of ['retained','reconnected']) assert.match(dom(name).text,/目录会话/)
assert.ok(!dom('disposed').text.includes('目录会话'))
assert.ok([404,405].includes(rows.find(r=>r.disabledStatus).disabledStatus))
assert.equal(event('collision').externalPreserved,true)
assert.equal(event('collision').rejected,true)
assert.equal(events.filter(e=>e.step==='released' && e.lateRejected).length,2)
for(const e of events.filter(e=>e.step==='dispose')){
  assert.deepEqual(e.admins,[false,false])
  assert.deepEqual(e.tools,[])
}
assert.equal(event('reload').tools.length,8)
assert.deepEqual(event('reload').admins,[true,true])
console.log('PASS Cordis restart and retained page reload, route withdrawal, foreign collision, Host reapply and two releases')
