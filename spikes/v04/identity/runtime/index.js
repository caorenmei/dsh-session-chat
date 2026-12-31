import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'

export const inject = ['llm', 'sessionController', 'sessionQuery', 'agents', 'workspaceRegistry',
  'workingDirectory', 'fs', 'tools']
const log = (step, data = {}) => console.log('M11 ' + JSON.stringify({ step, ...data }))
const name = 'group_self_check'
const timeout = () => AbortSignal.timeout(5000)

export async function apply(ctx) {
  const { DSH_HOME: home, DSH_INSTALL_DIR: install, M11_SOURCE: src } = process.env
  if (!src || !/v04-m11r-[\w-]+$/.test(home)) return
  try {
    const profile = resolve(import.meta.dirname, '../..')
    assert.equal(profile, join(home, 'profiles/web'))
    const version = JSON.parse(fs.readFileSync(join(install, 'package.json'))).version
    assert.equal(version, '0.4.0-rc.2')
    log('host', { version, node: process.version, profile, base: ctx.baseUrl })
    const load = pkg => import(pathToFileURL(resolve(install, '..', pkg, 'lib/index.js')))
    const llm = await load('dsh-llm')
    const { defineTool } = await load('dsh-tools')
    const provider = 'm11-local'
    const model = 'fixture'
    let pending
    class Local extends llm.LlmAdapter {
      async listModels() { return [await this.resolveModel(provider, model)] }
      async *stream(options) {
        if (llm.isAgentLoopRequest(options) && pending) {
          const { id, args, beforeCall } = pending
          pending = undefined
          beforeCall?.()
          log('delta', { id, args, declared: options.tools?.some(t => t.name === name) })
          yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: JSON.stringify(args) }
        } else yield { type: 'text-delta', index: 0, text: 'done' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.llm.registerAdapter([provider], new Local())
    ctx.on('llm/stream', (options, next) => {
      if (options.provider !== provider) throw Error('external provider denied')
      return next()
    }, { global: true })

    const cwd = join(home, 'work')
    const workspace = await ctx.workspaceRegistry.create(cwd)
    const controller = ctx.sessionController
    async function create() {
      const sessionId = 'session-' + randomUUID()
      assert.equal((await controller.create({ sessionId, workspaceId: workspace.id })).sessionId, sessionId)
      await controller.selectModel({ sessionId, provider, model })
      const { session } = await ctx.sessionQuery.readSession(sessionId)
      log('created', { sessionId, header: Object.keys(session), preset: session.agentPreset, cwd: session.cwd,
        workspace: ctx.workspaceRegistry.resolveBySession(sessionId)?.id })
      assert.equal(session.id, sessionId)
      assert.equal(session.agentPreset, 'standard')
      assert.equal(session.cwd, cwd)
      return sessionId
    }
    const admin = await create(), member = await create(), outsider = await create()
    const { setup } = await import('./scope.js')
    const { is } = await import(pathToFileURL(resolve(src, '../../../../packages/contracts/index.js')))
    const check = await setup(ctx, src, profile, workspace, admin, member, log)
    const tool = defineTool({
      name, host: 'independent', description: 'Check own group membership',
      parameters: { groupId: { type: 'string', description: 'Optional group' } },
      output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
      async execute(args, exec) {
        const result = await check(args, exec)
        assert.ok(is('SelfCheckOutput', result))
        log('execute', { id: exec.callId, session: exec.agent?.session.id, args, result })
        return JSON.stringify(result)
      }
    })
    ctx.tools.register(tool)
    assert.deepEqual(JSON.parse(await tool.execute({}, {})), { ok: false, code: 'CALLER_UNAVAILABLE' })
    async function turn(label, sessionId, expected, args = {}, beforeCall) {
      const id = randomUUID()
      pending = { id, args, beforeCall }
      const before = (await ctx.sessionQuery.readSession(sessionId)).events.length
      await controller.prompt({ sessionId, requestId: id, mode: 'queue',
        content: [{ type: 'text', text: 'check' }] }, timeout())
      for (let n = 0; n < 80; n++) {
        await wait(100)
        const events = (await ctx.sessionQuery.readSession(sessionId)).events.slice(before)
        const end = events.find(e => e.type === 'turn/end')
        if (!end) continue
        const call = events.find(e => e.type === 'tool/call')?.data
        const message = events.find(e => e.type === 'tool/result')?.data.message
        log('events', { label, id, sessionId, call, message, end: end.data })
        assert.equal(end.data.reason.kind, 'completed')
        assert.equal(call.callId, id)
        assert.equal(call.name, name)
        assert.deepEqual(JSON.parse(call.arguments), args)
        assert.equal(message.toolCallId, id)
        assert.equal(message.isError, false)
        const result = JSON.parse(message.content[0].text)
        assert.equal(result.ok ? result.value[0].identity.role : result.code, expected)
        log('pass', { label, expected, id })
        return
      }
      throw Error('turn timeout ' + label)
    }
    await turn('admin', admin, 'admin')
    await turn('member', member, 'member', { groupId: 'g' })
    await turn('shared', outsider, 'none')
    for (const [key, value] of Object.entries({ sessionId: admin, role: 'admin', cwd })) {
      await turn('forge-' + key, outsider, 'INVALID_INPUT', { [key]: value })
    }
    await turn('return', member, 'member')
    const { bindingFile } = await import(pathToFileURL(resolve(src, '../files.mjs')))
    const binding = join(cwd, '.dsh/groups/g-67', bindingFile(member))
    fs.renameSync(binding, binding + '.bak')
    await turn('missing-binding', member, 'unknown')
    fs.renameSync(binding + '.bak', binding)
    const agent = ctx.agents.get(member)
    const wd = ctx.workingDirectory
    await wd.setHost(agent, { id: 'offline-probe', cwd }, timeout())
    await turn('remote', member, 'UNVERIFIED')
    await wd.setHost(agent, null, timeout())
    const moved = join(home, 'moved')
    fs.mkdirSync(moved)
    await wd.set(agent, moved, timeout())
    await turn('move', member, 'UNVERIFIED')
    // Remove after turn admission so ensure() cannot recover before dispatch.
    await turn('missing-directory', member, 'UNVERIFIED', {}, () => fs.rmdirSync(moved))
    const alias = join(home, 'alias')
    fs.symlinkSync(cwd, alias, 'junction')
    log('junction', { alias, resolved: await wd.set(agent, alias, timeout()) })
    await turn('alias', member, 'member')
    fs.renameSync(cwd, join(home, 'original'))
    fs.mkdirSync(cwd)
    await turn('replacement', member, 'UNVERIFIED')
    log('ready')
  } catch (error) { log('failure', { error: error.stack }) }
}
