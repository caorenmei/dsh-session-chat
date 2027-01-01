import { is, sameLocation } from '../../../packages/contracts/index.js'
import type { Binding, LifecycleState, SessionId } from '../../../packages/contracts/index.js'
import type { LifecycleSnapshot } from './index.js'
import { createAccess } from '../access/index.js'
import { check } from '../identity/keys.js'

export function allows(state: LifecycleState, operation: string): boolean {
  if (['submit_result', 'recover_claim'].includes(operation))
    return ['active', 'paused', 'pending_rebind'].includes(state)
  return state === 'active' &&
    ['send_public', 'send_private', 'reply', 'dispatch', 'wake', 'claim', 'retry'].includes(operation)
}

export function currentBinding(row: LifecycleSnapshot | null | undefined, sessionId: SessionId | undefined): Binding | undefined {
  if (!row || row.record.state === 'deleted') return
  const entry = row.record.entries.find(b => b.sessionId === sessionId)
  if (!entry || (entry.role === 'admin' && row.record.state === 'pending_rebind') ||
      row.inactive.some(b => b.bindingId === entry.bindingId)) return
  return entry
}

// This gate supplies lifecycle and binding checks. The consumer owns the
// remaining HostChain, stored provenance, budget, replay and uniqueness checks.
export async function work(ports, identity, row: LifecycleSnapshot, exec, condition, lookup, run, apply) {
  const { groupId, state, operation, existingClaimId } = condition
  check(is('WorkPrecondition', condition) && lookup.groupId === groupId &&
    lookup.operation === (operation === 'recover_claim' ? 'claim' : operation) &&
    lookup.claimId === existingClaimId, 'INVALID_INPUT')
  check(state === row.record.state && allows(state, operation), 'INVALID_TRANSITION')
  // Resolve the target under this same fence before the synchronous facts
  // lookup. The access service still joins the requested and stored IDs.
  const targeted = ['send_private', 'wake', 'retry'].includes(operation)
  let target
  if (targeted) {
    target = await ports.target(lookup, identity)
    check(is('EffectiveMember', target?.identity) && is('Recipient', target.current), 'UNVERIFIED')
  }
  const context = {
    caller: ports.caller, identity, run,
    facts(request, tx) {
      const facts = ports.workFacts(request, tx)
      if (!facts || typeof facts.then === 'function') return
      const { current, location } = facts
      if (current || request.caller.kind === 'session' || targeted) {
        const entry = currentBinding(row, current?.sessionId)
        if (!entry || entry.bindingId !== current.bindingId ||
            !is('Locator', location) || !sameLocation(entry.location, location)) return
      }
      if (targeted && (current.sessionId !== target.current.sessionId ||
          current.bindingId !== target.current.bindingId)) return
      return { ...facts, targetIdentity: target?.identity, groupId, state, adminSessionId: row.record.adminSessionId }
    },
  }
  const access = createAccess({ ...context, transaction: evaluate => evaluate(context) })
  return access.write(exec, lookup, (tx, request) =>
    apply(tx, request, { condition, followOn: false }))
}
