import { isDeepStrictEqual as equal } from 'node:util'
import { bucket, charge, checked, requireFact, validatedBudget } from './ledger.js'
import type { DeliveryId, InboxItem } from '../../../packages/contracts/index.js'

type RetirementEvent = (tx: unknown, context: unknown, deliveryId: DeliveryId, status: 'cancelled') => void
type WakeMode = 'pending' | 'recover' | undefined

function order(tx, item) {
  if (item.source.messageId && !item.retryOf)
    return { afterMessage: tx.get(bucket('messages'), item.source.messageId).sequence, ordinal: 0 }
  const value = tx.get(bucket('order'), item.deliveryId)
  requireFact(Number.isSafeInteger(value?.afterMessage) && Number.isSafeInteger(value.ordinal))
  return value
}

function pendingHint(tx, deliveryId, automation, mode) {
  const hint = checked('OutboxItem', tx.get(bucket('outbox'), deliveryId))
  requireFact(hint.status === 'pending' && hint.wake.deliveryId === deliveryId)
  // Preserve separate first-wake pricing. Never repeat an ambiguous
  // handoff once the preceding charges have ruled out a first grant.
  // Deliberate standalone wake retries keep their original pricing. A pump
  // retry must leave room for the grant even if the earlier ACK was lost.
  const { quota } = mode ? automation.charge.after : automation.charge.before
  requireFact(!hint.attempts || quota.limit - quota.used >= automation.policy.costs.claim, 'BUDGET_EXCEEDED')
  return hint
}

export function retireHint(tx, deliveryId) {
  const hint = checked('OutboxItem', tx.get(bucket('outbox'), deliveryId))
  requireFact(hint.wake.deliveryId === deliveryId)
  if (hint.status === 'pending') tx.put(bucket('outbox'), deliveryId, { ...hint, status: 'cancelled' })
}

// Called only inside the authorized wake / first-grant transaction. A later
// reservation on this same chain must never make its own predecessor skippable.
export function advance(tx, c, item: InboxItem, before, load, event?: RetirementEvent) {
  const current = order(tx, item)
  for (const other of before.inbox) {
    if (other.groupId !== item.groupId || !equal(other.recipient, item.recipient) ||
        other.deliveryId === item.deliveryId) continue
    requireFact(other.status !== 'claimed', 'CLAIM_DENIED')
    if (other.status !== 'queued') continue
    const next = order(tx, other)
    if (next.afterMessage > current.afterMessage ||
        (next.afterMessage === current.afterMessage && next.ordinal > current.ordinal)) continue

    const { deliveryId, chainId } = other
    requireFact(chainId !== item.chainId, 'CLAIM_DENIED')
    const { grant, item: stored, history } = load(tx, c, deliveryId)
    requireFact(!grant && equal(stored, other) && history.path[0].chainId === chainId)
    const budget = validatedBudget(tx.get(bucket('chains'), chainId), c.policy, c.now(), 'CLAIM_DENIED')
    // Direct claim requires no wake, hop or additional delivery. Rate resets.
    const remaining = budget.quota.limit - budget.quota.used
    requireFact(remaining < c.policy.costs.claim, 'CLAIM_DENIED')
    retireHint(tx, deliveryId)
    tx.put(bucket('inbox'), deliveryId, { ...other, status: 'cancelled' })
    tx.insert(bucket('retirements'), deliveryId, { deliveryId, chainId, reason: 'BUDGET_EXCEEDED',
      operation: 'claim', remaining, required: c.policy.costs.claim })
    event?.(tx, c, deliveryId, 'cancelled')
  }
}

// Read-only scheduling advice under the same identity and history fence as
// wake. It never authorizes delivery or retires a predecessor.
async function inspectDelivery(c, deliveryId, load) {
  requireFact(!c.self)
  const item = await c.run(tx => tx.get(bucket('inbox'), deliveryId))
  requireFact(item?.groupId === c.groupId)
  requireFact(equal((await c.verify(item.recipient.sessionId)).current, item.recipient))
  return c.run(tx => {
    const { item: live, grant } = load(tx, c, deliveryId)
    requireFact(equal(item, live))
    if (item.status === 'claimed') {
      requireFact(grant && !tx.get(bucket('results'), grant.claimId))
      return { claimed: true }
    }
    c.active()
    requireFact(item.status === 'queued' && !grant)
    const hint = checked('OutboxItem', tx.get(bucket('outbox'), deliveryId))
    requireFact(hint.wake.deliveryId === deliveryId && hint.status !== 'cancelled')
    const { quota } = validatedBudget(tx.get(bucket('chains'), item.chainId), c.policy, c.now(), 'UNVERIFIED')
    return { ...order(tx, item), attempted: hint.attempts > 0, notified: hint.status === 'notified',
      spent: quota.limit - quota.used < c.policy.costs.claim }
  })
}

async function notify(c, deliveryId: DeliveryId, transport, load, event: RetirementEvent | undefined, mode: WakeMode) {
  requireFact(!c.self && typeof transport === 'function')
  c.active()
  const { item, retired } = await c.run(tx => ({ ...load(tx, c, deliveryId),
    retired: tx.get(bucket('retirements'), deliveryId) }))
  requireFact(item.status === 'queued', retired ? 'BUDGET_EXCEEDED' : 'FORBIDDEN')
  const recipientId = item.recipient.sessionId
  requireFact(equal((await c.verify(recipientId)).current, item.recipient))
  const automation = await c.run(tx => charge(tx.get(bucket('chains'), item.chainId), c.policy, 'wake', 0, c.now()))
  const attempt = await c.apply({ operation: 'wake', automation }, { deliveryId, recipientId }, tx => {
    const live = load(tx, c, deliveryId)
    requireFact(equal(item, live.item))
    advance(tx, c, item, live.history.before, load, event)
    // A transport acknowledgment can survive a cold, unclaimed DSH turn.
    // Reopen only inside the priced wake transaction. Any denial rolls it back.
    if (mode === 'recover') {
      const prior = checked('OutboxItem', tx.get(bucket('outbox'), deliveryId))
      requireFact(prior.status === 'notified' && prior.attempts > 0 && !live.grant)
      tx.put(bucket('outbox'), deliveryId, { ...prior, status: 'pending' })
    }
    const hint = pendingHint(tx, deliveryId, automation, mode)
    checked('HostChain', { ...live.history, state: c.state, wake: hint.wake, item, automation })
    hint.attempts++
    const requestId = c.id()
    tx.insert(bucket('attempts'), requestId, { deliveryId, attempt: hint.attempts })
    tx.put(bucket('outbox'), deliveryId, checked('OutboxItem', hint))
    return { requestId, hint }
  })
  // No store transaction is open here. An ambiguous handoff keeps the charge.
  const { hint, requestId } = attempt
  const notified = await transport(recipientId, structuredClone(hint.wake), requestId) === true
  if (notified) await c.run(tx => {
    requireFact(equal(hint, tx.get(bucket('outbox'), deliveryId)))
    tx.put(bucket('outbox'), deliveryId, { ...hint, status: 'notified' })
  })
  return { notified, attempts: hint.attempts }
}

export function wakeMethods(delivery, transport, load, event?: RetirementEvent) {
  const wake = (mode?: WakeMode) => delivery('DeliveryId', (c, id) => notify(c, id, transport, load, event, mode))
  return {
    inspectDelivery: delivery('DeliveryId', (c, id) => inspectDelivery(c, id, load)),
    wake: wake(),
    pumpWake: wake('pending'),
    recoverWake: wake('recover'),
  }
}
