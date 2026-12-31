import { isDeepStrictEqual as equal } from 'node:util'
import { bucket, checked, requireFact, validatedBudget } from './ledger.js'

function order(tx, item) {
  if (item.source.messageId && !item.retryOf)
    return { afterMessage: tx.get(bucket('messages'), item.source.messageId).sequence, ordinal: 0 }
  const value = tx.get(bucket('order'), item.deliveryId)
  requireFact(Number.isSafeInteger(value?.afterMessage) && Number.isSafeInteger(value.ordinal))
  return value
}

export function pendingHint(tx, deliveryId, automation) {
  const hint = checked('OutboxItem', tx.get(bucket('outbox'), deliveryId))
  requireFact(hint.status === 'pending' && hint.wake.deliveryId === deliveryId)
  // Preserve separate first-wake pricing. Never repeat an ambiguous
  // handoff once the preceding charges have ruled out a first grant.
  const { quota } = automation.charge.before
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
export function advance(tx, c, item, before, load, event) {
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
