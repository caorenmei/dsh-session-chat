import { isDeepStrictEqual as equal } from 'node:util'
import { ancestry, bucket, checked, messageRecord, replay, requireFact, rows, snapshot }
  from '../messaging/ledger.js'

export function event(tx, c, deliveryId, status) {
  tx.insert(bucket('events'), c.id(), { deliveryId, status, atMs: c.now() })
}

export function enqueue(tx, c, item, hint) {
  const { deliveryId } = item
  // Original M4.1 messages already have a durable 1-based sequence.
  const order = { afterMessage: rows(tx, 'messages').length, ordinal: rows(tx, 'order').length + 1 }
  tx.insert(bucket('order'), deliveryId, order)
  tx.insert(bucket('inbox'), deliveryId, item)
  tx.insert(bucket('outboxIds'), hint.outboxId, deliveryId)
  tx.insert(bucket('outbox'), deliveryId, hint)
  event(tx, c, deliveryId, item.status)
}

function order(tx, item) {
  if (item.source.messageId && !item.retryOf)
    return { afterMessage: tx.get(bucket('messages'), item.source.messageId).sequence, ordinal: 0 }
  const value = tx.get(bucket('order'), item.deliveryId)
  requireFact(Number.isSafeInteger(value?.afterMessage) && Number.isSafeInteger(value.ordinal))
  return value
}

export function head(tx, item, before) {
  const current = order(tx, item)
  for (const other of before.inbox) {
    if (other.groupId !== item.groupId || !equal(other.recipient, item.recipient) ||
        other.deliveryId === item.deliveryId) continue
    requireFact(other.status !== 'claimed', 'CLAIM_DENIED')
    if (other.status === 'queued') {
      const next = order(tx, other)
      requireFact(next.afterMessage > current.afterMessage ||
        (next.afterMessage === current.afterMessage && next.ordinal > current.ordinal), 'CLAIM_DENIED')
    }
  }
}

export function trigger(tx, before, admin, messageId, claimId) {
  const id = tx.get(bucket('grantIds'), claimId)
  const grant = before.claims.find(g => g.claimId === claimId)
  const item = before.inbox.find(i => i.deliveryId === id)
  requireFact(item?.source.messageId === messageId && equal(item.recipient, admin) &&
    grant?.key.deliveryId === id && equal(grant, tx.get(bucket('claims'), id)))
  verifyAttempt(tx, before, item)
  return item
}

function verifyAttempt(tx, before, item) {
  const { deliveryId, groupId, retryOf } = item
  const hint = checked('OutboxItem', tx.get(bucket('outbox'), deliveryId))
  requireFact(hint.wake.deliveryId === deliveryId &&
    tx.get(bucket('outboxIds'), hint.outboxId) === deliveryId &&
    equal(item, tx.get(bucket('inbox'), deliveryId)))
  const grant = before.claims.find(g => g.key.deliveryId === deliveryId)
  requireFact(equal(grant, tx.get(bucket('claims'), deliveryId)))
  if (grant) {
    requireFact(tx.get(bucket('grantIds'), grant.claimId) === deliveryId &&
      equal(before.results.find(r => r.claimId === grant.claimId), tx.get(bucket('results'), grant.claimId)))
  }
  if (retryOf) {
    const receipt = before.receipts.find(r => r.committed.deliveryId === deliveryId)
    const args = { groupId, deliveryId: retryOf, requestId: receipt.key.requestId,
      sideEffectsAcknowledged: true }
    requireFact(equal(receipt, replay(tx, receipt.key, { operation: 'retry', args })))
  }
}

// Revalidate the immutable creation witness separately. HostChain.automatic
// with "before" would try to append the already committed originals again.
export function loadBatch(tx, groupId, batchId, before = snapshot(tx)) {
  const record = tx.get(bucket('batches'), batchId)
  requireFact(record)
  const { automatic, messageId, claimId } = record
  const { batch, receipt } = checked('AutomaticCommit', automatic).commit
  requireFact(batch?.groupId === groupId && batch.batchId === batchId)
  const { admin, requestId, instruction, tasks } = batch
  const content = { operation: 'dispatch', args: { groupId, requestId, instruction } }
  requireFact(equal(receipt, replay(tx, receipt.key, content)) &&
    before.receipts.some(r => equal(r, receipt)))
  const { message } = messageRecord(tx, messageId, groupId)
  const history = ancestry(tx, message, before)
  trigger(tx, before, admin, messageId, claimId)
  checked('HostChain', { humanRootMessageId: history.humanRootMessageId, path: history.path, automatic })

  const plan = new Map(tasks.map(t => [t.taskId, t]))
  const stored = rows(tx, 'tasks').filter(t => t.batchId === batchId)
  requireFact(stored.length === tasks.length)
  for (const task of tasks) {
    requireFact(task.recipient.sessionId !== admin.sessionId &&
      equal(tx.get(bucket('tasks'), task.taskId), { batchId, task }))
    const original = before.inbox.find(i => i.deliveryId === task.deliveryId)
    requireFact(original && !original.retryOf && equal(original.source, { batchId, taskId: task.taskId }))
  }
  const successors = new Map()
  for (const item of before.inbox) {
    if (item.source.batchId !== batchId) continue
    const task = plan.get(item.source.taskId)
    requireFact(task && item.groupId === groupId && item.chainId === batch.chainId &&
      equal(item.recipient, task.recipient) && (item.retryOf || item.deliveryId === task.deliveryId))
    verifyAttempt(tx, before, item)
    if (item.retryOf) successors.set(item.retryOf, item)
  }
  const latest = tasks.map(({ taskId, deliveryId }) => {
    let item = tx.get(bucket('inbox'), deliveryId)
    while (successors.has(item.deliveryId)) item = successors.get(item.deliveryId)
    return { taskId, deliveryId: item.deliveryId, status: item.status }
  })
  return { batch, messageId, claimId, history: { ...history, batch },
    progress: checked('BatchProgress', { batchId, tasks: latest }) }
}

export function load(tx, c, deliveryId) {
  const item = tx.get(bucket('inbox'), deliveryId)
  requireFact(item?.groupId === c.groupId && item.deliveryId === deliveryId &&
    (!c.self || equal(item.recipient, c.self)))
  const grant = tx.get(bucket('claims'), deliveryId)
  if (grant) requireFact(tx.get(bucket('grantIds'), grant.claimId) === deliveryId &&
    equal(grant.key, { deliveryId, recipient: item.recipient }))
  const before = snapshot(tx)
  const { messageId, batchId, taskId } = item.source
  const original = before.inbox.find(i => !i.retryOf && equal(i.source, item.source) &&
    equal(i.recipient, item.recipient))
  requireFact(original)
  if (messageId) {
    verifyAttempt(tx, before, item)
    const { message } = messageRecord(tx, messageId, c.groupId)
    return { item, grant, work: { message }, history: { ...ancestry(tx, message, before), original } }
  }
  const { batch, history } = loadBatch(tx, c.groupId, batchId, before)
  const { instruction } = batch.tasks.find(t => t.taskId === taskId)
  return { item, grant, work: { taskId, instruction }, history: { ...history, original } }
}
