import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual as equal } from 'node:util'
import { is, sameLocation } from '../../../packages/contracts/index.js'
import { runtime } from '../access/associations.js'
import { createAccess } from '../access/index.js'
import { verifyFiles } from '../identity/documents.js'
import { check, digest } from '../identity/keys.js'
import { resolveSession } from '../identity/runtime.js'
import { currentBinding } from '../lifecycle/work.js'
import { memoryPath, memoryScope, readBytes } from './files.js'

export { createMemoryCleanup } from './files.js'

const heads = 'memory.heads'
const hash = bytes => bytes === null ? null : digest(bytes)
const timestamp = () => new Date().toISOString()

function observe(tx, key, bindingId, contentHash, prior) {
  if (prior && prior.contentHash === contentHash) return prior
  const head = { bindingId, contentHash, revision: contentHash === null ? null : randomUUID(),
    author: null, observedAt: timestamp() }
  tx.put(heads, key, head)
  return head
}

function snapshot(kind, head, body) {
  if (head.author) Object.freeze(head.author)
  const versions = Object.freeze({ [kind + 'Revision']: head.revision })
  return Object.freeze({ ...head, body, versions })
}

function authorize(ports, exec, row, run, identity, actor, self, member) {
  const { groupId, state, adminSessionId } = row.record
  const context = {
    identity, run,
    async caller() {
      const fresh = await runtime(ports, exec)
      if (equal(actor, fresh)) return fresh
    },
    facts() {
      return { groupId, state, adminSessionId, memberSessionId: member?.sessionId,
        current: self && { sessionId: self.sessionId, bindingId: self.bindingId },
        location: self?.location }
    },
  }
  const access = createAccess({ ...context, transaction: work => work(context) })
  return async (operation, apply) => {
    const lookup = { groupId, operation }
    if (member) lookup.targetSessionId = member.sessionId
    const decision = apply ? await access.write(exec, lookup, apply) : await access.authorize(exec, lookup)
    check(decision.allowed, decision.code)
  }
}

export function createMemory(ports) {
  const { lifecycle, maxBytes = 256 * 1024 } = ports
  check(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= 4 * 1024 * 1024, 'INVALID_INPUT')

  async function perform(exec, lifecycleRevision, input, action, ownerTarget) {
    const request = structuredClone(input)
    const { groupId, kind, expectedRevision, body } = request ?? {}
    const writing = action !== 'read'
    check(['member', 'group'].includes(kind) && is('GroupId', groupId) &&
      equal(request, writing ? { groupId, kind, expectedRevision, body } : { groupId, kind }), 'INVALID_INPUT')
    const actor = await runtime(ports, exec)
    check(!actor.code, actor.code)
    const owner = actor.kind === 'owner'
    check(!writing || owner === (action === 'correct'), 'FORBIDDEN')
    const memberSlot = kind === 'member'
    check(owner && memberSlot ? is('SessionId', ownerTarget) : ownerTarget === undefined, 'INVALID_INPUT')
    const sessionId = memberSlot ? (owner ? ownerTarget : actor.sessionId) : undefined
    const target = memberSlot ? { kind, sessionId } : { kind }
    if (writing) {
      check(is('MemoryWrite', { groupId, target, expectedRevision, body }), 'INVALID_INPUT')
      check(Buffer.byteLength(body) <= maxBytes, 'TOO_LARGE')
    }

    return lifecycle.withGroup(groupId, lifecycleRevision, async (row, run, identity) => {
      const { record } = row
      check(record.profileId === ports.profileId && record.groupId === groupId, 'UNVERIFIED')
      const self = owner ? undefined : currentBinding(row, actor.sessionId)
      check(owner || self, 'FORBIDDEN')
      const member = memberSlot ? currentBinding(row, sessionId) : undefined
      check(!memberSlot || member, 'FORBIDDEN')
      const permit = authorize(ports, exec, row, run, identity, actor, self, member)
      const read = 'read_' + kind + '_memory'
      await permit(read)
      if (owner && member) {
        const fact = await resolveSession(ports, sessionId)
        check(fact.status === 'live' && sameLocation(member.location, fact.location), 'UNVERIFIED')
        await verifyFiles(ports, record, await ports.key(), member)
      }
      const pendingSelf = !owner && memberSlot && record.state === 'pending_rebind' &&
        self.role === 'member' && !row.ownerPaused
      const operation = owner ? 'correct_memory' : 'write_' + kind + '_memory'
      if (writing && !pendingSelf) await permit(operation)
      const path = memoryPath(groupId, sessionId)
      const key = JSON.stringify([groupId, sessionId ?? null])
      const bindingId = member?.bindingId ?? null
      const rejoined = memberSlot && record.revoked.some(b => b.sessionId === sessionId)
      const file = await memoryScope(ports, record, writing ? operation : read, member)
      const known = await run(tx => tx.get(heads, key))
      const bytes = await readBytes(file, path)
      // A new binding cannot inherit a retained file by observing it.
      const retained = rejoined && bytes !== null && known?.bindingId !== bindingId
      check(!retained || owner, 'FORBIDDEN')
      check(bytes === null || bytes.length <= maxBytes, 'TOO_LARGE')
      const text = bytes === null ? null : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
      const contentHash = hash(bytes)
      await permit(read)
      const prior = await run(tx => {
        check(equal(known, tx.get(heads, key)), 'VERSION_CONFLICT')
        return observe(tx, key, retained || bytes === null ? null : bindingId, contentHash, known)
      })
      if (!writing) return snapshot(kind, prior, text)
      check(expectedRevision === prior.revision, 'VERSION_CONFLICT')

      const next = Buffer.from(body)
      const author = owner ? { role: 'owner' } :
        { role: self.role, bindingId: self.bindingId, sessionId: self.sessionId }
      const head = { bindingId, author, revision: randomUUID(), contentHash: digest(next), observedAt: timestamp() }
      const event = { operation, groupId, target, lifecycleRevision, expectedRevision, ...head }
      function audit(tx, phase) {
        check(equal(tx.get(heads, key), prior), 'VERSION_CONFLICT')
        tx.appendAudit({ ...event, phase, timestamp: timestamp() })
        if (phase === 'committed') tx.put(heads, key, head)
      }
      async function recordPhase(phase) {
        const apply = tx => audit(tx, phase)
        if (!pendingSelf) return permit(operation, apply)
        // M2.4's write rule is active-only. Pending self-maintenance requires
        // the verified self read plus the exact retained binding under M3.2.
        await permit(read)
        await run(apply)
      }
      await recordPhase('intent')
      check(await file.writeAtomic(path, next, contentHash) === true, 'VERSION_CONFLICT')
      check(hash(await readBytes(file, path)) === head.contentHash, 'VERSION_CONFLICT')
      await recordPhase('committed')
      return snapshot(kind, head, body)
    })
  }

  return Object.freeze({
    read: (exec, revision, input, ownerTarget) => perform(exec, revision, input, 'read', ownerTarget),
    write: (exec, revision, input) => perform(exec, revision, input, 'write'),
    correct: (exec, revision, input, ownerTarget) => perform(exec, revision, input, 'correct', ownerTarget),
  })
}
