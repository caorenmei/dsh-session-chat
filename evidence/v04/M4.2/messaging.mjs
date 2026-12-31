import { registerHooks } from 'node:module'

const original = new URL('../../../tests/host/messaging/fixture.js', import.meta.url).href
const replacement = new URL('../../../tests/host/dispatch/fixture.js', import.meta.url).href
registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context)
    return result.url === original ? { ...result, url: replacement } : result
  },
})
await import('../../../tests/host/messaging/index.js')
