import assert from 'node:assert/strict'

export async function messaging({capture,log,evaluate,wait,button,click,add,confirm}) {
  const panel = () => evaluate("document.querySelector('.dsg-panel').innerText")
  async function until(predicate) {
    for (let i=0;i<50;i++) {
      if (await predicate()) return
      await wait(400)
    }
    await capture('timeout')
    throw Error('messaging state timeout')
  }
  const request = data => evaluate(`(async () => {
    const r = await fetch('/dsh-groups/v04',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(${JSON.stringify(data)})})
    return {status:r.status,data:await r.json()}
  })()`)
  const snapshot = async () => (await request(null)).data
  const ready = count => until(async () => {
    const {attempts} = (await snapshot()).rooms[0]
    return attempts.length === count && attempts.every(a=>a.status==='succeeded')
  })
  async function select(name) {
    await evaluate(`[...document.querySelectorAll('[name=targetSession]')]
      .find(o=>o.parentNode.innerText.includes('M61 ${name}')).click()`)
  }
  async function send(body) {
    await evaluate(`document.querySelector('textarea[name=body]').value='${body}'`)
    await button('发送')
  }
  await add('M61 second')
  await send('admin-request')
  await ready(2)
  await until(async () => (await panel()).includes('Handled · admin-request'))
  await capture('admin-reply')
  await select('member')
  await select('second')
  await capture('multi')
  await send('paired-request')
  await ready(5)
  await until(async () => (await panel()).includes('Handled · paired-request'))
  await capture('member-reply')

  const original = await snapshot()
  const {members,groupId} = original.rooms[0]
  const id = name => members.find(m=>m.name==='M61 '+name).sessionId
  const owner = {groupId,revision:original.revisions[groupId],requestId:crypto.randomUUID()}
  const removed = await request({...owner,type:'remove',sessionId:id('second')})
  assert.equal(removed.status,200)
  const before = removed.data
  await until(async () => (await panel()).includes('收件人已变化'))
  await capture('stale')
  assert.equal(await evaluate("document.querySelector('button[type=submit].dsg-btn').disabled"),true)
  for (const target of [id('second'),'*','@all']) {
    const rejected = await request({...owner,revision:before.revisions[groupId],requestId:crypto.randomUUID(),
      type:'send',body:'invalid-request',mentions:[id('member'),target]})
    assert.equal(rejected.status,409)
    const after = await snapshot()
    assert.deepEqual(after,before)
    log({target,rejected,unchanged:true,attempts:after.rooms[0].attempts.length})
  }
  await button('清空收件人')
  await add('M61 second')
  await button('私信')
  await send('missing-recipient')
  assert.equal(await evaluate("document.querySelector('.dsg-panel [role=alert]').innerText"),'请选择一位收件人')
  await capture('private-error')
  await select('member')
  await send('direct-sample')
  await ready(6)
  await wait(4000)
  const view = await snapshot()
  assert.doesNotMatch(JSON.stringify(view),/direct-sample/)
  log({projection:view.rooms[0]})
  await button('私信会话')
  const thread = await evaluate("document.querySelector('dialog').innerText")
  assert.match(thread,/Handled · direct-sample/)
  assert.ok(thread.includes(id('member')))
  assert.doesNotMatch(await evaluate("document.querySelector('article').innerText"),/direct-sample/)
  await capture('owner-inbox')
  await click('.dsg-dialog button','关闭')
  assert.doesNotMatch(await panel(),/direct-sample/)
  await capture('public-only')
  for (const [label,match] of [['admin',members.find(m=>m.role==='admin').name],['outsider','M61 nonmember']]) {
    await evaluate(`[...document.querySelectorAll('.dsg-panel button[data-icon]')].find(b=>b.innerText.includes('${match}')).click()`)
    await wait(300)
    await confirm()
    if (label==='admin') await click('[data-dsg]')
    else assert.equal(await evaluate("!!document.querySelector('[data-dsg],.dsg-pane,.dsg-panel')"),false)
    assert.doesNotMatch(await evaluate('document.body.innerText'),/direct-sample/)
    await capture(label+'-filtered')
    if (label==='admin') await click('button','群组')
  }
}
