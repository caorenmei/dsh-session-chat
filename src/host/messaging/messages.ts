import { isDeepStrictEqual as equal } from 'node:util'
import { binding } from './gate.js'
import type { InboxItem, Message, PublicRoomEntry, Recipient, ReplyInput } from '../../../packages/contracts/index.js'
import { bucket, rows, requireFact, checked, digest, replay, messageRecord, ancestry,
  snapshot, initial, charge } from './ledger.js'

export async function visible(c, id) {
  const record = await c.run(tx => {
    const record = messageRecord(tx, id, c.groupId)
    ancestry(tx, record.message, snapshot(tx))
    return record
  })
  await c.read(record.message)
  if (c.self && record.message.scope.visibility === 'private')
    requireFact(equal(record.author ?? record.targets[0], c.self))
  return record
}

export async function room(c) {
  return c.run(tx => {
    const entries: PublicRoomEntry[] = []
    const seen = new Map()
    for (const { message } of rows(tx, 'messages').filter(r =>
      r.message.groupId === c.groupId && r.message.scope.visibility === 'public')
      .sort((a, b) => a.sequence - b.sequence)) {
      const { groupId, messageId, sender, body, scope, parentMessageId } = message
      requireFact(equal(messageRecord(tx, messageId, groupId).message, message) &&
        (!parentMessageId || seen.get(parentMessageId) === message.chainId))
      entries.push(checked('PublicRoomEntry', { groupId, messageId, sender, body, ...scope,
        ...(parentMessageId && { parentMessageId }) }))
      seen.set(messageId, message.chainId)
    }
    return entries
  })
}

function route(c, args, parent) {
  if (!parent) return args.scope
  if (parent.scope.visibility === 'public') return { visibility: 'public', mentions: args.mentions ?? [] }
  requireFact(parent.sender.kind === 'owner' && !args.mentions && parent.scope.recipient.sessionId === c.self.sessionId)
  return { visibility: 'private', recipient: parent.sender }
}

export async function publish(c, content) {
  const { args, operation } = content
  const { groupId, requestId, body, parentMessageId } = args
  const { state, self, sender, adminSessionId, policy } = c
  requireFact((operation === 'reply') === !!self)
  const key = { sender, requestId }
  const existing = await c.run(tx => replay(tx, key, content))
  if (existing) {
    const { messageId } = existing.committed
    const record = await visible(c, messageId)
    requireFact(equal(record.author, self))
    return { messageId }
  }
  c.active()
  const parent = self && (await visible(c, parentMessageId)).message
  const scope = route(c, args, parent)
  const ids = scope.visibility === 'public' ? (scope.mentions.length ? scope.mentions : [adminSessionId])
    : scope.recipient.kind === 'owner' ? [] : [scope.recipient.sessionId]
  const targets: Recipient[] = []
  for (const id of ids) targets.push((await c.verify(id)).current)
  const current = { admin: binding(c.row, adminSessionId), members: c.row.record.entries
    .filter(e => e.role === 'member' && !c.row.inactive.some(b => b.bindingId === e.bindingId))
    .map(e => binding(c.row, e.sessionId)) }
  const automation = self && await c.run(tx => charge(tx.get(bucket('chains'), parent.chainId),
    policy, 'reply', targets.length, c.now()))
  const condition = self ? { operation, automation } : { operation: 'send_' + scope.visibility }
  const lookup = self ? { messageId: parentMessageId } :
    scope.recipient ? { targetSessionId: scope.recipient.sessionId } : {}
  return c.apply(condition, lookup, tx => {
    requireFact(!tx.receipt(key), 'CONFLICT')
    const before = snapshot(tx)
    const messageId = c.id()
    const chainId = self ? parent.chainId : c.id()
    const budget = self ? automation.charge.after : initial(policy, chainId, messageId, c.now())
    const message = { groupId, messageId, sender, requestId, chainId, scope, body,
      ...(self && { parentMessageId }) }
    const receipt = { key, contentDigest: digest(content), committed: { kind: 'message', messageId } }
    const inbox = targets.map(recipient => ({ groupId, recipient, deliveryId: c.id(),
      source: { messageId }, chainId, status: 'queued', memory: {} }))
    const outbox = inbox.map(({ deliveryId }) => ({ outboxId: c.id(), attempts: 0,
      status: 'pending', wake: { deliveryId, hint: 'claim' } }))
    const commit = { message, budget, receipt, inbox, outbox }
    if (self) {
      const reply: { parent: Message; args: ReplyInput; original?: InboxItem } = { parent, args }
      if (scope.visibility === 'private') reply.original = before.inbox.find(i =>
        i.source.messageId === parentMessageId && !i.retryOf)
      const automatic = { state, commit, automation, current, caller: self, reply }
      checked('HostChain', { ...ancestry(tx, parent, before), automatic })
    } else {
      checked('OwnerCommit', { state, request: { caller: c.actor, args }, commit, current })
      tx.insert(bucket('roots'), JSON.stringify([groupId, chainId]), { humanRootMessageId: messageId, policy })
      tx.insert(bucket('chains'), chainId, { policy, budget, lastMs: budget.windowStartMs })
    }
    const sequence = rows(tx, 'messages').length + 1
    tx.insertReceipt(receipt, content)
    tx.insert(bucket('keys'), JSON.stringify(['message', messageId]), key)
    tx.insert(bucket('messages'), messageId, { message, sequence, targets, author: self, admin: current.admin })
    for (const item of inbox) tx.insert(bucket('inbox'), item.deliveryId, item)
    for (const hint of outbox) {
      tx.insert(bucket('outboxIds'), hint.outboxId, hint.wake.deliveryId)
      tx.insert(bucket('outbox'), hint.wake.deliveryId, hint)
    }
    snapshot(tx)
    return { messageId }
  })
}
// M4.2 supplies the actual trigger from trusted execution context. This join
// provides workFacts for M2.4, never a reusable authorization or a batch.
export function triggerFacts(tx, row, sessionId, messageId) {
  const { groupId, adminSessionId, state } = row.record
  requireFact(sessionId === adminSessionId && state === 'active')
  const current = binding(row, sessionId)
  const { message, targets } = messageRecord(tx, messageId, groupId)
  const history = ancestry(tx, message, snapshot(tx))
  requireFact(targets.some(t => equal(t, current)) &&
    history.before.inbox.some(i => i.source.messageId === messageId &&
      !i.retryOf && i.status !== 'cancelled' && equal(i.recipient, current)))
  return { current, location: row.record.entries.find(e => e.sessionId === sessionId).location,
    message, originalBindingId: current.bindingId }
}
