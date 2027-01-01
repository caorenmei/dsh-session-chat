import { createHash } from 'node:crypto'
import { isDeepStrictEqual as equal } from 'node:util'
import { is } from '../../../packages/contracts/index.js'
import type { AutomationCheck, BudgetPolicy, Message } from '../../../packages/contracts/index.js'

export class Denied extends Error {}
export function requireFact(ok: unknown, code = 'FORBIDDEN'): asserts ok {
  if (!ok) throw new Denied(code)
}
export function checked(type, value, code = 'UNVERIFIED') {
  requireFact(is(type, value), code)
  return value
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort()
    .map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}'
  return JSON.stringify(value)
}
export const digest = value => createHash('sha256').update(canonical(value)).digest('hex')
export const bucket = name => 'messaging.' + name
export const rows = (tx, name) => tx.scan(bucket(name)).map(r => r.value)

export function replay(tx, key, incoming) {
  const pair = tx.receipt(key)
  if (!pair) return
  const { receipt: existing, content: stored } = pair
  const contentDigest = digest(incoming)
  requireFact(existing.contentDigest === digest(stored), 'UNVERIFIED')
  const reuse = contentDigest === existing.contentDigest && equal(stored, incoming)
  checked('RequestReplay', { key, existing, stored, incoming, contentDigest,
    outcome: reuse ? 'reuse' : 'IDEMPOTENCY_CONFLICT' })
  requireFact(reuse, 'IDEMPOTENCY_CONFLICT')
  return existing
}

// Complete related snapshot. The secondary index lets us join M2.2's key-only
// receipt API, including a reply with no agent inbox row.
export function snapshot(tx) {
  const receipts = rows(tx, 'keys').map(key => tx.receipt(key)?.receipt)
  return checked('UniqueRows', { receipts, inbox: rows(tx, 'inbox'),
    claims: rows(tx, 'claims'), results: rows(tx, 'results') })
}

export function messageRecord(tx, id, groupId) {
  const record = tx.get(bucket('messages'), id)
  requireFact(record?.message.groupId === groupId && record.message.messageId === id)
  const { message, author, targets, sequence } = record
  checked('Message', message)
  const { sender, requestId, body, scope, parentMessageId } = message
  const key = { sender, requestId }
  const pair = tx.receipt(key)
  requireFact(pair?.receipt.committed.messageId === id && equal(pair.receipt.key, key) &&
    pair.receipt.contentDigest === digest(pair.content) && Number.isSafeInteger(sequence))
  const { operation, args } = checked('RequestContent', pair.content)
  if (sender.kind === 'owner') {
    requireFact(operation === 'send' && equal(args, { groupId, requestId, body, scope }) && author === null)
  } else {
    requireFact(operation === 'reply' && author?.sessionId === sender.sessionId &&
      args.groupId === groupId && args.requestId === requestId && args.body === body &&
      args.parentMessageId === parentMessageId && (scope.visibility === 'public'
        ? equal(args.mentions ?? [], scope.mentions) : !args.mentions))
  }
  requireFact(targets.every(t => is('Recipient', t)) &&
    new Set(targets.map(t => t.sessionId)).size === targets.length)
  if (scope.visibility === 'private') {
    requireFact(sender.kind === 'owner' ? targets.length === 1 &&
      targets[0].sessionId === scope.recipient.sessionId : targets.length === 0)
  } else {
    requireFact(scope.mentions.length ? equal(scope.mentions, targets.map(t => t.sessionId)) :
      targets.length === 1 && equal(record.admin, targets[0]))
  }
  return record
}

export function ancestry(tx, message: Message, before) {
  const { groupId, chainId } = message
  const chain = tx.get(bucket('chains'), chainId)
  const pin = tx.get(bucket('roots'), JSON.stringify([groupId, chainId]))
  requireFact(pin && chain?.budget.chainId === chainId &&
    pin.humanRootMessageId === chain.budget.humanRootMessageId &&
    equal(pin.policy, chain.policy), 'ROOT_REQUIRED')
  checked('AutomationBudget', chain.budget)
  const { humanRootMessageId } = pin
  const path: Message[] = []
  let id: string | undefined = message.messageId
  let replyAuthor
  let later = Infinity
  while (id) {
    const record = messageRecord(tx, id, groupId)
    const m = record.message
    requireFact(m.chainId === chainId && record.sequence < later &&
      (!path.length || (m.scope.visibility === 'public' && path[path.length - 1].scope.visibility === 'public') ||
        (path.length === 1 && m.sender.kind === 'owner' && m.scope.visibility === 'private' &&
          path[0].scope.visibility === 'private' && equal(replyAuthor, record.targets[0]))))
    const originals = before.inbox.filter(i => !i.retryOf && i.source.messageId === id)
    requireFact(originals.length === record.targets.length && originals.every(i =>
      i.groupId === groupId && i.chainId === chainId) &&
      record.targets.every(t => originals.some(i => equal(i.recipient, t))) &&
      before.receipts.some(r => r.committed.messageId === id))
    // A private reply has no inbox of its own. Join its author to the
    // parent target above, which must match the original inbox generation.
    replyAuthor = record.author
    later = record.sequence
    path.push(m)
    id = m.parentMessageId
  }
  requireFact(path[path.length - 1].messageId === humanRootMessageId && equal(path[0], message), 'ROOT_REQUIRED')
  return { humanRootMessageId, path: path.reverse(), before }
}

export function initial(policy, chainId, humanRootMessageId, nowMs) {
  checked('BudgetPolicy', policy, 'BUDGET_EXCEEDED')
  const counter = limit => ({ limit, used: 0 })
  return checked('AutomationBudget', { chainId, humanRootMessageId,
    hops: counter(policy.hops), deliveries: counter(policy.deliveries),
    rate: counter(policy.rate), quota: counter(policy.quota),
    windowStartMs: nowMs, windowDurationMs: policy.windowDurationMs })
}

export function validatedBudget(chain, policy, nowMs, error) {
  checked('BudgetPolicy', policy, error)
  requireFact(equal(policy, chain?.policy) && Number.isSafeInteger(nowMs) &&
    Number.isSafeInteger(chain.lastMs) && nowMs >= chain.lastMs, error)
  const before = checked('AutomationBudget', chain.budget, error)
  requireFact(chain.lastMs >= before.windowStartMs &&
    chain.lastMs - before.windowStartMs < before.windowDurationMs, error)
  requireFact(before.windowDurationMs === policy.windowDurationMs &&
    ['quota', 'deliveries', 'hops', 'rate'].every(k => before[k].limit === policy[k]), error)
  return before
}

export function charge(chain, policy: BudgetPolicy, operation: AutomationCheck['operation'], deliveryCount: number, nowMs: number): AutomationCheck {
  const error = 'BUDGET_EXCEEDED'
  const before = structuredClone(validatedBudget(chain, policy, nowMs, error))
  const elapsed = nowMs - before.windowStartMs
  if (elapsed >= policy.windowDurationMs) {
    before.windowStartMs = nowMs - (elapsed % policy.windowDurationMs)
    before.rate.used = 0
  }
  const after = structuredClone(before)
  after.rate.used++
  after.hops.used += Number(operation === 'reply' || operation === 'dispatch')
  after.deliveries.used += deliveryCount
  after.quota.used += policy.costs[operation]
  return checked('AutomationCheck', { operation, policy, deliveryCount, nowMs,
    charge: { before, after } }, error)
}

export function reserve(tx, chainId, automation, commitMs) {
  const { policy, operation, deliveryCount, nowMs } = automation
  const current = tx.get(bucket('chains'), chainId)
  requireFact(equal(automation, charge(current, policy, operation, deliveryCount, nowMs)), 'CONFLICT')
  const budget = automation.charge.after
  requireFact(commitMs >= nowMs && commitMs - budget.windowStartMs < budget.windowDurationMs,
    'BUDGET_EXCEEDED')
  tx.put(bucket('chains'), chainId, { policy, budget, lastMs: commitMs })
}
