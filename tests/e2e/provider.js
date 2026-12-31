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
  class Local extends llm.LlmAdapter {
    async listModels() { return [await this.resolveModel(provider,model)] }
    async *stream(options) {
      let call
      if (llm.isAgentLoopRequest(options)) {
        const {events} = await ctx.sessionQuery.readSession(ids.member)
        const start = events.findLastIndex(e => e.type === 'turn/start')
        const turn = events.slice(start)
        const hint = turn.find(e => e.type === 'user/message' && e.data.source?.rpcId)?.data
        const results = turn.filter(e => e.type === 'tool/result').map(e => e.data.message)
        log('turn',{hint,results,tools:options.tools?.map(t=>t.name).filter(n=>n.startsWith('group_'))})
        if (stage === 'seed' && events.filter(e => e.type === 'user/message' && e.data.source?.rpcId).length === 3) {
          log('intentionally-unclaimed')
          yield {type:'text-delta',index:0,text:'stopped before claim'}
          yield {type:'finish',reason:{kind:'stop'}}
          return
        }
        if (hint && !results.length) call=['group_self_check',{}]
        if (hint && results.length===1) call=['group_claim',{deliveryId:JSON.parse(hint.content[0].text).deliveryId}]
        if (hint && results.length===2) call=['group_result',{claimId:JSON.parse(results.at(-1).content[0].text).value.claimId,status:'succeeded'}]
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
  if (stage==='seed') {
    const workspace = await ctx.workspaceRegistry.create(join(home,'work'))
    for (const role of ['member','nonmember']) {
      const sessionId = ids[role]
      await c.create({sessionId,workspaceId:workspace.id})
      await c.selectModel({sessionId,provider,model})
      await c.rename({sessionId,title:'M61 '+role})
      log('created',{role,sessionId})
    }
  }
  log('ready')
}
