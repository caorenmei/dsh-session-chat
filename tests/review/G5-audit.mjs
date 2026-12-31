import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const read = name => readFileSync(new URL('../../evidence/v04/M5.4/'+name,import.meta.url))
const rows=read('seed.ndjson').toString().trim().split('\n').map(line=>JSON.parse(line))
const steps=rows.filter(r=>r.line?.startsWith('M13 ')).map(r=>JSON.parse(r.line.slice(4)))
const {ids,version}=steps[0]
assert.deepEqual(steps.filter(s=>s.step==='created'&&s.preset==='standard').map(s=>s.id),Object.values(ids))
assert.equal(steps.filter(s=>s.selected?.provider==='m13-local'&&s.selected.model==='fixture').length,3)
assert(rows.every((r,i)=>!i||r.ms>=rows[i-1].ms))
assert(rows.some(r=>r.line?.endsWith('?token=[redacted]')))
assert(rows.find(r=>r.args&&r.chrome).args.includes('--user-data-dir='+rows[0].home+'\\cdp-test'))
console.log(version,rows.find(r=>r.product).product,rows.length,'recorded events')
const frames=rows.filter(r=>r.dom)
assert.deepEqual(frames.map(f=>f.label),'sessions panel narrow empty rebind confirm nonmember unknown member leading pane loss'.split(' '))
for(const {label,dom,ms} of frames){
  const png=read(label+'.png')
  const w=png.readUInt32BE(16),h=png.readUInt32BE(20)
  assert.equal(dom.ready,'complete')
  if(label==='narrow') assert.deepEqual([w,h],[900,980])
  else assert(w>1000)
  const buttons=dom.buttons.filter(b=>b==='群组').length
  assert.equal(buttons,['member','leading','pane'].includes(label)?2:label==='narrow'?0:1)
  console.log(ms,label,w,h,'Groups buttons',buttons)
}
const frame=name=>frames.find(f=>f.label===name).dom.text
for(const name of ['confirm','leading'])assert.match(frame(name),/切换会话 · M13 nonmember.*Atlas · 非成员.*Harbor · 非成员.*不会获得群权限.*取消.*确认/s)
assert.match(frame('panel'),/已点亮.*未点亮.*\?2.*未知/s)
assert.match(frame('pane'),/Atlas · 成员 · 运行中/)
for(const name of ['member','pane','nonmember','unknown','loss'])assert.doesNotMatch(frame(name),/Coordinator|release checklist|删除群组/)
assert.doesNotMatch(frame('loss'),/Atlas|Harbor/)
const nav=rows.filter(r=>r.console?.startsWith('M13 navigate'))
for(const [i,[source,role,group,target]] of [['confirm','nonmember','Harbor','nonmember'],['nonmember','unknown','Atlas','unknown'],['unknown','member','Atlas','member']].entries()){
  const event=nav[i],pos=rows.indexOf(event)
  assert.equal(event.console,'M13 navigate '+ids[role]+' '+group)
  assert.equal(rows[pos+1].text,i===2?'Atlas · 运行中':'确认')
  assert.equal(rows.slice(0,pos).filter(r=>r.dom).at(-1).label,source)
  assert.equal(rows.slice(pos).find(r=>r.dom).label,target)
  console.log(event.ms,role,group,'followed by click result and expected frame')
}
assert.equal(nav.length,3)
console.log('Offline evidence checks passed. No live DSH or Chrome launched.')

