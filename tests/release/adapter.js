import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const inject = ['llm','workspaceRegistry']
export async function apply(ctx) {
  const {DSH_HOME:home, DSH_INSTALL_DIR:install} = process.env
  assert.match(home,/v04-m73-[\w-]+$/)
  assert.equal(import.meta.dirname,join(home,'profiles/web/node_modules/m71-local'))
  const {version} = JSON.parse(readFileSync(join(install,'package.json')))
  assert.equal(version,'0.4.0-rc.2')
  const {LlmAdapter} = await import(pathToFileURL(resolve(install,'../dsh-llm/lib/index.js')))
  class Local extends LlmAdapter {
    async listModels() { return [await this.resolveModel('m71-local','offline')] }
    async *stream() {
      yield {type:'text-delta',index:0,text:'offline'}
      yield {type:'finish',reason:{kind:'stop'}}
    }
  }
  ctx.llm.registerAdapter(['m71-local'],new Local())
  ctx.on('llm/stream',(options,next) => {
    assert.equal(options.provider,'m71-local')
    return next()
  },{global:true})
  if (!ctx.workspaceRegistry.list().length) await ctx.workspaceRegistry.create(join(home,'work'))
  if (process.env.M73) (await import('./control.js')).monitor(ctx,home)
  console.log('M71 offline adapter ready '+version)
}
