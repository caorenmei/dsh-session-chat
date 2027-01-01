import { agentMemory } from './workflows.js'
import { currentBinding } from '../lifecycle/work.js'
import { is, tools } from '../../../packages/contracts/index.js'
import type { Recipient, Wake, InboxItem } from '../../../packages/contracts/index.js'
import { registerSelfCheck } from '../tools/index.js'
import { check } from '../identity/keys.js'

export function transport(ctx, signal: AbortSignal) {
  return async (sessionId: string, wake: Wake, requestId: string) => {
    check(is('Wake',wake))
    const response = await ctx.sessionController.prompt({
      sessionId, requestId, mode:'queue',
      content:[{type:'text',text:JSON.stringify(wake)}]
    },AbortSignal.any([signal,AbortSignal.timeout(5000)]))
    return response?.accepted === true
  }
}

async function schedulingRow(lifecycle, groupId) {
  try { return await lifecycle.snapshot(groupId) }
  catch { return null }
}

// A claimed inbox row survives restart. Only durable lifecycle changes can
// release it before a terminal result. File verification governs access, not
// occupancy. In particular, an archived member can return on the same binding.
function released(row, {sessionId,bindingId}: Recipient) {
  if (!row) return false
  const {record,inactive} = row
  const matches = b => b.sessionId === sessionId && b.bindingId === bindingId
  return record.state === 'deleted' ||
    record.state === 'pending_rebind' && record.adminSessionId === sessionId ||
    record.revoked.some(matches) ||
    inactive.some(b => matches(b) && b.status === 'absent') ||
    record.entries.some(b => b.sessionId === sessionId && b.bindingId !== bindingId)
}

// Advisory scan only. The service FIFO covers this pass, including the
// bounded queue handoff. Every reservation rechecks authority and ordering.
interface Handoff {
  sessionId: string
  deliveryId: string
  selected: boolean
  attempted: boolean
  notified: boolean
  afterMessage: number
  ordinal: number
  args: [owner: object, revision: number, groupId: string, deliveryId: string]
}

export async function drain({ store, lifecycle, api, owner }, recover = false, onlyGroup?: string) {
  const work: InboxItem[] = await store.transaction(tx => tx.scan('messaging.inbox')
    .map(r => r.value).filter(w => w.status === 'claimed' || w.status === 'queued' &&
      (!onlyGroup || onlyGroup === w.groupId || tx.get('messaging.outbox',w.deliveryId)?.attempts)))
  const rows = new Map(), occupied = new Set<string>(), queue: Handoff[] = [], spent: string[] = []
  const report: {accepted: number; skipped: number; failures: string[]} = { accepted:0, skipped:0, failures:[] }
  for (const {groupId,deliveryId,recipient,status} of work) {
    const {sessionId,bindingId} = recipient
    const selected = !onlyGroup || onlyGroup === groupId
    if (!rows.has(groupId)) rows.set(groupId,await schedulingRow(lifecycle,groupId))
    const row = rows.get(groupId)
    if (status === 'claimed') {
      if (!released(row,recipient)) occupied.add(sessionId)
      if (selected) report.skipped++
      continue
    }
    if (!row) {
      if (selected) report.failures.push('UNAVAILABLE')
      continue
    }
    if (currentBinding(row,sessionId)?.bindingId !== bindingId ||
        row.record.state !== 'active') {
      if (selected) report.skipped++
      continue
    }
    const args: Handoff['args'] = [owner,row.revision,groupId,deliveryId]
    const facts = await api.inspectDelivery(...args)
    if (!facts.ok) {
      if (selected) report.failures.push(facts.code)
      continue
    }
    if (facts.value.claimed) {
      occupied.add(sessionId)
      if (selected) report.skipped++
    } else if (facts.value.spent) {
      if (selected) spent.push(deliveryId)
    } else queue.push({ ...facts.value, sessionId, deliveryId, selected, args })
  }

  // Outstanding handoffs (including lost acknowledgements) precede new
  // work across groups. Store scan order is by ID, not insertion order.
  queue.sort((a,b) => Number(b.attempted) - Number(a.attempted) ||
    a.afterMessage - b.afterMessage || a.ordinal - b.ordinal)
  const handoffs = new Map<string, Handoff>()
  for (const candidate of queue) {
    const {sessionId,selected,attempted,notified,args} = candidate
    if (occupied.has(sessionId)) {
      if (selected) report.skipped++
      continue
    }
    // Earlier wakes in this pass may have spent the last claim capacity
    // (including via a sibling on the same chain). Recheck before blocking.
    const prior = handoffs.get(sessionId)
    if (prior) {
      const current = await api.inspectDelivery(...prior.args)
      if (!current.value?.spent) {
        occupied.add(sessionId)
        if (selected) report.skipped++
        continue
      }
      handoffs.delete(sessionId)
      if (prior.selected) spent.push(prior.deliveryId)
    }
    if (attempted) handoffs.set(sessionId,candidate)
    if (!selected) continue
    if (notified && !recover) {
      report.skipped++
      continue
    }
    const result = await (notified ? api.recoverWake : api.pumpWake)(...args)
    if (result.ok && result.value.notified) report.accepted++
    else report.failures.push(result.code ?? 'UNKNOWN_HANDOFF')
    // A thrown transport can have enqueued a turn before losing its ACK.
    if (result.ok || result.code === 'UNAVAILABLE') handoffs.set(sessionId,candidate)
  }
  // Only advance() in a successful successor transaction can retire these.
  if (spent.length) await store.transaction(tx => {
    for (const id of spent) if (!tx.get('messaging.retirements',id))
      report.failures.push('BUDGET_EXCEEDED')
  })
  return report
}

// A queued callback can outlive a pause. Another group may have acquired
// this session meanwhile. The service FIFO holds through the actual claim.
async function canClaim({store,lifecycle}, sessionId, deliveryId) {
  const others = await store.transaction(tx => {
    const item = tx.get('messaging.inbox',deliveryId)
    if (item?.status !== 'queued') return [] // grant recovery has its own guard
    return tx.scan('messaging.inbox').map(r => r.value).filter(w =>
      w.status === 'claimed' && w.recipient.sessionId === sessionId)
  })
  for (const other of others) {
    const row = await schedulingRow(lifecycle,other.groupId)
    if (!released(row,other.recipient)) return false
  }
  return true
}

export function register(ctx, defineTool, service, sessions) {
  const { api, store, lifecycle, run } = service
  const registry = { register(tool) { return ctx.tools.register(tool) } }
  registerSelfCheck(registry, options => defineTool({ ...options,
    execute:(args,exec) => run(() => options.execute(args,exec))
  }), sessions)
  const string = description => ({type:'string',description})
  registry.register(defineTool({
    name:'group_room',host:'independent',parameters:{groupId:string('Associated group')},
    description:'Read public group messages and parent IDs. This does not grant work.',
    output:{schema:{type:'string'},render:(_,text) => [{type:'text',text}]},
    async execute(args,exec) {
      try {
        return await run(async () => {
          check(is('SelfCheckInput',args) && args.groupId && (await sessions.caller(exec))?.kind === 'session')
          const row = await lifecycle.snapshot(args.groupId)
          const result = await api.room(exec,row.revision,args.groupId)
          check(result.ok)
          return JSON.stringify(result)
        })
      } catch { return JSON.stringify({ok:false,code:'FORBIDDEN'}) }
    }
  }))
  const slot = {groupId:string('Associated group'),kind:string('group or member (your own file)')}
  for (const write of [false,true]) {
    registry.register(defineTool({
      name:write?'group_memory_write':'group_memory_read', host:'independent',
      description:write?'Update own member memory or, as administrator, group memory. Read first.'
        :'Read group or own member memory. Claim the hinted delivery first.',
      parameters:write?{...slot,expectedRevision:string('Read revision, empty string for absent file'),
        body:string('New explicit memory text')}:slot,
      output:{schema:{type:'string'},render:(_,text) => [{type:'text',text}]},
      async execute(args,exec) {
        try {
          return await run(async () => {
            const actor = await sessions.caller(exec)
            check(actor?.kind === 'session')
            const value = await agentMemory(service,actor,exec,args,write)
            return JSON.stringify({ok:true,value})
          })
        } catch { return JSON.stringify({ok:false,code:'FORBIDDEN'}) }
      }
    }))
  }
  const definitions = {
    dispatch:{ groupId:string('Group'), requestId:string('Stable request ID'), instruction:string('Work to decompose') },
    claim: { deliveryId:string('Delivery ID from the claim hint') },
    result: { claimId:string('Original grant'), status:string('succeeded, failed or unknown'), detail:string('Optional detail') },
    reply: { groupId:string('Group'), requestId:string('Stable request ID'), parentMessageId:string('Parent message'),
      body:string('Reply'), mentions:{type:'array',items:{type:'string'},description:'Public session IDs only'} }
  }
  for (const [method,parameters] of Object.entries(definitions)) {
    const name = 'group_' + method
    const [input,output] = tools[name]
    registry.register(defineTool({
      name, host:'independent', parameters,
      description:method === 'dispatch' ? 'Administrator only. Dispatch from the current claimed message before submitting its result.'
        : method === 'claim' ? 'Claim a hinted delivery. Handle first grants, use group_reply for messages, then group_result. Never execute a recovered claim again.'
        : method === 'result' ? 'Record the terminal status of your claim.'
        : 'Reply explicitly to a parent message. Private replies must target the original owner message and omit mentions. For public replies use concrete session IDs. Empty mentions route to the administrator.',
      output:{schema:{type:'string'},render:(_,text) => [{type:'text',text}]},
      async execute(args,exec) {
        const deny = JSON.stringify({ok:false,code:'FORBIDDEN'})
        if (!is(input,args)) return JSON.stringify({ok:false,code:'INVALID_INPUT'})
        try {
          return await run(async () => {
            const actor = await sessions.caller(exec)
            if (!actor?.sessionId) return deny
            const scoped = method === 'reply' || method === 'dispatch'
            const id = scoped ? args.groupId : await store.transaction(tx => {
              const delivery = args.deliveryId ?? tx.get('messaging.grantIds',args.claimId)
              const item = delivery && tx.get('messaging.inbox',delivery)
              if (item?.recipient.sessionId === actor.sessionId) return item.groupId
            })
            if (!id) return deny
            if (method === 'claim' && !await canClaim(service,actor.sessionId,args.deliveryId))
              return JSON.stringify({ok:false,code:'UNAVAILABLE'})
            const row = await lifecycle.snapshot(id)
            if (!row) return deny
            const result = scoped ? await api[method](exec,row.revision,args)
              : await api[method](exec,row.revision,id,args)
            if (!is(output,result)) return deny
            if (!result.ok) return method === 'dispatch' ? JSON.stringify(result) : deny
            if (method !== 'claim') await drain(service).catch(() => console.warn('Groups handoff unresolved'))
            return JSON.stringify(result)
          })
        } catch { return deny }
      }
    }))
  }
}
