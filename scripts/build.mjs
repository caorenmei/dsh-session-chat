import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { apply, inject } from '@dsh-groups/plugin'

// Both entries ship as source. Validate the browser script as a classic
// script, without bundling Node dependencies into the Web profile.
assert.equal(typeof apply, 'function')
assert.ok(Array.isArray(inject))
const modules = []
const client = new URL(import.meta.resolve('@dsh-groups/plugin/client'))
runInNewContext(readFileSync(client, 'utf8'), {
  window: { __ModuleLoader__: { load: entry => modules.push(entry) } },
}, { filename: client.pathname })
assert.equal(modules.length, 1)
assert.equal(modules[0].id, '@dsh-groups/plugin')
assert.equal(typeof modules[0].factory().apply, 'function')
console.log('Host and Web entries validated (source build)')
