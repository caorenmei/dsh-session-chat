import assert from 'node:assert/strict'
import { copyFileSync, readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Keep index.d.ts as the generated public contract, separate from the
// validator implementation. Publish the compiled validator at its old URL.
const contracts = new URL('../packages/contracts/', import.meta.url)
copyFileSync(new URL('validator.js', contracts), new URL('index.js', contracts))
execFileSync(process.execPath, [fileURLToPath(new URL('generate.js', contracts)), '--check'], { stdio: 'inherit' })
const { apply, inject } = await import('@dsh-groups/plugin')
// Validate the browser entry as a classic script, without Node dependencies.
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
console.log('Compiled Host and Web entries validated')
