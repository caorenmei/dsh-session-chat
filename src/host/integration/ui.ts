import { is, sameLocation } from '../../../packages/contracts/index.js'
import type { Association, BatchProgress, DefaultView, EffectiveMember, GroupId, Locator,
  MemberCandidate, MemberPane, PanelGroup, SwitchConfirmation } from '../../../packages/contracts/index.js'
import type { GroupView } from '../../client/port.js'
import type { LifecycleSnapshot } from '../lifecycle/index.js'
import { check, digest } from '../identity/keys.js'
import { discovered } from '../identity/documents.js'
import { drain } from './work.js'

type ReadyView = Extract<GroupView, {status: 'ready'}>
type Verified<T extends {identity: unknown}> = T & {identity: EffectiveMember}

export function selectDefault(groupId: GroupId,canonical: Locator,candidates: MemberCandidate[]) {
  const newest = candidates.filter(c => c.identity.role === 'member' && sameLocation(c.location,canonical))
    .sort((a,b) => b.createdAtMs - a.createdAtMs)[0]
  const selection: DefaultView = newest ? {view:'ordinary_member',sessionId:newest.sessionId}
    : {view:'room',empty:'no_eligible_member'}
  check(is('DefaultSelection',{groupId,canonical,candidates,selection}))
  return selection
}

export async function workView({store,api,owner},groupId,revision) {
  const attempts = await store.transaction(tx => tx.scan('messaging.inbox')
    .map(r => r.value).filter(i => i.groupId === groupId)
    .map(({deliveryId,source,recipient,status,retryOf,memory}) => ({
      deliveryId,taskId:source.taskId,batchId:source.batchId,sessionId:recipient.sessionId,
      status,retryOf,reads:Object.entries(memory).map(([field,id]) => ({
        kind:field === 'groupRevision'?'group':'member',revision:id,
        contentHash:id === null ? null : tx.get('integration.hashes',id)
      }))
    })))
  const batches: BatchProgress[] = []
  for (const id of new Set(attempts.map(a => a.batchId).filter(Boolean))) {
    const result = await api.progress(owner,revision,groupId,id)
    check(result.ok)
    batches.push(result.value)
  }
  return {attempts,batches}
}

async function ownerMemory(s,c) {
  const {groupId,kind,sessionId,revision,expectedRevision,body} = c
  const slot = {groupId,kind}
  const file = c.type === 'correctMemory'
    ? await s.memory.correct(s.owner,revision,{...slot,expectedRevision,body},sessionId)
    : await s.memory.read(s.owner,revision,slot,sessionId)
  const audit = await s.store.transaction(tx => {
    const entries: Array<{seq:number; role:string; phase:string; timestamp:string; revision:string}> = []
    let after = 0
    for (;;) {
      const page = tx.audit(after)
      for (const {seq,value:v} of page) {
        after = seq
        if (v.groupId === groupId && v.target?.kind === kind && v.target.sessionId === sessionId &&
            ['correct_memory','write_group_memory','write_member_memory'].includes(v.operation))
          entries.push({seq,role:v.author.role,phase:v.phase,timestamp:v.timestamp,revision:v.revision})
      }
      if (page.length < 100) return entries.slice(-10).reverse()
    }
  })
  return {body:file.body,revision:file.revision,contentHash:file.contentHash,role:file.author?.role,audit}
}

export async function snapshot(ctx,s): Promise<ReadyView> {
  const { lifecycle, api, owner, store, ports } = s
  const groups: PanelGroup[] = [], rooms: ReadyView['rooms'] = [], panes: MemberPane[] = []
  const directory: SwitchConfirmation[] = [], sessions: ReadyView['sessions'] = [], revisions: Record<string,number> = {}
  const registry = ctx.workspaceRegistry
  const ids = await store.transaction(tx => tx.scan('lifecycle.groups').map(r => r.id))
  const rows: LifecycleSnapshot[] = []
  for (const id of ids) {
    let row = await lifecycle.snapshot(id)
    for (const {sessionId,bindingId,role} of row.record.entries) {
      if (row.record.state === 'deleted' || role === 'admin' && row.record.state === 'pending_rebind') continue
      const prior = role === 'admin' ? row.adminArchived :
        row.inactive.some(b => b.bindingId === bindingId && b.status === 'archived')
      const archived = registry.archivedSessionIds.includes(sessionId)
      if (prior === archived) continue
      try {
        await lifecycle.observe({actor:'runtime',profileId:ports.profileId,groupId:id,sessionId,bindingId,
          expectedRevision:row.revision,correlationId:crypto.randomUUID(),action:archived?'archived':'live'})
        row = await lifecycle.snapshot(id)
      } catch { console.warn('Groups archive observation unavailable') }
    }
    rows.push(row)
  }
  const live = rows.filter(row => row.record.state !== 'deleted')
  const candidatesByGroup = new Map<GroupId,MemberCandidate[]>(live.map(r => [r.record.groupId,[]]))
  const issues = new Set<string>(), scans = new Map<string,Set<GroupId>>(), overlays = new Map<GroupId,PanelGroup>()
  const unknown = reason => ({role:'unknown',state:'unverified',evidence:'unknown',
    reason:is('VerificationReason',reason) ? reason : 'unreachable'})
  for (const {header} of await ctx.sessionQuery.listSessions(ports.signal)) {
    const sessionId = header.id
    if (header.agentPreset !== 'standard' || !is('SessionId',sessionId)) continue
    const exec = ports.reader(header)
    let location, failure, name = sessionId
    const associations: Association[] = []
    const archived = registry.archivedSessionIds.includes(sessionId)
    try {
      const {session,events} = await ctx.sessionQuery.readSession(sessionId)
      check(session.id === sessionId && session.createdAt === header.createdAt &&
        Number.isSafeInteger(header.createdAt) && header.createdAt >= 0,'session_unknown')
      name = events.findLast(e => e.type === 'session/title')?.data.title?.trim() || sessionId
      location = (await ports.resolve(sessionId,exec)).location
    } catch (e) {
      failure = unknown(e.message)
      issues.add(failure.reason)
    }
    if (location && !archived) sessions.push({sessionId,name})
    const related = new Set(live.filter(({record}) => record.entries.some(b =>
      b.sessionId === sessionId || location && sameLocation(location,b.location)) ||
      record.revoked.some(b => b.sessionId === sessionId)).map(r => r.record.groupId))
    if (location) {
      const key = JSON.stringify(location)
      if (!scans.has(key)) {
        const files = new Set<GroupId>()
        try {
          for (const folder of await (await ports.files(location)).list()) {
            if (!folder.startsWith('g-')) continue
            try { files.add(discovered(folder)) } catch { issues.add('unreadable') }
          }
        } catch { issues.add('unreachable') }
        scans.set(key,files)
      }
      for (const id of scans.get(key)!)
        if (!rows.some(r => r.record.groupId === id && r.record.state === 'deleted')) related.add(id)
    }
    for (const groupId of related) {
      const identity = failure ?? await lifecycle.identity.query(exec,groupId)
      if (!candidatesByGroup.has(groupId) && identity.role === 'unknown') {
        const {state,reason} = identity
        overlays.set(groupId,{groupId,state,reason})
      }
      associations.push({groupId,identity})
      if (location) candidatesByGroup.get(groupId)?.push({sessionId,identity,location,createdAtMs:header.createdAt})
    }
    check(archived === registry.archivedSessionIds.includes(sessionId),'session_unknown')
    if (!associations.length || archived) continue
    const memberships = associations.filter((a): a is Verified<Association> => is('EffectiveMember',a.identity))
    const icon = memberships.length ? 'lit' : associations.some(a => a.identity.role === 'unknown') ? 'unknown' : 'unlit'
    const entry: SwitchConfirmation = { targetName:name, selectedGroupId:associations[0].groupId, viewOnly:true,
      grantsMembership:false,requiresConfirmation:true,target:{sessionId,icon,groups:associations} }
    check(is('SwitchConfirmation',entry))
    directory.push(entry)
    if (memberships.length) {
      const pane: MemberPane = {sessionId,visible:true,groups:memberships}
      check(is('MemberPane',pane))
      panes.push(pane)
    }
  }
  for (const { record, revision, cleanup } of rows) {
    const {groupId,state,canonical} = record
    revisions[groupId] = revision
    if (state === 'deleted') { groups.push({groupId,state,cleanup:cleanup!}); continue }
    const room = await api.room(owner,revision,groupId)
    if (!room.ok) {
      groups.push({groupId,state:'unverified',reason:'unreachable'})
      continue
    }
    const candidates = candidatesByGroup.get(groupId)!
    const defaultView = selectDefault(groupId,canonical,candidates)
    groups.push({groupId,state,roomAvailable:true,managementAvailable:true,defaultView})
    const members = candidates.filter((c): c is Verified<MemberCandidate> => is('EffectiveMember',c.identity))
      .map(({sessionId,identity}) => ({sessionId,role:identity.role,name:sessions.find(a => a.sessionId === sessionId)!.name}))
    const deliveries = await store.transaction(tx => tx.scan('messaging.inbox')
      .filter(r => r.value.groupId === groupId).map(({id,value}) => {
        const hint = tx.get('messaging.outbox',id)
        return value.status !== 'queued' ? value.status : hint?.status === 'notified' ? 'notified'
          : hint?.attempts ? 'handoff_unknown' : 'queued'
      }))
    rooms.push({groupId,members,messages:room.value,deliveries,...await workView(s,groupId,revision)})
  }
  groups.push(...overlays.values())
  const panel: ReadyView['panel'] = groups.length ? {groups} : {empty:'no_groups'}
  check(is('GroupPanel',panel))
  return {status:'ready',instance:s.instance,panel,rooms,panes,directory,issues:[...issues],sessions,revisions,workspaces:ports.roots()}
}

// Keep bodies out of polling and member panes. The index supplies order and
// IDs only. Reauthorize every stored message through the combined facade.
async function privateThreads({api,owner,store},groupId,revision) {
  const ids = await store.transaction(tx => tx.scan('messaging.messages')
    .filter(({value:{message:m}}) => m.groupId === groupId && m.scope.visibility === 'private')
    .sort((a,b) => a.value.sequence - b.value.sequence).map(r => r.id))
  const threads = new Map()
  for (const id of ids) {
    const result = await api.message(owner,revision,groupId,id)
    check(result.ok)
    const {sender,scope,messageId,parentMessageId,body} = result.value
    check(scope.visibility === 'private' && messageId === id)
    if (sender.kind === 'owner') {
      check(scope.recipient.kind === 'session' && !parentMessageId)
      threads.set(id,{messageId,sessionId:scope.recipient.sessionId,body,replies:[]})
    } else {
      const thread = threads.get(parentMessageId)
      check(thread && thread.sessionId === sender.sessionId && scope.recipient.kind === 'owner')
      thread.replies.push({messageId,body})
    }
  }
  return {groupId,threads:[...threads.values()].reverse()}
}

export async function command(s,c) {
  const { lifecycle, api, owner, ports } = s
  check(is('Identifier',c.requestId))
  const fields = new Map([
    ['readPrivate',[]],
    ['readMemory',['kind','sessionId']],['correctMemory',['kind','sessionId','expectedRevision','body']],
    ['cancelTask',['batchId','taskId','deliveryId']],['prepareRetry',['deliveryId']],
    ['retry',['deliveryId','sideEffectsAcknowledged']],
    ['create',['workspaceId']],['add',['sessionId']],['remove',['sessionId']],
    ['send',['body','mentions','privateTo']],['pause',[]],['resume',[]],['wake',[]],['cleanup',[]],
    ['delete',['confirmed']],['deleteAdmin',['confirmed']],['rebind',['confirmed']]
  ]).get(c.type)
  check(fields && Object.keys(c).every(k => ['type','requestId',...fields,
    ...(c.type === 'create' ? [] : ['groupId','revision'])].includes(k)))
  const groupId = c.type === 'create' ? digest(JSON.stringify([ports.profileId,c.requestId])).slice(0,32) : c.groupId
  check(is('GroupId',groupId))
  const row = await lifecycle.snapshot(groupId)
  const expectedRevision = c.type === 'create' ? null : c.revision
  if (c.type === 'readPrivate') {
    check(row && row.revision === expectedRevision && row.record.state !== 'deleted')
    return privateThreads(s,groupId,expectedRevision)
  }
  if (c.type === 'wake') check(row?.revision === expectedRevision && row.record.state === 'active')
  if (['readMemory','correctMemory'].includes(c.type)) {
    check(row && row.revision === expectedRevision)
    return ownerMemory(s,c)
  }
  if (c.type === 'prepareRetry') {
    check(row?.revision === expectedRevision && row.record.state === 'active')
    const {attempts} = await workView(s,groupId,expectedRevision)
    check(attempts.some(a => a.deliveryId === c.deliveryId && ['failed','unknown'].includes(a.status)) &&
      !attempts.some(a => a.retryOf === c.deliveryId))
    return {requestId:s.warnings.issue(c)}
  }
  if (c.type === 'retry') {
    check(s.warnings.valid(c) && c.sideEffectsAcknowledged === true)
    const result = await api.retry(owner,expectedRevision,{groupId,deliveryId:c.deliveryId,
      requestId:c.requestId,sideEffectsAcknowledged:true})
    check(result.ok,result.code)
  } else if (c.type === 'cancelTask') {
    const {batchId,taskId,deliveryId} = c
    const progress = await api.progress(owner,expectedRevision,groupId,batchId)
    check(progress.ok && progress.value.tasks.some(t => t.taskId === taskId && t.deliveryId === deliveryId))
    const result = await api.cancel(owner,expectedRevision,{groupId,batchId,taskId})
    check(result.ok,result.code)
  } else if (c.type === 'send') {
    if ('privateTo' in c) check(is('SessionId',c.privateTo) && !('mentions' in c))
    const scope = 'privateTo' in c ? {visibility:'private',recipient:{kind:'session',sessionId:c.privateTo}}
      : {visibility:'public',mentions:'mentions' in c ? c.mentions : []}
    if (scope.visibility === 'public') check(!/(?:^|\s)@\S/iu.test(c.body))
    const result = await api.send(owner,expectedRevision,{groupId,requestId:c.requestId,scope,body:c.body})
    check(result.ok,result.code)
  } else if (c.type !== 'wake') {
    const action = new Map(Object.entries({create:'create',add:'add_member',remove:'remove_member',
      pause:'pause',resume:'resume',rebind:'rebind',delete:'delete_group',deleteAdmin:'delete_admin_session',
      cleanup:'retry_cleanup'})).get(c.type)
    check(action)
    const input: {action:string; actor:'owner'; groupId:string; expectedRevision:number|null;
      correlationId:string; sessionId?:string; confirmed?:true} = {
      action:action!, actor:'owner', groupId, expectedRevision, correlationId:c.requestId }
    if (['create','rebind'].includes(c.type)) Object.assign(input,{mode:'group',
      canonical:c.type === 'create' ? ports.canonical(c.workspaceId) : row.record.canonical})
    if (['add','remove'].includes(c.type)) {
      input.sessionId = c.sessionId
      if (c.type === 'add') await ports.targetExec(c.sessionId)
    }
    if (['delete','deleteAdmin','rebind'].includes(c.type)) check(c.confirmed === true)
    if (c.type === 'delete') input.confirmed = true
    if (c.type === 'deleteAdmin') input.sessionId = row.record.adminSessionId
    await lifecycle.command(owner,input)
  }
  if (['send','resume','rebind','wake','retry','cancelTask'].includes(c.type)) {
    const {accepted,failures} = await drain(s,c.type === 'wake',groupId)
    if (c.type === 'wake') check(accepted > 0 && !failures.length)
    if (failures.length) console.warn('Groups pending wake',failures.join(','))
  }
}

function allowedSource(headers) {
  const site = headers['sec-fetch-site']
  return site === 'same-origin' || (site === undefined && headers.origin === undefined &&
    headers['sec-fetch-mode'] === 'cors' &&
    /(?:^|\s)@deepseek-ai\/dsh-desktop\/\d[\w.+-]*(?=\s|$)/.test(headers['user-agent']))
}

export function route(ctx,s) {
  return ctx.webServer.register({kind:'exact',path:'/dsh-groups/v04',auth:'required',
    async handler(req,res,peer) {
      res.setHeader('Cache-Control','no-store')
      res.setHeader('Content-Type','application/json')
      try {
        check(peer?.principal.kind === 'owner' && !peer.signal.aborted &&
          ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
          req.method === 'POST' && allowedSource(req.headers) &&
          req.headers['content-type'] === 'application/json')
        let body = ''
        req.setEncoding('utf8')
        for await (const part of req) { body += part; check(body.length <= 1600000) }
        const data = JSON.parse(body)
        check(JSON.stringify(data) === body && (body.length <= 65536 || data?.type === 'correctMemory'))
        const view = await s.run(async () => {
          peer.signal.throwIfAborted()
          const reply = data !== null && await command(s,data)
          peer.signal.throwIfAborted()
          return reply ? {reply} : snapshot(ctx,s)
        })
        peer.signal.throwIfAborted()
        res.end(JSON.stringify(view))
      } catch (error) {
        console.warn('Groups request failed',error.code ?? 'UNAVAILABLE')
        res.writeHead(409)
        res.end('{"status":"error"}')
      }
    }
  })
}
