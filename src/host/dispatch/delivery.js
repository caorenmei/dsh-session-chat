import { advance, pendingHint, retireHint } from '../messaging/queue.js'
import { isDeepStrictEqual as equal } from 'node:util'
import { bucket, charge, checked, requireFact, snapshot } from '../messaging/ledger.js'
import { event, load } from './history.js'

// M4.1 delivery protocol with a shared FIFO and a source-specific HostChain.
function price(tx, c, item, operation) {
  return charge(tx.get(bucket('chains'), item.chainId), c.policy, operation, 0, c.now())
}

export async function notify(c, deliveryId, transport, recovery = false) {
  requireFact(!c.self && typeof transport === 'function')
  c.active()
  const { item, retired } = await c.run(tx => ({ ...load(tx, c, deliveryId),
    retired: tx.get(bucket('retirements'), deliveryId) }))
  requireFact(item.status === 'queued', retired ? 'BUDGET_EXCEEDED' : 'FORBIDDEN')
  const recipientId = item.recipient.sessionId
  requireFact(equal((await c.verify(recipientId)).current, item.recipient))
  const automation = await c.run(tx => price(tx, c, item, 'wake'))
  const attempt = await c.apply({ operation: 'wake', automation }, { deliveryId, recipientId }, tx => {
    const live = load(tx, c, deliveryId)
    requireFact(equal(item, live.item))
    advance(tx, c, item, live.history.before, load, event)
    // A transport acknowledgment can survive a cold, unclaimed DSH turn.
    // Reopen only inside the priced wake transaction. Any denial rolls it back.
    if (recovery) {
      const prior = checked('OutboxItem', tx.get(bucket('outbox'), deliveryId))
      requireFact(prior.status === 'notified' && prior.attempts > 0 && !live.grant)
      tx.put(bucket('outbox'), deliveryId, { ...prior, status: 'pending' })
    }
    const hint = pendingHint(tx, deliveryId, automation)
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

export async function claim(c, { deliveryId }) {
  requireFact(c.self)
  const prior = await c.run(tx => load(tx, c, deliveryId))
  const first = !prior.grant
  if (first) c.active()
  const condition = first ? { operation: 'claim',
    automation: await c.run(tx => price(tx, c, prior.item, 'claim')) }
    : { operation: 'recover_claim', existingClaimId: prior.grant.claimId }
  return c.apply(condition, { deliveryId, ...(!first && { claimId: prior.grant.claimId }) }, tx => {
    const { item, grant: stored, work, history } = load(tx, c, deliveryId)
    requireFact(equal(stored, prior.grant))
    const grant = stored ?? { key: { deliveryId, recipient: c.self }, claimId: c.id() }
    const access = { state: c.state, caller: c.self, current: c.self, item, grant, ...condition,
      ...(!first && { followOn: false }) }
    const value = { claimId: grant.claimId, access: first ? 'first' : 'recovered', work }
    checked('HostChain', { ...history, read: { access, output: { ok: true, value } } })
    if (first) {
      advance(tx, c, item, history.before, load, event)
      tx.insert(bucket('claims'), deliveryId, grant)
      tx.insert(bucket('grantIds'), grant.claimId, deliveryId)
      tx.put(bucket('inbox'), deliveryId, { ...item, status: 'claimed' })
      retireHint(tx, deliveryId)
      event(tx, c, deliveryId, 'claimed')
      snapshot(tx)
    }
    return value
  })
}

export async function result(c, input) {
  requireFact(c.self)
  const { claimId, status } = input
  const value = { claimId, status }
  const prior = await c.run(tx => {
    const deliveryId = tx.get(bucket('grantIds'), claimId)
    requireFact(deliveryId)
    const { item, grant } = load(tx, c, deliveryId)
    requireFact(grant?.claimId === claimId && equal(grant.key, { deliveryId, recipient: c.self }))
    const terminal = tx.get(bucket('results'), claimId)
    if (terminal) requireFact(equal(input, terminal) && item.status === status, 'CONFLICT')
    return { terminal, deliveryId }
  })
  if (prior.terminal) return value
  const { deliveryId } = prior
  const condition = { operation: 'submit_result', existingClaimId: claimId }
  return c.apply(condition, { claimId, deliveryId }, tx => {
    const { item, grant, history } = load(tx, c, deliveryId)
    checked('HostChain', { ...history, result: { ...condition, state: c.state,
      caller: c.self, current: c.self, item, grant, followOn: false } })
    event(tx, c, deliveryId, status)
    tx.insert(bucket('results'), claimId, input)
    tx.put(bucket('inbox'), deliveryId, { ...item, status })
    snapshot(tx)
    return value
  })
}

// Only the Host adapter may attach a successful M3.3 read before releasing
// its text to the worker. A different revision cannot replace a prior read.
export async function recordRead(c, claimId, versions) {
  requireFact(c.self)
  checked('MemoryVersions', versions)
  requireFact(Object.keys(versions).length === 1)
  return c.run(tx => {
    const deliveryId = tx.get(bucket('grantIds'), claimId)
    requireFact(deliveryId)
    const { item, grant } = load(tx, c, deliveryId)
    requireFact(grant?.claimId === claimId && item.status === 'claimed')
    const [field] = Object.keys(versions)
    const session = field === 'memberRevision' ? c.self.sessionId : null
    const observed = tx.get('memory.heads', JSON.stringify([c.groupId, session]))
    requireFact(observed && observed.revision === versions[field] &&
      (!session || observed.revision === null || observed.bindingId === c.self.bindingId) &&
      (!(field in item.memory) || item.memory[field] === versions[field]), 'VERSION_CONFLICT')
    const memory = { ...item.memory, ...versions }
    tx.put(bucket('inbox'), deliveryId, { ...item, memory })
    return memory
  })
}
