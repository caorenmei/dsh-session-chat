import assert from 'node:assert/strict'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

export const inject = ['agents', 'agentPresets', 'agentDefaultModel', 'sessionController',
  'workspaceRegistry', 'sessionQuery', 'webServer']
const handles = new Map()
const log = (step, data = {}) => console.log('M12 ' + JSON.stringify({ at: Date.now(), step, ...data }))
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const write = (path, data) => writeFileSync(path, JSON.stringify(data))

export async function apply(ctx) {
  const { M12_STAGE: stage, M12_ROOT: root, DSH_HOME: home, DSH_INSTALL_DIR: install } = process.env
  if (!stage || !root || !home) return
  try {
    assert.equal(import.meta.dirname, join(home, 'profiles/web/node_modules/dsh-m12-probe'))
    assert.equal(resolve(home, '..'), join(root, '.tmp'))
    const version = read(join(install, 'package.json')).version
    log('apply-start', { stage, version, node: process.version, pid: process.pid })
    assert.equal(version, '0.4.0-rc.2')
    const { canonicalBytes, is } = await import(pathToFileURL(join(root, 'packages/contracts/index.js')))
    const { installModelSelection } = await import(pathToFileURL(resolve(install, '../dsh-agent/lib/index.js')))
    const { agents, agentPresets, sessionController: controller, workspaceRegistry: registry } = ctx
    const work = join(home, 'work')
    mkdirSync(work, { recursive: true })
    const fs = ctx.get('fs')
    const cwd = fs ? fs.processPath(await fs.resolve(work)) : work
    const record = join(home, 'ids.json')
    const key = join(home, 'fixture.key')
    if (stage === 'seed') {
      write(record, Object.fromEntries(['fresh', 'first', 'race', 'peer'].map(k => [k, 'session-' + randomUUID()])))
      writeFileSync(key, randomBytes(32))
    }
    const ids = read(record)
    log('sessions', { ids, cwd })
    const events = []
    ctx.on('workspace/session-deleted', request => {
      log('workspace/session-deleted', { request })
      events.push(...request.sessionIds)
    }, { global: true })

    const preset = await agentPresets.resolve(undefined)
    assert.equal(preset.id, 'standard')
    const { provider, model, reasoningEffort } = ctx.agentDefaultModel.currentSelection()
    const options = {
      agentOptions: { provider, model, reasoningEffort },
      async setup(agentCtx) {
        installModelSelection(agentCtx)
        await agentPresets.mount(agentCtx, preset.id)
      }
    }
    async function hold(id, resume = false) {
      assert.equal(agents.get(id), undefined)
      const handle = resume
        ? await agents.resume({ ...options, resumeSessionId: id })
        : await agents.create({ ...options, sessionId: id, meta: { cwd, agentPreset: preset.id } })
      handles.set(id, handle)
      log(resume ? 'resume' : 'create', { id: handle.agent.id, preset: preset.id, dispose: typeof handle.dispose })
      assert.equal(handle.agent.id, id)
      assert.equal(typeof handle.dispose, 'function')
      assert.ok(agents.get(id) === handle.agent)
    }
    async function visible(expected) {
      const { items } = await controller.list({}, new AbortController().signal)
      const listed = items.map(item => item.sessionId)
      log('controller.list', { listed })
      assert.deepEqual(listed.sort(), [...expected].sort())
    }
    async function present(id) {
      try {
        const { session } = await ctx.sessionQuery.readSession(id)
        log('readSession', { id, cwd: session.cwd, preset: session.agentPreset })
        assert.equal(session.id, id)
        assert.equal(session.cwd, cwd)
        assert.equal(session.agentPreset, 'standard')
        return true
      } catch (e) {
        log('read-error', { id, name: e.name, code: e.code, message: e.message })
        if (e.name === 'SessionQueryError' && e.code === 'SESSION_QUERY_SESSION_NOT_FOUND' && e.message.includes(id)) return false
        throw e
      }
    }
    async function refused(id) {
      assert.ok(agents.get(id) && !handles.has(id))
      await assert.rejects(registry.deleteSession(id), e => {
        log('delete-refused', { id, name: e.name, message: e.message })
        return e.name === 'SessionAlreadyOwnedError' && e.message.includes(id)
      })
      assert.ok(await present(id))
      assert.ok(agents.get(id))
      assert.ok(!events.includes(id))
    }
    async function remove(id) {
      await handles.get(id).dispose()
      handles.delete(id)
      log('disposed', { id, live: !!agents.get(id) })
      assert.equal(agents.get(id), undefined)
      assert.ok(await present(id))
      const deleted = await registry.deleteSession(id)
      log('delete-return', { deleted })
      assert.deepEqual(deleted, [id])
      await sleep(150)
      assert.deepEqual(events.filter(x => x === id), [id])
      assert.equal(await present(id), false)
    }

    // Signed descriptors for independent groups sharing a workspace.
    function fixture(id) {
      const dir = join(work, '.dsh/groups', id)
      const path = join(dir, 'group.json')
      const input = { algorithm: 'HMAC-SHA256', keyId: 'fixture', payload: {
        version: '0.4', kind: 'group', revision: 1, groupId: id, adminSessionId: id,
        canonical: { executionHostId: 'local', directoryId: encodeURIComponent(cwd) }
      } }
      const sign = value => createHmac('sha256', readFileSync(key)).update(canonicalBytes(value)).digest('hex')
      if (stage === 'seed') {
        mkdirSync(dir, { recursive: true })
        write(path, { input, signature: sign(input) })
      }
      return { path, valid() {
        try {
          const doc = read(path)
          return is('SignatureEnvelope', doc) && sign(doc.input) === doc.signature && doc.signature === sign(input)
        } catch { return false }
      } }
    }
    const first = fixture(ids.first)
    const race = fixture(ids.race)
    async function decide(id, file, expected) {
      const valid = file.valid()
      const exists = await present(id)
      const owned = handles.has(id) && handles.get(id).agent === agents.get(id)
      const confirmed = !exists && !agents.get(id) && events.includes(id)
      const state = !valid ? 'unknown' : confirmed ? 'pending_rebind'
        : owned && exists ? 'active' : exists && agents.get(id) ? 'refuse_external' : 'unknown'
      const admin = state === 'active' ? id : null
      log('decision', { id, valid, exists, owned, confirmed, state, admin })
      assert.equal(state, expected)
      assert.notEqual(admin, ids.peer)
      if (state === 'pending_rebind') {
        assert.ok(is('Transition', { event: 'admin_absent', from: 'active', to: state,
          oldSessionId: id, absence: 'confirmed_permanent', canonicalFileValid: valid }))
      }
    }

    if (stage === 'seed') {
      const peer = await controller.create({ sessionId: ids.peer, cwd })
      assert.equal(peer.sessionId, ids.peer)
      await refused(ids.peer)
      for (const id of [ids.fresh, ids.first, ids.race]) await hold(id)
      await visible(Object.values(ids))
      await decide(ids.first, first, 'active')
      await remove(ids.fresh)
      await visible([ids.first, ids.race, ids.peer])
      assert.deepEqual(events, [ids.fresh])
    } else if (stage === 'restart') {
      const start = Date.now()
      const origin = ctx.webServer.getOrigin()
      assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+\/?$/)
      const response = await fetch(origin, { redirect: 'manual' })
      log('anonymous-GET', { origin, status: response.status })
      await response.body?.cancel()
      assert.equal(response.status, 401)
      const delayStart = Date.now()
      await sleep(3000)
      log('barrier', { elapsed: Date.now() - start, delayMs: Date.now() - delayStart })
      assert.ok(Date.now() - delayStart >= 3000)
      for (const id of [ids.first, ids.race]) {
        assert.equal(agents.get(id), undefined)
        assert.ok(await present(id))
      }
      await hold(ids.first, true)
      await decide(ids.first, first, 'active')
      const result = await controller.resolveAgent(ids.race)
      log('controller-first', { id: result.agent?.id, error: result.error?.code })
      assert.equal(result.agent?.id, ids.race)
      // Negative control only. A real guard should stop at live + no matching handle.
      await assert.rejects(agents.resume({ ...options, resumeSessionId: ids.race }), e => {
        log('resume-refused', { name: e.name, code: e.code, message: e.message })
        return e.message.includes(ids.race) &&
          (e.name === 'SessionAlreadyOwnedError' || e.message.includes('already registered'))
      })
      assert.ok(agents.get(ids.race) === result.agent)
      await decide(ids.race, race, 'refuse_external')
      await visible([ids.first, ids.race, ids.peer])
      await refused(ids.race)
      await decide(ids.race, race, 'refuse_external')
      await remove(ids.first)
      await visible([ids.race, ids.peer])
      assert.ok(await present(ids.peer))
      log('fixture-missing')
      renameSync(first.path, first.path + '.saved')
      await decide(ids.first, first, 'unknown')
      const altered = read(first.path + '.saved')
      altered.input.payload.adminSessionId = ids.peer
      log('fixture-tampered', { claimed: ids.peer })
      write(first.path, altered)
      await decide(ids.first, first, 'unknown')
      renameSync(first.path + '.saved', first.path)
      await decide(ids.first, first, 'pending_rebind')
      const descriptor = read(first.path).input.payload
      const candidates = (await controller.list({}, new AbortController().signal)).items.map(i => i.sessionId)
      const matches = candidates.filter(id => id === descriptor.adminSessionId)
      log('same-directory', { candidates, matches })
      assert.ok(candidates.includes(ids.peer))
      assert.deepEqual(matches, [])
      assert.deepEqual(events, [ids.first])
    } else {
      assert.equal(stage, 'verify')
      await visible([ids.race, ids.peer])
      for (const id of [ids.fresh, ids.first]) assert.equal(await present(id), false)
      for (const id of [ids.race, ids.peer]) assert.ok(await present(id))
      assert.ok(first.valid() && race.valid())
    }
    log('apply-end')
  } catch (e) {
    log('failure', { message: e.message, stack: e.stack })
    throw e
  }
}
