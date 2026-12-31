import { is, tools } from '../../../packages/contracts/index.js'
import { registerSelfCheck } from '../tools/index.js'
import { check } from '../identity/keys.js'

export function transport(ctx, signal) {
  return async (sessionId, wake, requestId) => {
    check(is('Wake',wake))
    const response = await ctx.sessionController.prompt({
      sessionId, requestId, mode:'queue',
      content:[{type:'text',text:JSON.stringify(wake)}]
    },AbortSignal.any([signal,AbortSignal.timeout(5000)]))
    return response?.accepted === true
  }
}

// One bounded pass after commit or explicit recovery. Never await model completion.
export async function drain({ store, lifecycle, api, owner }, recover = false, onlyGroup) {
  const work = await store.transaction(tx => tx.scan('messaging.inbox').map(r => ({
    ...r.value, hint:tx.get('messaging.outbox',r.id)
  })))
  const occupied = new Set(work.filter(w => w.status === 'claimed').map(w => w.recipient.sessionId))
  const notified = work.filter(w => w.status === 'queued' && w.hint?.status === 'notified')
  const failures = []
  for (const {groupId,deliveryId,recipient,hint,status} of [...notified,...work.filter(w => w.hint?.status === 'pending')]) {
    if (status !== 'queued' || occupied.has(recipient.sessionId)) continue
    const retry = hint.status === 'notified'
    if (retry) occupied.add(recipient.sessionId)
    if (onlyGroup && onlyGroup !== groupId || retry && !recover) continue
    const row = await lifecycle.snapshot(groupId)
    if (row.record.state !== 'active') continue
    const result = await (retry ? api.recoverWake : api.wake)(owner,row.revision,groupId,deliveryId)
    if (result.ok && result.value.notified) occupied.add(recipient.sessionId)
    else failures.push(result.code ?? 'UNKNOWN_HANDOFF')
  }
  return failures
}

export function register(ctx, defineTool, service, sessions) {
  const { api, store, lifecycle, run } = service
  const registry = { register(tool) { return ctx.tools.register(tool) } }
  registerSelfCheck(registry, options => defineTool({ ...options,
    execute:(args,exec) => run(() => options.execute(args,exec))
  }), sessions)
  const string = description => ({type:'string',description})
  const definitions = {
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
      description:method === 'claim' ? 'Claim a delivery. Never execute a recovered claim again.'
        : method === 'result' ? 'Record the terminal status of your claim.' : 'Reply to a group message.',
      output:{schema:{type:'string'},render:(_,text) => [{type:'text',text}]},
      async execute(args,exec) {
        const deny = JSON.stringify({ok:false,code:'FORBIDDEN'})
        if (!is(input,args)) return JSON.stringify({ok:false,code:'INVALID_INPUT'})
        try {
          return await run(async () => {
            const actor = await sessions.caller(exec)
            if (!actor?.sessionId) return deny
            const id = method === 'reply' ? args.groupId : await store.transaction(tx => {
              const delivery = args.deliveryId ?? tx.get('messaging.grantIds',args.claimId)
              const item = delivery && tx.get('messaging.inbox',delivery)
              if (item?.recipient.sessionId === actor.sessionId) return item.groupId
            })
            if (!id) return deny
            const row = await lifecycle.snapshot(id)
            if (!row) return deny
            const result = method === 'reply' ? await api.reply(exec,row.revision,args)
              : await api[method](exec,row.revision,id,args)
            if (!result.ok || !is(output,result)) return deny
            if (method !== 'claim') await drain(service).catch(() => console.warn('Groups handoff unresolved'))
            return JSON.stringify(result)
          })
        } catch { return deny }
      }
    }))
  }
}
