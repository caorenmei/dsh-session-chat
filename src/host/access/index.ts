import { isDeepStrictEqual as equal } from 'node:util'
import { is, sameLocation } from '../../../packages/contracts/index.js'
import { associations, runtime } from './associations.js'
import type { AuthorizationRequest, Operation, RuntimeCaller } from '../../../packages/contracts/index.js'

type Write = (tx: unknown, request: AuthorizationRequest) => void

const retained = ['active', 'paused', 'pending_rebind']
const active = ['active']
const owner = ['owner']
const sessions = ['admin', 'member']
const readers = [...owner, ...sessions]

// Roles, lifecycle states, accepted lookup fields (optional where contracts permit).
const rules: Record<Operation, [string[], string[], ...Array<keyof AuthorizationRequest>]> = {
  self_check: [sessions, retained],
  create: [owner, ['new']],
  pause: [owner, active],
  resume: [owner, ['paused']],
  delete_group: [owner, retained],
  rebind: [owner, ['pending_rebind']],
  delete_admin_session: [owner, ['active', 'paused'], 'targetSessionId'],
  add_member: [owner, active, 'targetSessionId'],
  remove_member: [owner, active, 'targetSessionId'],
  leave: [['member'], active, 'targetSessionId'],
  read_public: [readers, retained, 'messageId'],
  read_private: [readers, retained, 'messageId'],
  send_public: [owner, active],
  send_private: [owner, active, 'targetSessionId'],
  reply: [sessions, active, 'messageId'],
  claim: [sessions, retained, 'deliveryId', 'claimId'],
  submit_result: [sessions, retained, 'claimId', 'deliveryId'],
  wake: [owner, active, 'deliveryId'],
  dispatch: [['admin'], active, 'messageId'],
  cancel_task: [owner, retained, 'batchId', 'taskId'],
  retry: [owner, active, 'deliveryId'],
  read_group_memory: [readers, retained],
  write_group_memory: [['admin'], active],
  read_member_memory: [readers, retained, 'targetSessionId'],
  write_member_memory: [sessions, active, 'targetSessionId'],
  correct_memory: [owner, active, 'targetSessionId'],
  retry_cleanup: [owner, ['deleted']],
}
export const operations = Object.freeze(Object.keys(rules))
const deny = (code = 'FORBIDDEN') => ({ allowed: false, code })
const allow = () => ({ allowed: true })

function messageAccess(r, f) {
  const m = f.message
  if (!is('Message', m) || m.groupId !== r.groupId || m.messageId !== r.messageId) return false
  const { sessionId, kind } = r.caller
  const { scope, sender } = m
  if (r.operation === 'read_public') return scope.visibility === 'public'
  if (r.operation === 'read_private') return scope.visibility === 'private' &&
    (kind === 'owner' || (sender.kind === 'session' && sender.sessionId === sessionId) ||
      (scope.recipient.kind === 'session' && scope.recipient.sessionId === sessionId))
  if (scope.visibility === 'private') return sender.kind === 'owner' &&
    scope.recipient.kind === 'session' && scope.recipient.sessionId === sessionId &&
    f.originalBindingId === f.current.bindingId
  return r.operation === 'reply' || !scope.mentions.length || scope.mentions.includes(sessionId)
}

function deliveryAccess(r, f) {
  const { item, grant, current } = f
  if (!is('InboxItem', item) || item.groupId !== r.groupId ||
    (r.deliveryId && r.deliveryId !== item.deliveryId) || !is('Recipient', current) ||
    item.recipient.sessionId !== current.sessionId || item.recipient.bindingId !== current.bindingId)
    return false
  if (r.operation === 'retry') return ['failed', 'unknown'].includes(item.status)
  if (r.operation === 'wake') return item.status === 'queued'
  if (r.operation === 'claim' && !r.claimId)
    return f.state === 'active' && item.status === 'queued' && grant == null
  return item.status === 'claimed' && is('Claim', grant) && grant.claimId === r.claimId &&
    grant.key.deliveryId === item.deliveryId && grant.key.recipient.sessionId === current.sessionId &&
    grant.key.recipient.bindingId === current.bindingId
}

function scopeMatches(r, f) {
  const { operation, targetSessionId: target, caller } = r
  if (['send_private', 'wake', 'retry'].includes(operation)) {
    if (!is('Recipient', f.current) || !is('EffectiveMember', f.targetIdentity) ||
      f.targetIdentity.state !== f.state ||
      (f.targetIdentity.role === 'admin') !== (f.current.sessionId === f.adminSessionId)) return false
  }
  switch (operation) {
    case 'delete_admin_session': return target === f.adminSessionId
    case 'remove_member': return target !== f.adminSessionId && f.memberSessionId === target
    case 'add_member': return target !== f.adminSessionId && f.eligibleSessionId === target
    case 'leave': return !target || target === caller.sessionId
    case 'read_member_memory':
    case 'write_member_memory':
      return caller.kind === 'owner' ? f.memberSessionId === target : target === caller.sessionId
    case 'correct_memory': return !target || target === f.memberSessionId
    case 'read_public': return !r.messageId || messageAccess(r, f)
    case 'dispatch':
    case 'reply':
    case 'read_private': return messageAccess(r, f)
    case 'send_private': return f.current.sessionId === target
    case 'claim':
    case 'submit_result':
    case 'wake':
    case 'retry': return deliveryAccess(r, f)
    case 'cancel_task': return f.taskId === r.taskId && f.batchId === r.batchId && f.status === 'queued'
    case 'retry_cleanup': return f.cleanup === 'pending'
    case 'create':
    case 'pause':
    case 'resume':
    case 'delete_group':
    case 'rebind':
    case 'send_public':
    case 'read_group_memory':
    case 'write_group_memory': return true
    default: return false
  }
}

function decide(request, identity, facts) {
  const { caller, operation, groupId } = request
  const [, states] = rules[operation]
  if (!facts || facts.groupId !== groupId || (operation === 'create' ? facts.state !== 'new' :
    !is('LifecycleState', facts.state) || !is('SessionId', facts.adminSessionId)))
    return deny('UNVERIFIED')
  if (identity && (facts.state !== identity.state ||
    !is('Recipient', facts.current) || facts.current.sessionId !== caller.sessionId ||
    !is('Locator', facts.location) || !sameLocation(caller.location, facts.location) ||
    (identity.role === 'admin') !== (caller.sessionId === facts.adminSessionId))) return deny('UNVERIFIED')
  if (!states.includes(facts.state) ||
    (operation === 'claim' && !request.claimId && facts.state !== 'active'))
    return deny(({ paused: 'PAUSED', pending_rebind: 'PENDING_REBIND', deleted: 'DELETED' })[facts.state]
      ?? 'INVALID_TRANSITION')
  return scopeMatches(request, facts) ? allow() : deny()
}

export function createAccess(ports) {
  async function evaluate(context, exec, lookup, write?: Write, expected?: RuntimeCaller) {
    const actor = await runtime(context, exec)
    if ('code' in actor) return deny(actor.code)
    if (write && !equal(expected, actor)) return deny('CALLER_UNAVAILABLE')
    const request = { ...lookup, caller: actor }
    if (!is('AuthorizationRequest', request)) return deny('INVALID_INPUT')
    const { operation, groupId } = request
    const [roles, , ...fields] = rules[operation]
    if (Object.keys(lookup).some(k => !['operation', 'groupId', ...fields].includes(k)))
      return deny('INVALID_INPUT')
    let identity
    if (actor.kind === 'session') {
      const result = await associations(context, exec, actor, groupId)
      if (!result.ok) return deny(result.code)
      if (operation === 'self_check') return allow()
      identity = result.value[0]?.identity
      if (!is('EffectiveMember', identity)) {
        if (identity?.role === 'unknown') return deny('UNVERIFIED')
        return deny()
      }
    } else if (operation === 'self_check') return deny()
    if (!roles.includes(actor.kind === 'owner' ? 'owner' : identity!.role)) return deny()

    // No async I/O inside the short store callback. The enclosing fence must
    // keep the just-verified external generation stable until commit.
    const check = (tx?: unknown) => {
      const result = decide(request, identity, context.facts(structuredClone(request), tx))
      if (result.allowed && write) {
        const returned = write(tx, structuredClone(request))
        if (returned !== undefined) throw Error('Expected synchronous void write')
      }
      return result
    }
    return write ? context.run(check) : check()
  }

  async function invoke(exec, input, write?: Write) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.hasOwn(input, 'caller'))
      return deny('INVALID_INPUT')
    if (!is('Operation', input.operation)) return deny('INVALID_INPUT')
    const lookup = structuredClone(input)
    if (write && (lookup.operation === 'self_check' || lookup.operation.startsWith('read_')))
      return deny('INVALID_INPUT')
    try {
      if (!write) return await evaluate(ports, exec, lookup)
      const expected = await runtime(ports, exec)
      if ('code' in expected) return deny(expected.code)
      if (typeof ports.transaction !== 'function') return deny('UNAVAILABLE')
      return await ports.transaction(context => evaluate(context, exec, lookup, write, expected))
    } catch (error) {
      if (write) throw error // preserve rollback and ambiguous commit failures
      return deny('UNVERIFIED')
    }
  }
  return Object.freeze({
    authorize: (exec, lookup) => invoke(exec, lookup),
    write(exec, lookup, apply) {
      if (typeof apply !== 'function') throw TypeError('Expected write callback')
      return invoke(exec, lookup, apply)
    },
  })
}
