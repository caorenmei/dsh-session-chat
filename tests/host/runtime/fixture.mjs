import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AdminHandleRegistry, createDshPort, runtimeServices } from '../../../src/host/runtime/index.js'

export const inject = [...runtimeServices, 'sessionController', 'webServer']

export async function apply(ctx) {
  const { M31_STAGE: stage, DSH_HOME: home, DSH_INSTALL_DIR: install } = process.env
  assert.ok(['seed', 'restart'].includes(stage) && home === process.cwd() && home.includes('v04-m31-'))
  try {
    const version = JSON.parse(readFileSync(join(install, 'package.json'))).version
    console.log('M31', stage, version, process.version, process.versions.electron)
    assert.equal(version, '0.4.0-rc.2')
    const { installModelSelection } = await import(pathToFileURL(join(install, '../dsh-agent/lib/index.js')))
    const port = createDshPort(ctx, installModelSelection)
    const registry = new AdminHandleRegistry(port)
    const record = join(home, 'ids.json')
    if (stage === 'seed') writeFileSync(record, JSON.stringify(['one', 'two'].map(groupId =>
      ({ groupId, sessionId: 'session-' + randomUUID() }))))
    const admins = JSON.parse(readFileSync(record))
    const [a, b] = admins
    const fs = ctx.get('fs')
    const work = join(home, 'work')
    const cwd = fs ? fs.processPath(await fs.resolve(work)) : work
    const controller = ctx.sessionController
    async function list(expected) {
      const { items } = await controller.list({}, new AbortController().signal)
      assert.deepEqual(items.map(i => i.sessionId).sort(), expected.map(i => i.sessionId).sort())
      console.log('M31 listed', items.length)
    }
    if (stage === 'seed') {
      await registry.start([])
      for (const admin of admins) {
        assert.equal((await registry.createAdmin({ ...admin, cwd })).state, 'owned')
        const { session } = await ctx.sessionQuery.readSession(admin.sessionId)
        assert.equal(session.cwd, cwd)
        assert.equal(session.agentPreset, 'standard')
      }
      await list(admins)
      await registry.close()
      for (const admin of admins) assert.equal(port.live(admin.sessionId), undefined)
    } else {
      const states = await registry.start([a])
      assert.equal(states[0].state, 'owned')
      assert.equal(registry.phase, 'ready')
      await list(admins)
      const { agent } = await controller.resolveAgent(b.sessionId)
      assert.equal(agent.id, b.sessionId)
      const rival = new AdminHandleRegistry(port)
      await assert.rejects(rival.start([b]), e => e.errors[0].code === 'FOREIGN_HANDLE')
      await rival.close()
      assert.equal(port.live(b.sessionId), agent)
      console.log('M31 resumed one, refused controller-owned two')
      const result = await registry.deleteAdmin(a)
      assert.equal(result.deleted, true)
      assert.deepEqual(result.deletedIds, [a.sessionId])
      await list([b])
      await registry.close()
      const absent = new AdminHandleRegistry(port)
      assert.equal((await absent.start([a]))[0].state, 'missing')
      await absent.close()
      console.log('M31 deleted one, exact missing read')
    }
    console.log('M31 PASS', stage)
  } catch (error) {
    const cause = error.errors?.[0] ?? error
    console.log('M31 FAIL', cause.name, cause.code, cause.cause?.name, cause.cause?.code, error.stack?.split('\n').find(l => l.includes('fixture.mjs')))
    throw error
  }
}
