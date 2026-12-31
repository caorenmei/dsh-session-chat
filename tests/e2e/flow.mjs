export async function flow({capture,log,evaluate,wait,stage}) {
  const click = async (selector,text) => {
    const ok = await evaluate(`(() => {
      const b = [...document.querySelectorAll('${selector}')].find(b => b.offsetWidth &&
        (!'${text??''}' || b.innerText.trim()==='${text??''}'))
      if (b) b.click()
      return !!b
    })()`)
    log({selector,text,ok})
    if (!ok) {await capture('error'); throw Error('missing '+selector+' '+text)}
    await wait(850)
  }
  const button = text => click('.dsg-panel button',text)
  const confirm = () => click('.dsg-dialog button','确认')
  await click('button','群组')
  if (stage === 'restart') {
    await wait(1600)
    await capture('restored')
    await button('打开最新成员会话')
    await click('[data-dsg]')
    await capture('pane')
    const revoked = await evaluate(`(async () => {
      const post = body => fetch('/dsh-groups/v04',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      const view = await (await post(null)).json()
      const groupId = view.rooms[0].groupId
      const sessionId = view.rooms[0].members.find(m=>m.role==='member').sessionId
      return (await post({type:'remove',groupId,sessionId,revision:view.revisions[groupId],requestId:crypto.randomUUID()})).ok
    })()`)
    if (!revoked) throw Error('owner revocation failed')
    await wait(2600)
    await capture('revoked')
    if (await evaluate("!!document.querySelector('[data-dsg],.dsg-pane')")) throw Error('stale member UI')
    await click('button','群组')
    await add()
    await button('移除')
    await capture('removed')
    await button('删除群组')
    await confirm()
    await capture('deleted')
    return
  }
  await capture('empty')
  await button('创建群组')
  await confirm()
  await capture('created')
  async function add(name='M61 member') {
    await button('添加成员')
    log({options:await evaluate("document.querySelector('dialog')?.innerText")})
    await evaluate("(() => {const picker=document.querySelector('dialog select');picker.value=[...picker.options].find(o=>o.text.includes('"+name+"')).value;picker.dispatchEvent(new Event('change',{bubbles:true}))})()")
    await confirm()
  }
  await add()
  await capture('members')
  if (stage === 'e3b') {
    const {messaging} = await import('./messaging.mjs')
    return messaging({capture,log,evaluate,wait,button,click,add,confirm})
  }
  if (stage === 'e3') {
    await evaluate(`(() => {
      const admin = [...document.querySelectorAll('[name=targetSession]')].find(o=>o.parentNode.innerText.includes('管理员'))
      if (!admin.checked) admin.click()
      document.querySelector('textarea[name=body]').value='split the work'
    })()`)
    await button('发送')
    async function until(text) {
      for (let i=0;i<40;i++) {
        if (await evaluate("document.querySelector('.dsg-panel').innerText.includes('"+text+"')")) return
        await wait(500)
      }
      throw Error('missing state '+text)
    }
    await until('重新执行')
    await wait(1800)
    await capture('progress')
    await button('取消任务')
    await click('.dsg-panel summary','记忆')
    await button('读取记忆')
    async function correct(body) {
      await evaluate("document.querySelector('[name=correction]').value='"+body+"'")
      await button('保存纠错')
    }
    await correct('owner notes')
    await capture('audit')
    await button('重新执行')
    await capture('warning')
    await confirm()
    await wait(5500)
    await click('.dsg-panel summary','投递记录')
    await capture('retried')
    log({work:await evaluate(`(async () => {
      const response = await fetch('/dsh-groups/v04',{method:'POST',
        headers:{'Content-Type':'application/json'},body:'null'})
      const {attempts,batches} = (await response.json()).rooms[0]
      return {attempts,batches}
    })()`)})
    await evaluate(`(() => {
      const target=document.querySelector('select[aria-label=记忆]')
      target.value=[...target.options].find(o=>o.text.includes('M61 member')).value
      target.dispatchEvent(new Event('change',{bubbles:true}))
    })()`)
    await button('读取记忆')
    await capture('member-memory')
    await correct('owner member notes')
    await capture('member-correction')
    async function readGroup() {
      await evaluate("document.querySelector('.dsg-panel details:last-child').open=true")
      await button('读取记忆')
    }
    await button('暂停')
    await readGroup()
    await capture('paused')
    await button('恢复')
    await button('永久删除管理员会话')
    await confirm()
    await readGroup()
    await capture('pending')
    await button('新建并绑定管理员')
    await confirm()
    await readGroup()
    await capture('rebound')
    await evaluate(`(() => {
      const admin = [...document.querySelectorAll('[name=targetSession]')].find(o=>o.parentNode.innerText.includes('管理员'))
      if (!admin.checked) admin.click()
      document.querySelector('textarea[name=body]').value='continue'
    })()`)
    await button('发送')
    await wait(4400)
    await readGroup()
    await capture('continued')
    await button('移除')
    await add()
    await post('@','rejoined')
    await wait(2000)
    await capture('rejoined')
    await button('删除群组')
    await confirm()
    await capture('deleted')
    return
  }
  await click('.dsg-panel button[data-icon=unlit]')
  await capture('switch')
  await click('.dsg-dialog button','取消')
  await click('.dsg-panel button[data-icon=unlit]')
  await confirm()
  await capture('outsider')
  if (await evaluate("!!document.querySelector('[data-dsg],.dsg-pane,.dsg-panel')")) throw Error('unexpected outsider controls')
  await click('button','群组')
  async function post(prefix,body) {
    await button(prefix==='@'?'公开消息':'私信')
    if (await evaluate("!!document.querySelector('[name=targetSession]:disabled')")) await button('清空收件人')
    await evaluate(`(() => {
      const target=[...document.querySelectorAll('[name=targetSession]')].find(o=>o.parentNode.innerText.includes('M61 member'))
      if (!target.checked) target.click()
      document.querySelector('textarea[name=body]').value='${body}'
    })()`)
    await button('发送')
    await wait(2600)
  }
  await post('@','public-one')
  await capture('public')
  await post('私信','private-two')
  await capture('private')
  await button('打开最新成员会话')
  await capture('member')
  await click('[data-dsg]')
  await capture('pane')
  await click('button','群组')
  await button('暂停')
  await capture('pause')
  await button('恢复')
  await button('永久删除管理员会话')
  await confirm()
  await capture('pending')
  await button('新建并绑定管理员')
  await confirm()
  await capture('rebound')
  await post('@','cold-three')
  await capture('cold')
}
