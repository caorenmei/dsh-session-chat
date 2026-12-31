// Stage the unchanged local provider and loopback runner in ignored scratch.
import { readFileSync,writeFileSync,mkdirSync,mkdtempSync,copyFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fixture } from './fixture.mjs'
const root = resolve(import.meta.dirname,'../..')
const src = join(root,'spikes/v04/integration')
mkdirSync(join(root,'.tmp'),{recursive:true})
const dir = mkdtempSync(join(root,'.tmp/v04-m5-run-'))
const read = name => readFileSync(join(src,name),'utf8').replaceAll('\r\n','\n')
for (const file of ['package.json','cordis.patch.yml','local.cjs']) copyFileSync(join(src,file),join(dir,file))
writeFileSync(join(dir,'index.js'),read('index.js').replace('v04-m13-', 'v04-m5-'))
writeFileSync(join(dir,'run.mjs'),read('run.mjs')
  .replace("'../../..'","'../..'").replace('v04-m13-', 'v04-m5-')
  .replace('evidence/v04/M1.3','evidence/v04/M5.4')
  .replace("['seed', 'restart']","['seed']")
  .replace('JSON.stringify(ids.member)','JSON.stringify(ids)'))
const adapter = `
ctx.inject(['uiWorkspace'], scope => {
  let state = (${fixture})(fixtureMember,'zh')
  const listeners = new Set()
  scope.provide('groupUi', {
    getSnapshot:() => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    ownerCommand() { throw Error('fixture only') },
    navigate(sessionId,groupId) {
      console.info('M13 navigate '+sessionId+' '+groupId)
      scope.uiWorkspace.openSession(sessionId)
    }
  })
  window.fixtureLoss = () => {
    state = {...state,panes:[],directory:[],rooms:[],panel:{empty:'no_groups'}}
    listeners.forEach(fn => fn())
  }
})
`
writeFileSync(join(dir,'client.js'),readFileSync(join(root,'src/client/index.js'),'utf8')
  .replace("id: '@dsh-groups/plugin'","id: 'dsh-m13-probe'").replace('apply(ctx) {','apply(ctx) {'+adapter))
const flow = readFileSync(join(import.meta.dirname,'flow.js'),'utf8')
const browser = read('browser.mjs')
writeFileSync(join(dir,'browser.mjs'),browser.slice(0,browser.indexOf('    await capture(\'initial\')'))+
  browser.slice(browser.indexOf('    const clicked'),browser.indexOf('    await capture(\'after\')'))+
  flow+browser.slice(browser.indexOf('  } finally {')))
await import(pathToFileURL(join(dir,'run.mjs')))
