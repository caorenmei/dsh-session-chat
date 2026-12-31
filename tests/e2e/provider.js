import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

export const inject = ['llm','sessionController','workspaceRegistry','sessionQuery','agents']
const log = (step,data={}) => console.log('M13 '+JSON.stringify({step,...data}))
export async function apply(ctx) {
  const {DSH_HOME:home,DSH_INSTALL_DIR:install,M13_STAGE:stage} = process.env
  assert.match(home,/v04-m61-[\w-]+$/)
  assert.equal(import.meta.dirname,join(home,'profiles/web/node_modules/dsh-m13-probe'))
  const version = JSON.parse(readFileSync(join(install,'package.json'))).version
  assert.equal(version,'0.4.0-rc.2')
  log('host',{version,stage})
  const llm = await import(pathToFileURL(resolve(install,'../dsh-llm/lib/index.js')))
  const provider='m61-local',model='offline'
  const ids = JSON.parse(readFileSync(join(home,'fixture.json')))
  const c = ctx.sessionController
  const messaging = stage === 'e3b'
  if (stage === 'e3' || messaging) {
    if (!messaging) ctx.provide('groupPlanner',{plan(instruction) {
      log('plan',{instruction})
      const tasks = ['complete','fail once','hold'].map(instruction=>({sessionId:ids.member,instruction}))
      if (instruction === 'invalid') tasks[1].sessionId = ids.nonmember
      return JSON.stringify(tasks)
    }})
    const seen = new Set(Object.values(ids))
    ctx.effect(() => {
      const timer = setInterval(async () => {
        for (const w of ctx.workspaceRegistry.list()) for (const sessionId of w.sessionIds) {
          if (seen.has(sessionId)) continue
          seen.add(sessionId)
          try {
            await c.selectModel({sessionId,provider,model})
            log('selected',{sessionId})
          } catch (e) { log('selection-failure',{error:e.message}) }
        }
      },150)
      return () => clearInterval(timer)
    })
  }
  let privateProbe, administrator
  function messageTurn(sessionId,hint,results,tools) {
    const input = JSON.parse(hint.content[0].text)
    const values = results.map(m => JSON.parse(m.content[0].text))
    const last = values.at(-1)
    const work = last?.value?.work?.message
    // Never copy private claim content to stdout.
    const outcome = work?.scope.visibility === 'private'
      ? {ok:last.ok,access:last.value.access,claimId:last.value.claimId,messageId:work.messageId} : last
    let call
    if (input.probe) {
      const {deliveryId,groupId,parentMessageId} = privateProbe
      call = [['group_claim',{deliveryId}],['group_reply',{groupId,parentMessageId,
        body:'unauthorized',requestId:randomUUID()}],['group_room',{groupId}]][results.length]
    } else if (!results.length) call = ['group_self_check',{}]
    else if (results.length === 1) {
      if (last.value[0].identity.role === 'admin') administrator = sessionId
      call = ['group_claim',{deliveryId:input.deliveryId}]
    } else {
      const {claimId,work:{message:m},access} = values[1].value
      assert.equal(access,'first')
      const reply = !m.parentMessageId && sessionId !== ids.second
      const direct = m.scope.visibility === 'private'
      if (reply && results.length === 2) {
        call = ['group_reply',{groupId:m.groupId,parentMessageId:m.messageId,
          requestId:randomUUID(),body:'Handled · '+m.body}]
      } else if (results.length === (reply?3:2)) call = ['group_result',{claimId,status:'succeeded'}]
      else if (direct && !privateProbe) {
        privateProbe = {groupId:m.groupId,deliveryId:input.deliveryId,parentMessageId:m.messageId}
        for (const id of [administrator,ids.second,ids.nonmember])
          c.prompt({sessionId:id,requestId:randomUUID(),mode:'queue',
            content:[{type:'text',text:JSON.stringify({probe:true})}]},AbortSignal.timeout(5000))
            .catch(() => log('failure',{error:'negative probe unavailable'}))
      }
    }
    log('model',{sessionId,input,rpcId:hint.source.rpcId,tools,outcome,
      next:call?.[0],args:call && {...call[1],body:undefined}})
    return call
  }
  let failedOnce = false
  class Local extends llm.LlmAdapter {
    async listModels() { return [await this.resolveModel(provider,model)] }
    async *stream(options) {
      let call
      if (llm.isAgentLoopRequest(options)) {
        const {events} = await ctx.sessionQuery.readSession(stage === 'e3' || messaging ? options.sessionId : ids.member)
        const start = events.findLastIndex(e => e.type === 'turn/start')
        const turn = events.slice(start)
        const hint = turn.find(e => e.type === 'user/message' && e.data.source?.rpcId)?.data
        const results = turn.filter(e => e.type === 'tool/result').map(e => e.data.message)
        if (messaging) {
          call = messageTurn(options.sessionId,hint,results,options.tools.map(t=>t.name).filter(n=>n.startsWith('group_')))
        } else {
          log('turn',{hint,results,tools:options.tools?.map(t=>t.name).filter(n=>n.startsWith('group_'))})
          if (stage === 'seed' && events.filter(e => e.type === 'user/message' && e.data.source?.rpcId).length === 3) {
            log('intentionally-unclaimed')
            yield {type:'text-delta',index:0,text:'stopped before claim'}
            yield {type:'finish',reason:{kind:'stop'}}
            return
          }
          if (stage === 'e3' && options.sessionId === ids.member &&
              events.filter(e => e.type === 'user/message' && e.data.source?.rpcId).length === 3) {
            log('held-before-claim')
            yield {type:'text-delta',index:0,text:'held for owner cancellation'}
            yield {type:'finish',reason:{kind:'stop'}}
            return
          }
          if (hint && !results.length) call=['group_self_check',{}]
          if (hint && results.length===1) call=['group_claim',{deliveryId:JSON.parse(hint.content[0].text).deliveryId}]
          if (stage === 'e3' && hint && results.length>=2) {
            const values = results.map(m=>JSON.parse(m.content[0].text).value)
            const {groupId,identity} = values[0][0]
            const {claimId,work} = values[1]
            const group = {groupId,kind:'group'}
            const member = {groupId,kind:'member'}
            const dispatch = instruction => ['group_dispatch',{groupId,requestId:instruction,instruction}]
            const read = slot => ['group_memory_read',slot]
            const write = (slot,body,revision) => ['group_memory_write',{...slot,body,expectedRevision:revision??''}]
            const result = status => ['group_result',{claimId,status}]
            if (work.message?.body === 'continue') {
              call = [read(group),write(group,'new admin notes',values[2]?.revision),result('succeeded')][results.length-2]
            } else if (work.message?.body === 'rejoined') {
              call = [read(member),result('succeeded')][results.length-2]
            } else if (identity.role === 'admin') {
              call = [read(group),write(group,'admin notes',values[2]?.revision),
                dispatch('invalid'),dispatch('split'),dispatch('split'),result('succeeded')][results.length-2]
            } else if (work.instruction === 'complete') {
              call = [read(group),read(member),write(group,'denied',values[2]?.revision),
                write(member,'member notes',values[3]?.revision),dispatch('denied'),result('succeeded')][results.length-2]
            } else if (work.instruction === 'fail once') {
              if (results.length === 2) call = read(group)
              if (results.length === 3) {
                call = result(failedOnce?'succeeded':'failed')
                failedOnce = true
              }
            }
          } else if (hint && results.length===2) call=['group_result',{claimId:JSON.parse(results.at(-1).content[0].text).value.claimId,status:'succeeded'}]
        }
      }
      if (call) yield {type:'tool-call-delta',index:0,id:randomUUID(),name:call[0],argumentsDelta:JSON.stringify(call[1])}
      else yield {type:'text-delta',index:0,text:'offline done'}
      yield {type:'finish',reason:{kind:'stop'}}
    }
  }
  ctx.llm.registerAdapter([provider],new Local())
  ctx.on('llm/stream',(options,next) => {
    if (options.provider!==provider) throw Error('external provider refused')
    return next()
  },{global:true})
  if (stage==='seed' || stage==='e3' || messaging) {
    const workspace = await ctx.workspaceRegistry.create(join(home,'work'))
    for (const role of ['member','nonmember',...(messaging?['second']:[])]) {
      const sessionId = ids[role]
      await c.create({sessionId,workspaceId:workspace.id})
      await c.selectModel({sessionId,provider,model})
      await c.rename({sessionId,title:'M61 '+role})
      log('created',{role,sessionId})
    }
  }
  log('ready')
}
