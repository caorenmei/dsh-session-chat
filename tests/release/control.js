// Test bundle only. No control socket or product hooks.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function monitor(ctx,home) {
  const file = name => join(home,name)
  ctx.effect(() => {
    let busy = false
    const timer = setInterval(async () => {
      if (busy) return
      if (existsSync(file('stop'))) {
        clearInterval(timer)
        const fibers = [...ctx.get('loader').entries()].filter(e=>e.options.id==='dsh-groups' && e.fiber).map(e=>e.fiber)
        const active = ctx.get('tools').getAll().some(t=>t.name.startsWith('group_'))
        if (fibers.length!==Number(active)) throw Error('unexpected Groups fiber count')
        for (const fiber of fibers) await fiber.dispose()
        console.log('M73 disposed Groups fibers',fibers.length)
        process.exit(0)
      }
      if (!existsSync(file('request'))) return
      busy = true
      try {
        renameSync(file('request'),file('working'))
        const {admin,enable} = JSON.parse(readFileSync(file('working')))
        const tools = ctx.get('tools').getAll().filter(t=>t.name.startsWith('group_')).map(t=>t.name)
        const handle = Boolean(ctx.get('agents').get(admin))
        if (typeof enable === 'boolean') {
          const manager = ctx.get('pluginManager')
          if (!manager) throw Error('pluginManager service absent')
          await manager.setBundleEnabled('@dsh-groups/plugin',enable)
        }
        writeFileSync(file('reply.tmp'),JSON.stringify({tools,handle}))
      } catch (e) {
        writeFileSync(file('reply.tmp'),JSON.stringify({error:e.message}))
      }
      renameSync(file('reply.tmp'),file('reply'))
      busy = false
    },100)
    return () => clearInterval(timer)
  })
}
