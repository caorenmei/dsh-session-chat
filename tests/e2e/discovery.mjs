import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,existsSync,renameSync} from 'node:fs'
import {join} from 'node:path'

export async function discovery({capture,log,evaluate,wait,stage,home}) {
  const ids = JSON.parse(readFileSync(join(home,'fixture.json')))
  async function post(data=null) {
    const view = await evaluate(`fetch('/dsh-groups/v04',{method:'POST',headers:{'Content-Type':'application/json'},
      body:${JSON.stringify(JSON.stringify(data))}}).then(r=>r.json())`)
    log({action:data?.type,view})
    assert.equal(view.status,'ready')
    return view
  }
  let view = await post()
  async function act(type,groupId,sessionId) {
    view = await post({type,groupId,sessionId,revision:view.revisions[groupId],requestId:crypto.randomUUID(),
      workspaceId:type==='create'?view.workspaces[0].id:undefined})
  }
  if (stage==='e4seed') {
    await act('create')
    const group = view.rooms[0].groupId
    assert.equal(view.panel.groups[0].defaultView.view,'room')
    await act('add',group,ids.member)
    await act('add',group,ids.second)
    await act('create')
    const other = view.rooms.find(r=>r.groupId!==group).groupId
    await act('add',other,ids.member)
    writeFileSync(join(home,'groups.json'),JSON.stringify({group,other}))
    return
  }
  const {group,other} = JSON.parse(readFileSync(join(home,'groups.json')))
  const admins = view.rooms.flatMap(r=>r.members.filter(m=>m.role==='admin').map(m=>m.sessionId))
  assert.equal(admins.length,2)
  let count = 0
  async function step(op) {
    const file = join(home,'step-'+count++)
    writeFileSync(file,JSON.stringify({op,admins}))
    for(let i=0;i<150&&!existsSync(file+'.done');i++) await wait(100)
    assert.equal(readFileSync(file+'.done','utf8'),'done',op)
  }
  async function click(selector,text) {
    const ok = await evaluate(`(() => {
      const b = [...document.querySelectorAll('${selector}')].find(b=>b.offsetWidth &&
        (!'${text??''}' || b.innerText.trim()==='${text??''}'))
      b?.click()
      return !!b
    })()`)
    if(!ok) await capture('error')
    assert.ok(ok,selector+' '+text)
    await wait(450)
  }
  const panel = () => click('button','群组')
  const row = id => '.dsg-panel button[data-session="'+id+'"]'
  const target = id => view.directory.find(d=>d.target.sessionId===id).target
  const selected = () => view.panel.groups.find(g=>g.groupId===group).defaultView.sessionId
  await step('idle')
  await panel()
  assert.equal(selected(),ids.second)
  assert.equal(target(ids.nonmember).icon,'unknown')
  assert.equal(target(ids.nonmember).groups.find(g=>g.groupId==='orphan').identity.evidence,'file_only')
  await capture('file-only')
  renameSync(join(home,'work/.dsh/groups/g-6f727068616e'),join(home,'orphan'))
  await wait(2700)
  view = await post()
  assert.equal(target(ids.nonmember).icon,'unlit')
  assert.equal(view.panes.find(p=>p.sessionId===ids.member).groups.length,2)
  await capture('directory')
  await click(row(ids.nonmember))
  await capture('cancel')
  assert.ok(await evaluate(`document.querySelector('dialog').innerText.includes('${ids.nonmember}')`))
  await click('dialog button','取消')
  assert.ok(await evaluate("!!document.querySelector('.dsg-panel') && !document.querySelector('dialog')"))
  await capture('unchanged')
  await click(row(ids.nonmember))
  await click('dialog button','确认')
  await wait(1800)
  await capture('outsider')
  assert.ok(await evaluate(`document.body.innerText.includes('Isolated target ${ids.nonmember}') && !document.querySelector('[data-dsg],.dsg-panel')`))
  await panel()
  await click(row(ids.member))
  // Hold the genuine revalidation response past the navigation deadline.
  await evaluate(`(() => {
    const original=window.fetch
    window.fetch=async function(...args) {
      if(args[0]!=='/dsh-groups/v04')return original.apply(this,args)
      window.fetch=original
      const response=await original.apply(this,args)
      await new Promise(done=>setTimeout(done,3300))
      return response
    }
    ;[...document.querySelectorAll('dialog button')].find(b=>b.innerText==='确认').click()
  })()`)
  await wait(4300)
  assert.ok(await evaluate("!!document.querySelector('.dsg-panel')"))
  await capture('expired')
  await click(row(ids.member))
  await capture('multiple')
  await click('dialog button','确认')
  await wait(2300)
  assert.equal(await evaluate("document.querySelector('[data-dsg]')?.dataset.session"),ids.member)
  await capture('confirmed')
  await panel()
  await click('.dsg-panel nav button',group+' · 运行中')
  await wait(2300)
  await capture('opened-second')
  assert.equal(await evaluate("document.querySelector('[data-dsg]')?.dataset.session"),ids.second)
  await click('[data-dsg]')
  await capture('latest')
  await step('archive')
  view = await post()
  await wait(2800)
  assert.equal(selected(),ids.member)
  assert.ok(!view.directory.some(d=>d.target.sessionId===ids.second))
  assert.ok(!await evaluate("!!document.querySelector('[data-dsg],.dsg-pane')"))
  await capture('archived')
  await step('restore')
  await wait(2700)
  await panel()
  view = await post()
  await click(row(ids.second))
  await act('remove',group,ids.second)
  await evaluate("[...document.querySelectorAll('dialog button')].find(b=>b.innerText==='确认')?.click()")
  await wait(2600)
  assert.ok(await evaluate("!!document.querySelector('.dsg-panel') && !document.querySelector('dialog')"))
  await capture('revoked-dialog')
  await act('add',group,ids.second)
  await wait(2600)
  await click(row(ids.second))
  await click('dialog button','确认')
  await wait(1500)
  await click('[data-dsg]')
  await capture('before-loss')
  assert.equal(await evaluate("document.querySelector('.dsg-pane')?.dataset.session"),ids.second)
  await act('remove',group,ids.second)
  await wait(2800)
  assert.ok(!await evaluate("!!document.querySelector('[data-dsg],.dsg-pane')"))
  await capture('after-loss')
  await panel()
  await act('remove',group,ids.member)
  assert.equal(selected(),undefined)
  await wait(2600)
  await click('.dsg-panel nav button',group+' · 运行中')
  await capture('empty-default')
  await step('busy')
  await wait(700)
  assert.ok(await evaluate(`!!document.querySelector('${row(ids.nonmember)}')`))
  await capture('busy')
  await wait(5200)
  const originalInstance = view.instance
  await step('restart')
  await wait(3200)
  if(!await evaluate("!!document.querySelector('.dsg-panel')")) await panel()
  await wait(1600)
  view = await post()
  assert.notEqual(view.instance,originalInstance)
  await capture('retained')
  assert.ok(await evaluate(`!!document.querySelector('${row(ids.member)}')`))
  await evaluate("location.reload()")
  await wait(4400)
  if(!await evaluate("!!document.querySelector('.dsg-panel')")) await panel()
  await wait(1300)
  assert.ok(await evaluate(`!!document.querySelector('${row(ids.member)}')`))
  await capture('reconnected')
  await step('dispose')
  await wait(2400)
  const status = await evaluate("fetch('/dsh-groups/v04',{method:'POST',headers:{'Content-Type':'application/json'},body:'null'}).then(r=>r.status)")
  log({disabledStatus:status})
  assert.notEqual(status,200)
  await capture('disposed')
  await step('foreign')
  await step('reload')
  await wait(3000)
  view = await post()
  await capture('reloaded')
  await step('dispose')
  log({verified:true,group,other,ids})

}
