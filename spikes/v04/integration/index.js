import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'

export const inject = ['llm', 'sessionController', 'sessionQuery', 'agents', 'workspaceRegistry']
const log = (step, data = {}) => console.log('M13 ' + JSON.stringify({ step, ...data }))
export async function apply(ctx) {
  const { DSH_HOME: home, DSH_INSTALL_DIR: install, M13_STAGE: stage } = process.env
  if (!stage || !home || !/v04-m13-[\w-]+$/.test(home)) return
  assert.equal(import.meta.dirname, join(home, 'profiles/web/node_modules/dsh-m13-probe'))
  const read = f => JSON.parse(readFileSync(f, 'utf8'))
  const version = read(join(install, 'package.json')).version
  assert.equal(version, '0.4.0-rc.2')
  const ids = read(join(home, 'fixture.json'))
  const cwd = join(home, 'work')
  log('host', { version, stage, ids, cwd })
  if (stage === 'control') return log('ready')
  const llm = await import(pathToFileURL(resolve(install, '../dsh-llm/lib/index.js')))
  const provider = 'm13-local'
  const model = 'fixture'
  let release, held = false
  let barrier
  class Local extends llm.LlmAdapter {
    async listModels() { return [await this.resolveModel(provider, model)] }
    async *stream(options) {
      const main = llm.isAgentLoopRequest(options)
      log('stream', { main, provider: options.provider })
      if (main && barrier) {
        held = true
        await barrier
      }
      yield { type: 'text-delta', index: 0, text: 'M13 local reply' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter([provider], new Local())
  ctx.on('llm/stream', (options, next) => {
    if (options.provider !== provider) throw Error('M13 refused external provider')
    return next()
  }, { global: true })
  const c = ctx.sessionController
  let sessionId = ids.member
  async function snapshot(label) {
    const { events } = await ctx.sessionQuery.readSession(sessionId)
    log(label, { sessionId, events: events.map(({ type, data }, i) => ({
      i, type, ...((type === 'turn/end' || type === 'agent/inbox/spliced' || type === 'user/message' && data.source?.rpcId) ? { data } : {})
    })) })
  }
  async function prompt(requestId) {
    const response = await c.prompt({ sessionId, requestId, mode: 'queue',
      content: [{ type: 'text', text: requestId }] }, AbortSignal.timeout(5000))
    log('prompt', { sessionId, requestId, response, held })
  }
  try {
    if (stage === 'seed') {
      const workspace = await ctx.workspaceRegistry.create(cwd)
      for (const [role, id] of Object.entries(ids)) {
        assert.equal((await c.create({ sessionId: id, workspaceId: workspace.id })).sessionId, id)
        const { session } = await ctx.sessionQuery.readSession(id)
        log('created', { id, cwd: session.cwd, preset: session.agentPreset })
        assert.equal(session.cwd, cwd)
        log('selection', await c.selectModel({ sessionId: id, provider, model }))
        await c.rename({ sessionId: id, title: 'M13 ' + role })
      }
      sessionId = ids.unknown
      await prompt('m13-unknown')
      await wait(800)
      for (const role of ['nonmember', 'member']) {
        sessionId = ids[role]
        barrier = new Promise(done => { release = done })
        await prompt('m13-first')
        for (let i = 0; !held && i < 50; i++) await wait(100)
        assert.ok(held)
        await prompt('m13-next')
        await prompt('m13-next')
        await wait(400)
        await snapshot(role + '-held')
        if (role === 'nonmember') {
          barrier = undefined
          held = false
          release()
          await wait(1600)
          await snapshot('drained')
        }
      }
    } else {
      log('live-before-read', { live: !!ctx.agents.get(sessionId) })
      await snapshot('cold')
      await c.resolveAgent(sessionId)
      await wait(2200)
      await snapshot('after-resolve')
      await prompt('m13-next')
      await wait(1800)
      await snapshot('after-replay')
      setTimeout(async () => {
        try {
          await snapshot('published-plus-5s')
          await prompt('m13-fresh')
          await wait(2000)
          await snapshot('after-fresh')
          log('post-start')
        } catch (e) { log('failure', { error: String(e.stack) }) }
      }, 5000)
    }
    log('ready')
  } catch (e) {
    release?.()
    log('failure', { error: String(e.stack) })
  }
}
