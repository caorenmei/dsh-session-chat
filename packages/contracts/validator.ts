import { definitions, define, string, nat, literal as L, union as U, list, object as O } from './schema.js'
import type { Schema, Value } from './schema.js'
import type { Contracts, ContractName } from './index.js'

export const version = '0.4'
const v = L(version)
const id = define('Identifier', string, x => !/[\s\x00-\x1f\x7f-\x9f]/u.test(x))
const groupId = define('GroupId', id)
const sessionId = define('SessionId', id)
const bindingId = define('BindingId', id)
const deliveryId = define('DeliveryId', id)
const messageId = define('MessageId', id)
const claimId = define('ClaimId', id)
const requestId = define('IdempotencyKey', id)
const batchId = define('BatchId', id)
const taskId = define('TaskId', id)
const chainId = define('ChainId', id)
const role = define('BoundRole', L('admin','member'))
const location = define('Locator', O({ executionHostId:id, directoryId:id }))
const canonical = location
export function sameLocation(a: unknown,b: unknown) {
  return location.test(a) && location.test(b) &&
    a.executionHostId === b.executionHostId && a.directoryId === b.directoryId
}
const revision = define('Revision', nat)
const base = { version:v, groupId, revision, canonical }
const binding = define('Binding', O({ sessionId, bindingId, role, location }))
const descriptor = define('GroupDescriptor', O({ ...base, kind:L('group'), adminSessionId:sessionId }))
const roster = define('Roster', O({ ...base, kind:L('roster'),
  entries:list(binding,1,b => b.sessionId) }), x => {
  const admins = x.entries.filter(e => e.role === 'admin')
  return admins.length === 1 && sameLocation(admins[0].location,x.canonical) &&
    new Set(x.entries.map(e => e.bindingId)).size === x.entries.length
})
const discovery = define('DiscoveryCopy', O({ ...base, kind:L('discovery'), location }))
const exact = define('SessionBinding', O({ ...base, kind:L('binding'), binding }),
  x => x.binding.role !== 'admin' || sameLocation(x.binding.location,x.canonical))
const tombstone = define('Tombstone', O({ ...base, kind:L('tombstone'), state:L('deleted') }))
const payload = define('IdentityPayload', U(descriptor, roster, discovery, exact, tombstone))
const unsigned = define('SignatureInput', O({ algorithm:id, keyId:id, payload }))
const signed = define('SignatureEnvelope', O({ input:unsigned, signature:id }))

function sortedJSON(x: unknown): string {
  if (Array.isArray(x)) return '[' + x.map(sortedJSON).join(',') + ']'
  if (x === null || typeof x !== 'object') return JSON.stringify(x)
  const record = x as Record<string, unknown>
  return '{' + Object.keys(record).sort().map(k => JSON.stringify(k)+':'+sortedJSON(record[k])).join(',') + '}'
}
export function canonicalBytes(input: unknown) {
  if (!unsigned.test(input)) throw new TypeError('INVALID_SIGNATURE_INPUT')
  return new TextEncoder().encode(sortedJSON(input))
}

const durable = define('LifecycleState', L('active','paused','pending_rebind','deleted'))
const uncertain = L('unknown','unverified','conflict')
const state = define('GroupState', U(durable,uncertain))
const verified = L('file_and_host_verified')
define('Evidence', U(verified,L('file_only','unknown')))
const reason = define('VerificationReason', L('unreachable','unreadable','missing_key','missing_record',
  'invalid_signature','revision_mismatch','location_mismatch','session_unknown','binding_mismatch'))
const effective = define('EffectiveMember', U(
  O({ role:L('admin'), state:L('active','paused'), evidence:verified }),
  O({ role:L('member'), state:L('active','paused','pending_rebind'), evidence:verified })
))
const unknown = define('UnknownIdentity', O({ role:L('unknown'), state:uncertain,
  evidence:L('file_only','unknown'), reason }))
const identity = define('Identity', U(effective,unknown,
  O({ role:L('none'), state:L('active','paused','pending_rebind'), evidence:U(verified,L('file_only')),
    reason:L('no_binding','removed','archived','session_deleted') }),
  O({ role:L('none'), state:L('deleted'), evidence:verified, reason:L('deleted') })
))
const association = define('Association', O({ groupId, identity }))
const associations = list(association,0,x => x.groupId)
const error = define('ErrorCode', L('INVALID_INPUT','UNSUPPORTED_VERSION','CALLER_UNAVAILABLE',
  'FORBIDDEN','UNVERIFIED','CONFLICT','NO_BINDING','REVOKED','PAUSED','PENDING_REBIND',
  'DELETED','INVALID_TRANSITION','HANDLE_BUSY','DELETE_FAILED','BIND_FAILED','CLEANUP_PENDING',
  'INVALID_TARGET','PRIVATE_SCOPE','IDEMPOTENCY_CONFLICT','CLAIM_DENIED','RESULT_UNKNOWN',
  'BUDGET_EXCEEDED','ROOT_REQUIRED','VERSION_CONFLICT','UNAVAILABLE'))
const failure = define('Failure', O({ ok:L(false), code:error }))
const outcome = <T>(schema: Schema<T>) => U(O({ ok:L(true), value:schema }),failure)
const sessionCaller = define('SessionCaller', O({ kind:L('session'), sessionId, location }))
const runtime = define('RuntimeCaller', U(O({ kind:L('owner') }), sessionCaller))
const operation = define('Operation', L('self_check','create','pause','resume','delete_group',
  'rebind','delete_admin_session','add_member','remove_member','leave','read_public','read_private',
  'send_public','send_private','reply','claim','submit_result','wake','dispatch','cancel_task',
  'retry','read_group_memory','write_group_memory','read_member_memory','write_member_memory',
  'correct_memory','retry_cleanup'))
const auth = define('AuthorizationRequest', O({ caller:runtime, operation },
  { groupId, targetSessionId:sessionId, messageId, deliveryId, claimId, batchId, taskId }),
  x => {
    if (!['create','self_check'].includes(x.operation) && !x.groupId) return false
    if (['claim','wake','retry'].includes(x.operation)) return !!x.deliveryId
    if (['read_private','reply'].includes(x.operation)) return !!x.messageId
    if (['add_member','remove_member','read_member_memory','write_member_memory'].includes(x.operation))
      return !!x.targetSessionId
    if (x.operation === 'submit_result') return !!x.claimId
    if (x.operation === 'cancel_task') return !!x.taskId && !!x.batchId
    return true
  })
const decision = define('AuthorizationResult', U(O({ allowed:L(true) }),
  O({ allowed:L(false), code:error })))
// Commands express intent. Only committed facts can witness a transition.
const owner = L('owner')
const mode = L('group')
const yes = L(true)
const no = L(false)
const command = define('LifecycleCommand', U(
  O({ action:L('create','rebind'), actor:owner, groupId, mode, canonical }),
  O({ action:L('pause','resume','delete_group','retry_cleanup'), actor:owner, groupId }),
  O({ action:L('delete_admin_session','add_member','remove_member'), actor:owner, groupId, sessionId }),
  O({ action:L('leave'), actor:L('member'), groupId })
))
const live = L('active','paused')
const creation = { actor:owner, mode, newSessionId:sessionId, canonical, location, signedBindingCommitted:yes }
const transition = define('Transition', U(
  O({ event:L('created'), from:L('new'), to:L('active'), ...creation }),
  O({ event:L('owner_paused','admin_archived'), from:L('active'), to:L('paused') }),
  O({ event:L('owner_resumed','admin_unarchived'), from:L('paused'), to:L('active'),
    adminPresent:yes, adminArchived:no, ownerPaused:no, bindingVerified:yes }),
  O({ event:L('admin_absent'), from:live, to:L('pending_rebind'), oldSessionId:sessionId,
    absence:L('confirmed_permanent'), canonicalFileValid:yes }),
  O({ event:L('admin_rebound'), from:L('pending_rebind'), to:L('active'), ...creation,
    oldSessionId:sessionId, originalCanonical:location }),
  O({ event:L('group_deleted'), actor:owner, from:L('active','paused','pending_rebind'),
    to:L('deleted'), explicit:yes, signedTombstone:signed, hostTombstoneCommitted:yes,
    revokeAll:yes, deleteSessions:no, deleteMemberMemory:no, cleanup:L('pending','complete') })
), x => {
  if (x.event === 'group_deleted') return tombstone.test(x.signedTombstone.input.payload)
  if (x.newSessionId && !sameLocation(x.location,x.canonical)) return false
  return x.event !== 'admin_rebound' || (x.newSessionId !== x.oldSessionId &&
    sameLocation(x.originalCanonical,x.canonical))
})
define('LifecycleEvent', O({ groupId, revision, transition }), x =>
  x.transition.event !== 'group_deleted' ||
  (x.transition.signedTombstone.input.payload.groupId === x.groupId &&
   x.transition.signedTombstone.input.payload.revision === x.revision))
define('LifecycleObservation', U(
  O({ groupId, event:L('admin_delete_failed','handle_busy','rebind_failed','cleanup_pending','cleanup_complete') }),
  O({ groupId, event:L('member_removed','member_deleted','member_archived'), bindingId, role:L('member') }),
  O({ groupId, event:L('verification_failed'), identity:unknown })
))

define('CleanupUpdate', O({ groupId, revision, state:L('deleted'), before:L('pending','complete'),
  after:L('pending','complete') }), x => x.before === 'pending' || x.after === 'complete')

const sender = define('Sender', U(O({ kind:owner }),O({ kind:L('session'), sessionId })))
const recipient = define('Recipient', O({ sessionId, bindingId }))
const ids = list(sessionId,0,x => x)
const scope = define('MessageScope', U(
  O({ visibility:L('public'), mentions:ids }),
  O({ visibility:L('private'), recipient:sender })
))
const parentMessageId = messageId
type Sender = Value<typeof sender>
const attributed = (x: { sender: Sender; parentMessageId?: string; messageId: string }) => x.sender.kind === 'owner' ? !x.parentMessageId :
  !!x.parentMessageId && x.parentMessageId !== x.messageId
const consistentRoot = (author: Sender, id: string, root: string) => (author.kind === 'owner') === (id === root)
const message = define('Message', O({ groupId, messageId, requestId, sender, scope, body:string, chainId },
  { parentMessageId }), x => attributed(x) && (x.scope.visibility === 'public' ||
    x.sender.kind !== x.scope.recipient.kind))
const key = define('RequestKey', O({ sender, requestId }))
const receipt = define('RequestReceipt', O({ key, contentDigest:id, committed:U(
  O({ kind:L('message'), messageId }), O({ kind:L('dispatch'), batchId }),
  O({ kind:L('retry'), deliveryId })
) }), x => x.committed.kind === 'message' ||
  (x.committed.kind === 'retry') === (x.key.sender.kind === 'owner'))
// Missing field = unused. Null = checked and absent. Even an empty file has a revision.
const memory = define('MemoryVersions', O({}, { groupRevision:U(id,L(null)), memberRevision:U(id,L(null)) }))
const source = define('DeliverySource', U(O({ messageId }),O({ batchId, taskId })))
const inbox = define('InboxItem', O({ groupId, deliveryId, recipient, source, chainId,
  status:L('queued','claimed','succeeded','failed','unknown','cancelled'), memory },
  { retryOf:deliveryId }), x => x.retryOf !== x.deliveryId)
const claimKey = define('ClaimKey', O({ deliveryId, recipient }))
const claim = define('Claim', O({ key:claimKey, claimId }))
const terminal = define('TerminalResult', O({ claimId, status:L('succeeded','failed','unknown') },
  { detail:string }))
const wake = define('Wake', O({ deliveryId, hint:L('claim') }))
const outbox = define('OutboxItem', O({ outboxId:id, wake, attempts:nat,
  status:L('pending','notified','cancelled') }))
const counter = define('Counter', O({ used:nat, limit:nat }), x => x.used <= x.limit)
const budget = define('AutomationBudget', O({ chainId, humanRootMessageId:messageId,
  hops:counter, deliveries:counter, rate:counter, windowStartMs:nat, windowDurationMs:nat,
  quota:counter }), x => x.windowDurationMs > 0)
// One atomic charge inside an existing rate window. No reset or policy change.
const counters = ['hops','deliveries','rate','quota'] as const
const charge = define('BudgetCharge', O({ before:budget, after:budget }), ({ before:a, after:b }) =>
  a.chainId === b.chainId && a.humanRootMessageId === b.humanRootMessageId &&
  a.windowStartMs === b.windowStartMs && a.windowDurationMs === b.windowDurationMs &&
  counters.every(k =>
    a[k].limit === b[k].limit && a[k].used <= b[k].used))
const task = define('Task', O({ taskId, recipient, instruction:string, deliveryId }))
const batch = define('TaskBatch', O({ groupId, batchId, requestId, admin:recipient, chainId,
  instruction:string, tasks:list(task,1,t => t.taskId) }),
  x => {
    const bindings = new Map()
    for (const { sessionId, bindingId } of [x.admin,...x.tasks.map(t => t.recipient)]) {
      if (bindings.has(sessionId) && bindings.get(sessionId) !== bindingId) return false
      bindings.set(sessionId,bindingId)
    }
    return new Set(bindings.values()).size === bindings.size &&
      new Set(x.tasks.map(t => t.deliveryId)).size === x.tasks.length
  })
type Recipient = Value<typeof recipient>
type Row = Value<typeof inbox>
type Batch = Value<typeof batch>
type Message = Value<typeof message>
const sameTarget = (a: Recipient,b: Recipient) => a.sessionId === b.sessionId && a.bindingId === b.bindingId
// Join in both directions. A changed source cannot hide a reserved delivery ID.
function matchesBatch(batch: Batch, rows: Row[]) {
  const tasks = new Map(batch.tasks.map(t => [t.taskId,t]))
  const originals = new Set(batch.tasks.map(t => t.deliveryId))
  return rows.every(i => {
    if (i.source.batchId !== batch.batchId) return !originals.has(i.deliveryId)
    const t = i.source.taskId && tasks.get(i.source.taskId)
    return !!t && i.groupId === batch.groupId && i.chainId === batch.chainId &&
      sameTarget(i.recipient,t.recipient) && (i.retryOf ?
        !originals.has(i.deliveryId) && (!originals.has(i.retryOf) || i.retryOf === t.deliveryId) :
        i.deliveryId === t.deliveryId)
  })
}
const items = list(inbox,0,i => i.deliveryId)
const notifications = list(outbox,0,o => o.outboxId)
const atomic = { receipt, budget, inbox:items, outbox:notifications }
const commit = define('Commit', U(O({ ...atomic, batch }), O({ ...atomic, message })), x => {
  const work = x.batch ?? x.message
  const { key, committed } = x.receipt
  const rows = new Map(x.inbox.map(i => [i.deliveryId,i]))
  const wakes = new Set(x.outbox.map(o => o.wake.deliveryId))
  if (key.requestId !== work.requestId || work.chainId !== x.budget.chainId ||
      wakes.size !== rows.size || wakes.size !== x.outbox.length ||
      x.outbox.some(o => o.status !== 'pending' || o.attempts !== 0) ||
      x.inbox.some(i => i.groupId !== work.groupId || i.chainId !== work.chainId ||
        i.status !== 'queued' || i.retryOf || !wakes.has(i.deliveryId))) return false
  if ('batchId' in work) return committed.batchId === work.batchId &&
    key.sender.sessionId === work.admin.sessionId && rows.size === work.tasks.length &&
    x.inbox.every(i => i.source.batchId === work.batchId) && matchesBatch(work,x.inbox)
  if (work.sender.kind === 'owner' && work.messageId !== x.budget.humanRootMessageId) return false
  if (committed.messageId !== work.messageId || sortedJSON(key.sender) !== sortedJSON(work.sender) ||
      x.inbox.some(i => i.source.messageId !== work.messageId)) return false
  const targets = new Set(x.inbox.map(i => i.recipient.sessionId))
  if (targets.size !== rows.size) return false
  const { mentions, recipient } = work.scope
  if (recipient) return recipient.kind === 'owner' ? !rows.size :
    rows.size === 1 && targets.has(recipient.sessionId)
  return mentions.length ? targets.size === mentions.length && mentions.every(s => targets.has(s))
    : rows.size === 1
})

// Validate uniqueness in a transaction snapshot, including the existing rows.
const unique = define('UniqueRows', O({
  receipts:list(receipt,0,r => sortedJSON(r.key)),
  inbox:items, claims:list(claim,0,c => c.claimId), results:list(terminal,0,r => r.claimId)
}), x => {
  const rows = new Map(x.inbox.map(i => [i.deliveryId,i]))
  const grants = new Map(x.claims.map(c => [c.key.deliveryId,c]))
  const results = new Map(x.results.map(r => [r.claimId,r]))
  const originals = x.inbox.filter(i => !i.retryOf)
  const retries = x.inbox.filter(i => i.retryOf)
  const owners = x.receipts.filter(r => r.committed.kind === 'retry')
  const attempts = new Set(owners.map(r => r.committed.deliveryId))
  if (new Set(x.receipts.map(r => sortedJSON(r.committed))).size !== x.receipts.length ||
      attempts.size !== owners.length || attempts.size !== retries.length ||
      retries.some(i => !attempts.has(i.deliveryId)) ||
      new Set(retries.map(i => i.retryOf)).size !== retries.length) return false
  return new Set(originals.map(i => sortedJSON([i.source,i.recipient.sessionId]))).size === originals.length &&
    grants.size === x.claims.length && x.claims.every(c => {
      const i = rows.get(c.key.deliveryId)
      return i && sameTarget(i.recipient,c.key.recipient)
    }) && x.results.every(r => x.claims.some(c => c.claimId === r.claimId)) &&
    x.inbox.every(i => {
      if (i.retryOf) {
        const prior = rows.get(i.retryOf)
        if (!prior || !['failed','unknown'].includes(prior.status) || prior.groupId !== i.groupId ||
            !sameTarget(prior.recipient,i.recipient) || prior.chainId !== i.chainId ||
            sortedJSON(prior.source) !== sortedJSON(i.source)) return false
        const seen = new Set([i.deliveryId])
        let cursor: Row | undefined = prior
        while (cursor?.retryOf) {
          if (seen.has(cursor.deliveryId)) return false
          seen.add(cursor.deliveryId)
          cursor = rows.get(cursor.retryOf)
        }
      }
      const c = grants.get(i.deliveryId)
      return c ? i.status === (results.get(c.claimId)?.status ?? 'claimed') :
        ['queued','cancelled'].includes(i.status)
    })
})

const check = define('SelfCheckInput', O({}, { groupId }))
const checkResult = define('SelfCheckOutput', outcome(associations))
const send = define('SendInput', O({ groupId, requestId, scope, body:string }),
  x => x.scope.visibility === 'public' || x.scope.recipient.kind === 'session')
const reply = define('ReplyInput', O({ groupId, requestId, parentMessageId, body:string },
  { mentions:ids }))
const sent = define('SendOutput', outcome(O({ messageId })))
const take = define('ClaimInput', O({ deliveryId }))
const grant = define('ClaimOutput', outcome(O({ claimId, access:L('first','recovered'),
  work:U(O({ message }),O({ taskId, instruction:string })) })))
const result = define('ResultInput', terminal)
const recorded = define('ResultOutput', outcome(O({ claimId, status:L('succeeded','failed','unknown') })))
const dispatch = define('DispatchInput', O({ groupId, requestId, instruction:string }))
const dispatched = define('DispatchOutput', outcome(O({ batchId, taskIds:list(taskId,1,x => x) })))
const retry = define('RetryInput', O({ groupId, requestId, deliveryId, sideEffectsAcknowledged:yes }))
define('CancelInput', O({ groupId, batchId, taskId }))
define('BatchProgress', O({ batchId, tasks:list(O({ taskId, deliveryId,
  status:L('queued','claimed','succeeded','failed','unknown','cancelled') }),1,t => t.taskId) }),
  x => new Set(x.tasks.map(t => t.deliveryId)).size === x.tasks.length)
define('MemoryWrite', O({ groupId, expectedRevision:U(id,L(null)), body:string,
  target:U(O({ kind:L('group') }),O({ kind:L('member'),sessionId })) }))
export const tools = Object.freeze({
  group_self_check:['SelfCheckInput','SelfCheckOutput'],
  group_reply:['ReplyInput','SendOutput'],
  group_claim:['ClaimInput','ClaimOutput'],
  group_result:['ResultInput','ResultOutput'],
  group_dispatch:['DispatchInput','DispatchOutput']
} as const)
Object.values(tools).forEach(Object.freeze)
define('ToolInvocation', U(...Object.entries(tools).map(([name,[input]]) =>
  O({ name:L(name), caller:sessionCaller, args:{ ...definitions[input], ts:input } }))))
const ownerSend = define('OwnerSend', O({ caller:O({ kind:owner }), args:send }))

const content = define('RequestContent', U(
  O({ operation:L('send'), args:send }), O({ operation:L('reply'), args:reply }),
  O({ operation:L('dispatch'), args:dispatch }), O({ operation:L('retry'), args:retry })
))
const equal = (a: unknown,b: unknown) => sortedJSON(a) === sortedJSON(b)
define('RequestReplay', O({ existing:receipt, stored:content, incoming:content, key, contentDigest:id,
  outcome:L('reuse','IDEMPOTENCY_CONFLICT') }), x => {
  const { stored, incoming, existing, key } = x
  const kind = ['send','reply'].includes(stored.operation) ? 'message' : stored.operation
  return equal(key,existing.key) && key.requestId === stored.args.requestId &&
    key.requestId === incoming.args.requestId && existing.committed.kind === kind &&
    (key.sender.kind === 'owner') === ['send','retry'].includes(stored.operation) &&
    (x.outcome === 'reuse') === (equal(stored,incoming) && x.contentDigest === existing.contentDigest)
})

// Charge in the Host's current fixed window. A policy is required even for zero fan-out.
const positive = define('PositiveCount', nat, n => n > 0)
const policy = define('BudgetPolicy', O({ hops:nat, deliveries:nat, rate:nat, quota:nat,
  windowDurationMs:positive, quotaUnit:id, costs:O({ reply:positive, dispatch:positive,
    retry:positive, wake:positive, claim:positive }) }))
const automation = define('AutomationCheck', O({ operation:L('reply','dispatch','retry','wake','claim'),
  policy, charge, deliveryCount:nat, nowMs:nat }), x => {
  const { before:a, after:b } = x.charge
  const { operation:op, policy:p, deliveryCount:n } = x
  if (op === 'retry' && n !== 1 || op === 'dispatch' && !n ||
      ['wake','claim'].includes(op) && n !== 0) return false
  const cost = { hops:Number(op === 'reply' || op === 'dispatch'), deliveries:n,
    rate:1, quota:p.costs[op] }
  return a.windowDurationMs === p.windowDurationMs && x.nowMs >= a.windowStartMs &&
    x.nowMs - a.windowStartMs < p.windowDurationMs &&
    counters.every(k => a[k].limit === p[k] && b[k].used - a[k].used === cost[k])
})
const retained = L('active','paused','pending_rebind')
define('WorkPrecondition', U(
  O({ groupId, operation:L('send_public','send_private'), state:L('active') }),
  O({ groupId, operation:L('reply','dispatch','wake','claim','retry'), state:L('active'), automation }),
  O({ groupId, operation:L('recover_claim','submit_result'), state:retained, existingClaimId:claimId })
), x => !x.automation || x.operation === x.automation.operation)

const routes = O({ admin:recipient, members:list(recipient,0,m => m.sessionId) })
function routed(c: Value<typeof commit>, current: Value<typeof routes>) {
  const { admin, members } = current
  const live = new Map([admin,...members].map(m => [m.sessionId,m]))
  if (live.size !== members.length + 1 ||
      new Set([...live.values()].map(m => m.bindingId)).size !== live.size ||
      c.inbox.some(i => !equal(i.recipient,live.get(i.recipient.sessionId)))) return false
  if (c.batch) return sameTarget(c.batch.admin,admin)
  return c.message.scope.mentions?.length !== 0 || sameTarget(c.inbox[0].recipient,admin)
}
define('OwnerCommit', O({ state:L('active'), request:ownerSend, commit, current:routes }), x => {
  const m = x.commit.message
  return !!m && m.sender.kind === 'owner' && routed(x.commit,x.current) &&
    equal(x.request.args,{ groupId:m.groupId, requestId:m.requestId, body:m.body, scope:m.scope })
})
const replyContext = U(O({ parent:message, args:reply, original:inbox }),
  O({ parent:message, args:reply }))
const automaticCommit = define('AutomaticCommit', U(
  O({ state:L('active'), commit, automation, current:routes, caller:recipient, reply:replyContext }),
  O({ state:L('active'), commit, automation, current:routes, caller:recipient })
), x => {
  const { commit:c, automation:a, current, caller, reply:r } = x
  if (!routed(c,current) || !equal(a.charge.after,c.budget) || a.deliveryCount !== c.inbox.length)
    return false
  if (c.batch) return !r && a.operation === 'dispatch' && sameTarget(caller,c.batch.admin)
  const m = c.message
  if (!r || a.operation !== 'reply' || m.sender.sessionId !== caller.sessionId ||
      ![current.admin,...current.members].some(t => sameTarget(t,caller))) return false
  const { parent:p, args, original:i } = r
  const root = c.budget.humanRootMessageId
  if (!consistentRoot(p.sender,p.messageId,root) || !consistentRoot(m.sender,m.messageId,root) ||
      p.parentMessageId === m.messageId || p.messageId !== m.parentMessageId ||
      p.groupId !== m.groupId || p.chainId !== m.chainId ||
      p.scope.visibility !== m.scope.visibility || args.parentMessageId !== p.messageId ||
      args.groupId !== m.groupId || args.requestId !== m.requestId || args.body !== m.body) return false
  if (p.scope.visibility === 'public') return !i && equal(args.mentions ?? [],m.scope.mentions)
  return !args.mentions && p.sender.kind === 'owner' && p.scope.recipient.sessionId === caller.sessionId &&
    equal(m.scope.recipient,p.sender) && !!i && !i.retryOf && i.status !== 'cancelled' &&
    i.groupId === p.groupId && i.chainId === p.chainId && i.source.messageId === p.messageId &&
    sameTarget(i.recipient,caller)
})

// All tasks of one batch share a dispatch receipt and chain.
type Origin = Row['source'] | Value<typeof receipt>['committed']
const sameOrigin = (a: Row['source'], b: Origin) => a.messageId ? a.messageId === b.messageId : a.batchId === b.batchId
function sourceReceipt({ before, attempt:{ source } }: { before: Value<typeof unique>; attempt: Row }) {
  return before.receipts.find(({ committed:c }) => sameOrigin(source,c))
}
const retryCommit = define('RetryCommit', O({ state:L('active'), actor:owner, warningShown:yes, args:retry,
  current:recipient, before:unique, attempt:inbox, receipt, notification:outbox, automation }), x => {
  const { before:b, attempt:i, notification:o, args, receipt:r, automation:a } = x
  const origin = sourceReceipt(x)
  const root = a.charge.before.humanRootMessageId
  if (!origin || (i.source.messageId && !consistentRoot(origin.key.sender,i.source.messageId,root)))
    return false
  const authors = new Map(b.receipts.filter(r => r.committed.messageId)
    .map(r => [r.committed.messageId,r.key.sender]))
  if (authors.has(root) && authors.get(root)?.kind !== 'owner') return false
  for (const row of b.inbox) {
    const id = row.source.messageId
    const sameChain = row.groupId === i.groupId && row.chainId === i.chainId
    if (!sameChain && (id === root || sameOrigin(i.source,row.source))) return false
    const author = authors.get(id)
    if (sameChain && id && author && !consistentRoot(author,id,root)) return false
  }
  return args.deliveryId === i.retryOf && args.groupId === i.groupId && i.status === 'queued' &&
    sameTarget(i.recipient,x.current) && r.key.requestId === args.requestId &&
    r.committed.deliveryId === i.deliveryId && o.wake.deliveryId === i.deliveryId &&
    o.status === 'pending' && o.attempts === 0 && a.operation === 'retry' &&
    a.charge.after.chainId === i.chainId &&
    unique.test({ ...b, inbox:[...b.inbox,i], receipts:[...b.receipts,r] })
})

const access = { state:retained, caller:recipient, current:recipient, item:inbox, grant:claim }
const claimAccess = define('ClaimAccess', U(
  O({ ...access, state:L('active'), operation:L('claim'), automation }),
  O({ ...access, operation:L('recover_claim','submit_result'), existingClaimId:claimId, followOn:no })
), x => {
  const { item:i, grant:g } = x
  if (!sameTarget(x.current,x.caller) || !sameTarget(x.caller,i.recipient) ||
      !sameTarget(i.recipient,g.key.recipient) || g.key.deliveryId !== i.deliveryId) return false
  return x.operation === 'claim' ? i.status === 'queued' && x.automation.operation === 'claim' &&
    x.automation.charge.after.chainId === i.chainId :
    x.existingClaimId === g.claimId && i.status === 'claimed'
})

// Empty public mentions rely on the Host's verified historical admin route.
function addressedTo({ sender, scope }: Message, target: Recipient) {
  return scope.visibility === 'public' ?
    !scope.mentions.length || scope.mentions.includes(target.sessionId) :
    sender.kind === 'owner' && scope.recipient.sessionId === target.sessionId
}

// Join the persisted source before exposing a claim response, including on recovery.
const claimRead = define('ClaimRead', O({ access:claimAccess, output:grant }), ({ access:a, output:o }) => {
  if (a.operation === 'submit_result' || !o.ok || o.value.claimId !== a.grant.claimId ||
      o.value.access !== (a.operation === 'claim' ? 'first' : 'recovered')) return false
  const { item:i } = a
  const { message:m, taskId } = o.value.work
  if (!m) return taskId === i.source.taskId
  if (a.automation && !consistentRoot(m.sender,m.messageId,a.automation.charge.before.humanRootMessageId))
    return false
  if (m.messageId !== i.source.messageId || m.groupId !== i.groupId || m.chainId !== i.chainId)
    return false
  return addressedTo(m,a.caller)
})

// Mandatory transaction join. The Host loads the pinned root and ordered immutable
// ancestry independently of the proposed charge, including on uncharged recovery.
const ancestry = { humanRootMessageId:messageId, path:list(message,1,m => m.messageId) }
define('HostChain', U(
  O({ ...ancestry, automatic:automaticCommit }, { before:unique }),
  O({ ...ancestry, retry:retryCommit }, { batch }),
  O({ ...ancestry, read:claimRead, original:inbox }, { batch, before:unique }),
  O({ ...ancestry, result:claimAccess, original:inbox, before:unique }, { batch }),
  O({ ...ancestry, wake, item:inbox, original:inbox, automation, state:L('active') }, { batch, before:unique })
), x => {
  const { path, humanRootMessageId:root, automatic, retry, read } = x
  const batch = automatic?.commit.batch ?? x.batch
  const first = path[0], last = path[path.length - 1]
  const inChain = (row: Row | Message | Batch) => row.chainId === first.chainId && row.groupId === first.groupId
  if (first.messageId !== root || first.sender.kind !== 'owner' ||
      path.some((m,j) => !inChain(m) || (j > 0 && (m.scope.visibility !== 'public' ||
        first.scope.visibility !== 'public' || m.parentMessageId !== path[j-1].messageId)))) return false
  const check = (automatic ?? retry ?? read?.access ?? x).automation
  if (check && (check.charge.before.chainId !== first.chainId ||
      check.charge.before.humanRootMessageId !== root)) return false
  // A stored batch retains its dispatcher's authority boundary on every reuse.
  if (batch && (!inChain(batch) || !addressedTo(last,batch.admin))) return false
  const before = retry?.before ?? x.before
  if (before && !matchesHistory(before,path,batch)) return false
  // Retry derives its original directly from the snapshot. Other witnesses must
  // match the stored row, including the status tied to grants by UniqueRows.
  const witness = automatic?.reply?.original ?? x.original
  if (before && witness && !before.inbox.some(i => equal(i,witness))) return false
  if (automatic) {
    const { commit, reply } = automatic
    if (before && !unique.test({ ...before,inbox:[...before.inbox,...commit.inbox],
      receipts:[...before.receipts,commit.receipt] })) return false
    if (commit.batch) return true
    return !!reply && equal(last,reply.parent) && !path.some(m => m.messageId === commit.message.messageId)
  }
  const access = read?.access ?? x.result
  const item = retry?.attempt ?? access?.item ?? x.item
  if (!item || (x.before && !x.before.inbox.some(i => equal(i,item)))) return false
  if (x.result && x.result.operation !== 'submit_result') return false
  if (before && access) {
    if (access.operation === 'claim') {
      if (before.claims.some(c => c.claimId === access.grant.claimId)) return false
    } else if (!before.claims.some(c => equal(c,access.grant))) return false
  }
  if (x.wake && (check?.operation !== 'wake' || item.status !== 'queued' ||
      x.wake.deliveryId !== item.deliveryId)) return false
  const original = retry ? retry.before.inbox.find(i => !i.retryOf &&
    equal(i.source,item.source) && sameTarget(i.recipient,item.recipient)) : x.original
  if (!original || original.retryOf || !inChain(original) || !inChain(item) ||
      !equal(original.source,item.source) || !sameTarget(original.recipient,item.recipient) ||
      (item.retryOf ? item.deliveryId === original.deliveryId || item.retryOf === item.deliveryId ||
        !['failed','unknown'].includes(original.status) : !equal(item,original))) return false
  const work = read?.output.value?.work
  if (batch) return batch.batchId === item.source.batchId && matchesBatch(batch,[original,item]) &&
    (!work || batch.tasks.some(t => t.taskId === item.source.taskId && t.instruction === work.instruction))
  if (last.messageId !== item.source.messageId || (work && !equal(last,work.message))) return false
  return addressedTo(last,item.recipient)
})

function matchesHistory(before: Value<typeof unique>,path: Message[],batch?: Batch) {
  if (batch && !matchesBatch(batch,before.inbox)) return false
  const ancestors = new Map(path.map(m => [m.messageId,m]))
  const unmentioned = new Set()
  for (const row of before.inbox) {
    const m = row.source.messageId && ancestors.get(row.source.messageId)
    if (!m) continue
    if (row.groupId !== m.groupId || row.chainId !== m.chainId || !addressedTo(m,row.recipient))
      return false
    // UniqueRows already ties each successor to an exact original endpoint.
    if (!row.retryOf && m.scope.mentions?.length === 0) {
      if (unmentioned.has(m.messageId)) return false
      unmentioned.add(m.messageId)
    }
    if (batch && m === path.at(-1) && (!m.scope.mentions?.length ||
        row.recipient.sessionId === batch.admin.sessionId) &&
        !sameTarget(row.recipient,batch.admin)) return false
  }
  return before.receipts.every(({ committed, key }) => {
    if (batch && committed.batchId === batch.batchId)
      return key.sender.sessionId === batch.admin.sessionId && key.requestId === batch.requestId
    const m = committed.messageId && ancestors.get(committed.messageId)
    return !m || (equal(m.sender,key.sender) && m.requestId === key.requestId)
  })
}

const icon = define('DirectoryIcon', O({ sessionId, icon:L('lit','unlit','unknown'),
  groups:list(association,1,a => a.groupId) }), x => {
  const has = (schema: Schema) => x.groups.some(a => schema.test(a.identity))
  return x.icon === (has(effective) ? 'lit' : has(unknown) ? 'unknown' : 'unlit')
})
define('SwitchConfirmation', O({ targetName:string, target:icon, selectedGroupId:groupId,
  viewOnly:yes, grantsMembership:no, requiresConfirmation:yes }),
  x => x.target.groups.some(a => a.groupId === x.selectedGroupId))
define('SwitchDecision', O({ sessionId, groupId, decision:L('confirm','cancel') }))
const candidate = define('MemberCandidate', O({ sessionId, location, createdAtMs:nat, identity }))
const selection = define('DefaultView', U(
  O({ view:L('ordinary_member'), sessionId }),
  O({ view:L('room'), empty:L('no_eligible_member') })
))
define('DefaultSelection', O({ groupId, canonical, candidates:list(candidate,0,c => c.sessionId),
  selection }), x => {
  const states = x.candidates.map(c => c.identity.state).filter(durable.test)
  if (new Set(states).size > 1) return false
  const eligible = x.candidates.filter(c => c.identity.role === 'member' &&
    sameLocation(c.location,x.canonical))
  if (!eligible.length) return x.selection.view === 'room'
  const chosen = eligible.find(c => c.sessionId === x.selection.sessionId)
  return !!chosen && eligible.every(c => c.createdAtMs <= chosen.createdAtMs)
})
define('PublicRoomEntry', O({ groupId, messageId, sender, mentions:ids, body:string,
  visibility:L('public') },{ parentMessageId }), attributed)
const panel = define('PanelGroup', U(
  O({ groupId, state:L('active','paused','pending_rebind'), roomAvailable:yes,
    defaultView:selection, managementAvailable:yes }),
  O({ groupId, state:uncertain, reason }),
  O({ groupId, state:L('deleted'), cleanup:L('pending','complete') })
))
define('GroupPanel', U(O({ empty:L('no_groups') }),O({ groups:list(panel,1,g => g.groupId) })))
define('MemberPane', U(
  O({ sessionId, visible:yes, groups:list(O({ groupId, identity:effective }),1,g => g.groupId) }),
  O({ sessionId, visible:no, closePage:yes, reason:L('unverified','inactive','deleted','no_binding') })
))

export const names = Object.freeze(Object.keys(definitions))
export function is<N extends ContractName>(name: N,value: unknown): value is Contracts[N] {
  return Object.hasOwn(definitions,name) && definitions[name].test(value)
}
