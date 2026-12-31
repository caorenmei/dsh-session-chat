import { isDeepStrictEqual as equal } from 'node:util'
import { ancestry, bucket, charge, checked, messageRecord, requireFact, snapshot } from './ledger.js'

function load(tx, c, deliveryId) {
  const item = tx.get(bucket('inbox'), deliveryId)
  requireFact(item?.groupId === c.groupId && item.deliveryId === deliveryId &&
    (!c.self || equal(item.recipient, c.self)))
  const grant = tx.get(bucket('claims'), deliveryId)
  if (grant) requireFact(tx.get(bucket('grantIds'), grant.claimId) === deliveryId &&
    equal(grant.key, { deliveryId, recipient: item.recipient }))
  const message = messageRecord(tx, item.source.messageId, c.groupId).message
  const before = snapshot(tx)
  const history = { ...ancestry(tx, message, before), original: item }
  return { item, message, grant, history }
}

function head(tx, item, before) {
  const sequence = i => tx.get(bucket('messages'), i.source.messageId).sequence
  requireFact(!before.inbox.some(i => i.groupId === item.groupId && equal(i.recipient, item.recipient)
    && i.deliveryId !== item.deliveryId && (i.status === 'claimed' ||
      (i.status === 'queued' && sequence(i) < sequence(item)))), 'CLAIM_DENIED')
}

function price(tx, c, item, operation) {
  return charge(tx.get(bucket('chains'), item.chainId), c.policy, operation, 0, c.now())
}

export async function notify(c, deliveryId, transport) {
  requireFact(!c.self && typeof transport === 'function')
  c.active()
  const { item } = await c.run(tx => load(tx, c, deliveryId))
  requireFact(item.status === 'queued')
  const recipientId = item.recipient.sessionId
  requireFact(equal((await c.verify(recipientId)).current, item.recipient))
  const automation = await c.run(tx => price(tx, c, item, 'wake'))
  const attempt = await c.apply({ operation: 'wake', automation }, { deliveryId, recipientId }, tx => {
    const live = load(tx, c, deliveryId)
    requireFact(equal(item, live.item))
    head(tx, item, live.history.before)
    const hint = checked('OutboxItem', tx.get(bucket('outbox'), deliveryId))
    requireFact(hint.status === 'pending')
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

function retireHint(tx, deliveryId) {
  const hint = checked('OutboxItem', tx.get(bucket('outbox'), deliveryId))
  requireFact(hint.wake.deliveryId === deliveryId)
  if (hint.status === 'pending') tx.put(bucket('outbox'), deliveryId, { ...hint, status: 'cancelled' })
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
    const { item, grant: stored, message, history } = load(tx, c, deliveryId)
    requireFact(equal(stored, prior.grant))
    const grant = stored ?? { key: { deliveryId, recipient: c.self }, claimId: c.id() }
    const access = { state: c.state, caller: c.self, current: c.self, item, grant, ...condition,
      ...(!first && { followOn: false }) }
    const value = { claimId: grant.claimId, access: first ? 'first' : 'recovered', work: { message } }
    checked('HostChain', { ...history, read: { access, output: { ok: true, value } } })
    if (first) {
      head(tx, item, history.before)
      tx.insert(bucket('claims'), deliveryId, grant)
      tx.insert(bucket('grantIds'), grant.claimId, deliveryId)
      tx.put(bucket('inbox'), deliveryId, { ...item, status: 'claimed' })
      retireHint(tx, deliveryId)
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
