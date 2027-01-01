import { isDeepStrictEqual as equal } from 'node:util'
import { createAccess } from '../access/index.js'
import { triggerFacts } from '../messaging/index.js'
import { ancestry, bucket, charge, checked, digest, replay, requireFact, snapshot }
  from '../messaging/ledger.js'
import { enqueue, event, load, loadBatch, trigger } from './history.js'
import { retireHint } from '../messaging/queue.js'
import type { CancelInput, DispatchInput, RetryInput, SessionId, TaskBatch } from '../../../packages/contracts/index.js'

function receipt(key, content, committed) {
  return { key, contentDigest: digest(content), committed }
}

function insert(tx, value, content) {
  const { kind, batchId, deliveryId } = value.committed
  tx.insertReceipt(value, content)
  tx.insert(bucket('keys'), JSON.stringify([kind, batchId ?? deliveryId]), value.key)
}

function hint(c, { deliveryId }) {
  return { outboxId: c.id(), attempts: 0, status: 'pending', wake: { deliveryId, hint: 'claim' } }
}

function output({ batchId, tasks }: TaskBatch) {
  return { batchId, taskIds: tasks.map(t => t.taskId) }
}

function price(tx, c, chainId, operation, count) {
  return charge(tx.get(bucket('chains'), chainId), c.policy, operation, count, c.now())
}

async function plan(c, instruction: string) {
  const { maxTasks, maxInstructionBytes, planner } = c.ports
  for (const n of [maxTasks, maxInstructionBytes])
    requireFact(Number.isSafeInteger(n) && n > 0, 'UNAVAILABLE')
  requireFact(Buffer.byteLength(instruction) <= maxInstructionBytes, 'INVALID_INPUT')
  const proposed = await planner(instruction)
  requireFact(Array.isArray(proposed) && proposed.length > 0 && proposed.length <= maxTasks &&
    Object.keys(proposed).length === proposed.length, 'INVALID_INPUT')
  const seen = new Set<string>()
  const tasks: { sessionId: SessionId; instruction: string }[] = []
  for (const entry of structuredClone(proposed)) {
    const { sessionId, instruction } = entry ?? {}
    requireFact(equal(entry, { sessionId, instruction }) && typeof instruction === 'string' &&
      instruction.isWellFormed() && instruction.trim() && Buffer.byteLength(instruction) <= maxInstructionBytes,
      'INVALID_INPUT')
    checked('SessionId', sessionId, 'INVALID_TARGET')
    const key = JSON.stringify([sessionId, instruction])
    requireFact(!seen.has(key), 'INVALID_INPUT')
    seen.add(key)
    tasks.push({ sessionId, instruction })
  }
  return tasks
}

export async function dispatch(c, args: DispatchInput) {
  const { groupId, requestId, instruction } = args
  const { self, sender, state, row, adminSessionId } = c
  c.active()
  requireFact(self?.sessionId === adminSessionId)
  const key = { sender, requestId }
  const content = { operation: 'dispatch', args }
  const { messageId, claimId } = await c.ports.trigger(c.exec, groupId) ?? {}
  checked('MessageId', messageId)
  checked('ClaimId', claimId)
  const source = tx => {
    const facts = triggerFacts(tx, row, adminSessionId, messageId)
    const before = snapshot(tx)
    const item = trigger(tx, before, self, messageId, claimId)
    return { message: facts.message, facts, before, item }
  }
  const { facts } = await c.run(source)
  const access = createAccess({ caller: c.ports.caller, identity: c.identity,
    facts: request => equal(request.caller, c.actor) && { ...facts, groupId, state, adminSessionId } })
  const decision = await access.authorize(c.exec, { operation: 'dispatch', groupId, messageId })
  requireFact(decision.allowed, decision.code)
  const prior = await c.run(tx => {
    const { message, item } = source(tx)
    const existing = replay(tx, key, content)
    if (existing) {
      const stored = loadBatch(tx, groupId, existing.committed.batchId)
      requireFact(equal(self, stored.batch.admin) && stored.messageId === messageId &&
        stored.claimId === claimId, 'IDEMPOTENCY_CONFLICT')
      return { value: output(stored.batch) }
    }
    requireFact(item.status === 'claimed')
    // A nonempty dispatch must at least fit one delivery before decomposition.
    price(tx, c, message.chainId, 'dispatch', 1)
    return { message }
  })
  if (prior.value) return prior.value
  const { chainId } = prior.message
  const proposal = await plan(c, instruction)
  const automation = await c.run(tx => price(tx, c, chainId, 'dispatch', proposal.length))
  const members = new Map()
  for (const { sessionId } of proposal) {
    const target = await c.verify(sessionId)
    requireFact(target.identity.role === 'member' && sessionId !== adminSessionId, 'INVALID_TARGET')
    members.set(sessionId, target.current)
  }
  return c.apply({ operation: 'dispatch', automation }, { messageId }, tx => {
    const { message, item, before } = source(tx)
    requireFact(item.status === 'claimed' && equal(prior.message, message) && !tx.receipt(key))
    const batchId = c.id()
    const tasks = proposal.map(({ sessionId, instruction }) => ({ taskId: c.id(), deliveryId: c.id(),
      recipient: members.get(sessionId), instruction }))
    const batch = { groupId, batchId, requestId, admin: self, chainId, instruction, tasks }
    const inbox = tasks.map(({ taskId, recipient, deliveryId }) => ({ groupId, deliveryId,
      recipient, source: { batchId, taskId }, chainId, status: 'queued', memory: {} }))
    const outbox = inbox.map(i => hint(c, i))
    const commit = { batch, inbox, outbox, budget: automation.charge.after,
      receipt: receipt(key, content, { kind: 'dispatch', batchId }) }
    const current = { admin: self, members: [...members.values()] }
    const automatic = { state, commit, automation, current, caller: self }
    checked('HostChain', { ...ancestry(tx, message, before), automatic })
    tx.insert(bucket('batches'), batchId, { automatic, messageId, claimId })
    for (const task of tasks) tx.insert(bucket('tasks'), task.taskId, { batchId, task })
    insert(tx, commit.receipt, content)
    inbox.forEach((item, index) => enqueue(tx, c, item, outbox[index]))
    return output(loadBatch(tx, groupId, batchId).batch)
  })
}

export async function retry(c, args: RetryInput) {
  requireFact(!c.self)
  c.active()
  const { deliveryId, requestId } = args
  const key = { sender: c.sender, requestId }
  const content = { operation: 'retry', args }
  const prior = await c.run(tx => {
    const saved = replay(tx, key, content)
    const { item, history } = load(tx, c, deliveryId)
    requireFact(['failed', 'unknown'].includes(item.status))
    if (saved) {
      const next = load(tx, c, saved.committed.deliveryId).item
      requireFact(next.retryOf === deliveryId)
      return { item, saved: { deliveryId: next.deliveryId } }
    }
    requireFact(!history.before.inbox.some(i => i.retryOf === deliveryId), 'CONFLICT')
    return { item }
  })
  const recipientId = prior.item.recipient.sessionId
  const { current } = await c.verify(recipientId)
  requireFact(equal(current, prior.item.recipient))
  if (prior.saved) return prior.saved
  requireFact(await c.ports.warningShown(c.exec, structuredClone(args)) === true)
  const automation = await c.run(tx => price(tx, c, prior.item.chainId, 'retry', 1))
  return c.apply({ operation: 'retry', automation }, { deliveryId, recipientId }, tx => {
    const { item, history } = load(tx, c, deliveryId)
    requireFact(equal(item, prior.item) && !tx.receipt(key))
    const { before, humanRootMessageId, path } = history
    const batch = 'batch' in history ? history.batch : undefined
    const attempt = { ...item, deliveryId: c.id(), retryOf: deliveryId, memory: {}, status: 'queued' }
    const notification = hint(c, attempt)
    const saved = receipt(key, content, { kind: 'retry', deliveryId: attempt.deliveryId })
    const retry = { state: c.state, actor: 'owner', warningShown: true, args, current, before,
      attempt, receipt: saved, notification, automation }
    checked('HostChain', { humanRootMessageId, path, ...(batch && { batch }), retry })
    insert(tx, saved, content)
    enqueue(tx, c, attempt, notification)
    snapshot(tx)
    return { deliveryId: attempt.deliveryId }
  })
}

export async function cancel(c, { groupId, batchId, taskId }: CancelInput) {
  requireFact(!c.self)
  let selected
  const access = { caller: c.ports.caller, run: c.run, identity: c.identity,
    facts(request, tx) {
      requireFact(equal(request.caller, c.actor))
      selected = loadBatch(tx, groupId, batchId).progress.tasks.find(t => t.taskId === taskId)
      requireFact(selected)
      return { groupId, batchId, taskId, status: selected.status, state: c.state,
        adminSessionId: c.adminSessionId }
    } }
  const decision = await createAccess({ ...access, transaction: fn => fn(access) })
    .write(c.exec, { operation: 'cancel_task', groupId, batchId, taskId }, tx => {
      const { deliveryId } = selected
      const item = tx.get(bucket('inbox'), deliveryId)
      requireFact(item.status === 'queued' && !tx.get(bucket('claims'), deliveryId))
      retireHint(tx, deliveryId)
      tx.put(bucket('inbox'), deliveryId, { ...item, status: 'cancelled' })
      event(tx, c, deliveryId, 'cancelled')
      snapshot(tx)
    })
  requireFact(decision.allowed, decision.code)
  return { ...selected, status: 'cancelled' }
}
