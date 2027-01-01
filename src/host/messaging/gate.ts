import { isDeepStrictEqual as equal } from 'node:util'
import { createAccess } from '../access/index.js'
import { runtime } from '../access/associations.js'
import { currentBinding, work } from '../lifecycle/work.js'
import { is } from '../../../packages/contracts/index.js'
import type { Message, Recipient, SessionId } from '../../../packages/contracts/index.js'
import { bucket, requireFact, reserve, checked } from './ledger.js'

function requiredBinding(row, id: SessionId) {
  const entry = currentBinding(row, id)
  requireFact(entry)
  return entry
}

export function binding(row, id: SessionId): Recipient {
  const entry = requiredBinding(row, id)
  return { sessionId: id, bindingId: entry.bindingId }
}

export async function context(ports, exec, row, run, identity) {
  const { groupId, state, adminSessionId } = row.record
  const actor = await runtime(ports, exec)
  requireFact(!('code' in actor) && row.record.profileId === ports.profileId)
  const self = actor.kind === 'session' ? binding(row, actor.sessionId) : null
  if (self) requireFact(await ports.sessionCaller(exec) === self.sessionId)
  const sender = self ? { kind: 'session', sessionId: self.sessionId } : { kind: 'owner' }
  const facts = current => ({ groupId, state, adminSessionId, ...(current && {
    current, location: requiredBinding(row, current.sessionId).location }) })

  async function read(message?: Message) {
    const access = createAccess({ caller: ports.caller, identity,
      facts: request => equal(request.caller, actor) && { ...facts(self), message } })
    const lookup = message ? { groupId, operation: 'read_' + message.scope.visibility,
      messageId: message.messageId } : { groupId, operation: 'read_public' }
    requireFact((await access.authorize(exec, lookup)).allowed)
  }
  await read()

  // The target context is minted by the Host for an actual session. Querying
  // a different, effective member cannot certify a requested recipient.
  const verified = new Map()
  async function verify(id) {
    if (verified.has(id)) return verified.get(id)
    requireFact(id !== '*' && currentBinding(row, id), 'INVALID_TARGET')
    const current = binding(row, id)
    const target = await ports.targetExec(id)
    const caller = await runtime(ports, target)
    requireFact(!('code' in caller) && caller.kind === 'session' && caller.sessionId === id &&
      await ports.sessionCaller(target) === id && equal(caller.location, requiredBinding(row, id).location), 'INVALID_TARGET')
    const result = await identity.query(target, groupId)
    requireFact(is('EffectiveMember', result) && result.state === state &&
      result.role === requiredBinding(row, id).role && await ports.sessionCaller(target) === id &&
      equal(caller, await runtime(ports, target)), 'INVALID_TARGET')
    verified.set(id, { current, identity: result })
    return verified.get(id)
  }

  // Compose the same M3.2 work gate as lifecycle.work inside withGroup so
  // multi-target checks and post-commit hint handoff share the outer fence.
  async function apply(condition, references, action) {
    const { operation, automation } = condition
    const lookup = { operation: operation === 'recover_claim' ? 'claim' : operation,
      groupId, ...references }
    const gate = {
      caller: ports.caller,
      target: () => verified.get(lookup.targetSessionId ?? references.recipientId),
      workFacts(request, tx) {
        if (!equal(request.caller, actor)) return
        const item = request.deliveryId && tx.get(bucket('inbox'), request.deliveryId)
        const grant = item && tx.get(bucket('claims'), request.deliveryId)
        const parent = request.messageId && tx.get(bucket('messages'), request.messageId)
        const target = request.targetSessionId ?? item?.recipient.sessionId
        const current = self ?? (target && binding(row, target))
        return { ...facts(current), item, grant, message: parent?.message,
          originalBindingId: parent?.targets[0]?.bindingId }
      },
    }
    delete lookup.recipientId
    let value
    const decision = await work(gate, identity, row, exec, { groupId, state, ...condition },
      lookup, run, (tx, request) => {
        requireFact(equal(request.caller, actor))
        for (const { current } of verified.values())
          requireFact(equal(current, binding(row, current.sessionId)))
        if (automation) reserve(tx, automation.charge.before.chainId, automation, now())
        value = action(tx)
        requireFact(!value?.then)
      })
    requireFact(decision.allowed, decision.code)
    return value
  }

  function active() {
    requireFact(state === 'active', state === 'paused' ? 'PAUSED' : 'PENDING_REBIND')
  }
  function now() {
    const ms = ports.now()
    requireFact(Number.isSafeInteger(ms) && ms >= 0, 'BUDGET_EXCEEDED')
    return ms
  }
  return { groupId, state, adminSessionId, row, actor, sender, self, run, read, apply,
    verify, active, now, policy: ports.policy, id: () => checked('Identifier', ports.id()) }
}
