import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { assemble } from '../../src/bootstrap/assemble.js'
import pkg from '@dsh-groups/plugin/package.json' with { type: 'json' }

const root = new URL('../../', import.meta.url)
const read = file => readFileSync(new URL(file, root), 'utf8').replaceAll('\r\n', '\n')

test('private package, entry points, files and one Host patch stay aligned', () => {
  assert.equal(pkg.name, '@dsh-groups/plugin')
  assert.equal(pkg.version, '0.4.0')
  assert.equal(pkg.private, true)
  assert.equal(pkg.license, 'MIT')
  assert.ok(read('LICENSE').startsWith('MIT License\n\nCopyright (c) 2026 caorenmei\n'))
  assert.equal(pkg.type, 'module')
  assert.deepEqual(pkg.exports, {
    '.': './src/bootstrap/index.js',
    './client': './src/client/index.js',
    './package.json': './package.json',
  })
  for (const required of [
    'LICENSE', 'cordis.patch.yml', 'src/bootstrap/index.js', 'src/bootstrap/assemble.js', 'src/client/index.js',
    'src/host/integration/index.js', 'src/host/integration/work.js', 'packages/contracts/index.js',
  ]) assert.ok(pkg.files.includes(required), `missing packaged file: ${required}`)
  assert.ok(!pkg.files.some(file => /^(?:tests|evidence|spikes|\.tmp)\//.test(file)))
  for (const file of pkg.files) assert.ok(read(file).trim())
  assert.deepEqual(pkg.dsh, {
    bundle: { patch: './cordis.patch.yml' },
    client: { platform: 'web', inject: [] },
  })
  assert.equal(read(pkg.dsh.bundle.patch).trimEnd(),
    "- insert:\n    - id: dsh-groups\n      name: '@dsh-groups/plugin'")
  assert.equal(read('pnpm-workspace.yaml').trimEnd(), "packages:\n  - 'packages/*'")
})

test('scripts run this suite and validate both production entries', () => {
  assert.match(pkg.scripts.build, /tsc .*tsconfig\.client\.json .*node scripts\/build\.mjs/)
  assert.equal(pkg.scripts.pretest, 'npm run build')
  assert.equal(pkg.scripts.prepack, 'npm run build')
  assert.ok(pkg.scripts.test.includes('tests/bootstrap/bootstrap.test.mjs'))
  assert.ok(pkg.scripts.check.includes('npm test'))
  assert.ok(read('scripts/build.mjs').length)
})

function context() {
  const effects = new Set()
  return {
    effects,
    effect(start) {
      const stop = start()
      assert.equal(typeof stop, 'function')
      effects.add(stop)
      return () => { if (effects.delete(stop)) stop() }
    },
    dispose() {
      for (const stop of [...effects].reverse()) {
        effects.delete(stop)
        stop()
      }
    },
  }
}

test('Host import exposes the production injection contract without globals', async () => {
  const before = Reflect.ownKeys(globalThis)
  const host = await import('@dsh-groups/plugin')
  assert.deepEqual(host.inject, [
    'agents', 'agentPresets', 'agentDefaultModel', 'workspaceRegistry',
    'sessionQuery', 'sessionController', 'workingDirectory', 'fs', 'tools', 'webServer',
  ])
  assert.equal(typeof host.apply, 'function')
  assert.deepEqual(Reflect.ownKeys(globalThis), before)
})

test('assembly awaits setup, resolves only standard on demand and releases resources', async () => {
  const ctx = context()
  let active = false
  const preset = { id: 'standard' }
  ctx.agentPresets = { async resolve(id) { assert.equal(id, 'standard'); return preset } }
  const state = await assemble(ctx, [
    async (scope, bootstrap) => {
      assert.equal(bootstrap.phase, 'starting')
      assert.equal(await bootstrap.resolveStandardPreset(), preset)
      scope.effect(() => {
        active = true
        return () => { active = false }
      })
    },
    () => assert.ok(active),
  ])
  assert.equal(state.phase, 'ready')
  ctx.agentPresets.resolve = async () => ({ id: 'other' })
  await assert.rejects(state.resolveStandardPreset(), /unavailable/)
  ctx.dispose()
  assert.equal(active, false)
  assert.equal(state.phase, 'disposed')
  await assert.rejects(state.resolveStandardPreset(), { name: 'AbortError' })
})

test('unloading during startup prevents late readiness and further registration', async () => {
  const ctx = context()
  const pending = Promise.withResolvers()
  let state
  const startup = assemble(ctx, [
    (_, bootstrap) => { state = bootstrap; return pending.promise },
    () => assert.fail('late startup'),
  ])
  ctx.dispose()
  pending.resolve()
  await assert.rejects(startup, { name: 'AbortError' })
  assert.equal(state.phase, 'disposed')
  assert.equal(ctx.effects.size, 0)
})

test('failed initializer cancels startup before Cordis disposes the context', async () => {
  const ctx = context()
  let state
  await assert.rejects(assemble(ctx, [(_, bootstrap) => {
    state = bootstrap
    throw Error('startup failed')
  }]), /startup failed/)
  assert.equal(state.phase, 'failed')
  assert.ok(state.signal.aborted)
  ctx.dispose()
  assert.equal(ctx.effects.size, 0)
})

test('lazy Web factory installs only a scoped diagnostic, leaving slots and globals untouched', () => {
  const modules = new Map()
  const logs = []
  const sandbox = {
    console: { info: message => logs.push(message) },
    __ModuleLoader__: { load(entry) {
      assert.equal(modules.size, 0)
      modules.set(entry.id, entry)
    } },
  }
  sandbox.window = sandbox
  const before = Reflect.ownKeys(sandbox)
  runInNewContext(read(pkg.exports['./client']), sandbox)
  assert.deepEqual(logs, [])
  const entry = modules.get(pkg.name)
  const plugin = entry.factory(() => assert.fail('unexpected import'))
  assert.deepEqual([...plugin.inject], [])
  assert.deepEqual(logs, [])
  const ctx = context()
  ctx.slots = { register: () => assert.fail('unexpected UI') }
  plugin.apply(ctx)
  assert.equal(ctx.effects.size, 1)
  ctx.dispose()
  ctx.dispose()
  assert.equal(ctx.effects.size, 0)
  assert.deepEqual(logs, [pkg.name + ' client applied', pkg.name + ' client disposed'])
  assert.deepEqual(Reflect.ownKeys(sandbox), before)
})
