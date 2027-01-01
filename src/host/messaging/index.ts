import { wakeMethods } from './queue.js'
import { randomUUID } from 'node:crypto'
import { context } from './gate.js'
import { publish, room, visible } from './messages.js'
import { claim, load, result, recordRead } from './delivery.js'
import { bucket, checked, Denied, requireFact, rows } from './ledger.js'
import type { ReplyInput, Revision, SendInput } from '../../../packages/contracts/index.js'

export function createMessaging({ lifecycle, profileId, caller, sessionCaller, targetExec,
  policy, transport, now = Date.now, id = randomUUID }) {
  const ports = { profileId, caller, sessionCaller, targetExec, policy: structuredClone(policy), now, id }

  async function execute(exec, revision, groupId, action) {
    try {
      checked('GroupId', groupId, 'INVALID_INPUT')
      const value = await lifecycle.withGroup(groupId, revision, async (row, run, identity) =>
        action(await context(ports, exec, row, run, identity)))
      return { ok: true, value }
    } catch (error) {
      if (error instanceof Denied) return { ok: false, code: error.message }
      return { ok: false, code: ['DELETED', 'VERSION_CONFLICT'].includes(error?.message)
        ? 'FORBIDDEN' : 'UNAVAILABLE' }
    }
  }
  function send(operation: 'send' | 'reply', exec, revision: Revision, input: SendInput | ReplyInput) {
    const content = structuredClone({ operation, args: input })
    return execute(exec, revision, content.args?.groupId, c =>
      publish(c, checked('RequestContent', content, 'INVALID_INPUT')))
  }
  function delivery(type, fn) {
    return (exec, revision, groupId, input) => {
      const copy = structuredClone(input)
      return execute(exec, revision, groupId, c => fn(c, checked(type, copy, 'INVALID_INPUT')))
    }
  }
  return Object.freeze({
    send: (exec, revision: Revision, input: SendInput) => send('send', exec, revision, input),
    reply: (exec, revision: Revision, input: ReplyInput) => send('reply', exec, revision, input),
    claim: delivery('ClaimInput', claim),
    result: delivery('ResultInput', result),
    room: (exec, revision, groupId) => execute(exec, revision, groupId, room),
    message: (exec, revision, groupId, messageId) => execute(exec, revision, groupId,
      async c => (await visible(c, checked('MessageId', messageId, 'INVALID_INPUT'))).message),
    pending: (exec, revision, groupId) => execute(exec, revision, groupId, c => {
      requireFact(!c.self)
      return c.run(tx => rows(tx, 'outbox').filter(o => o.status === 'pending' &&
        tx.get(bucket('inbox'), o.wake.deliveryId)?.groupId === groupId).map(o => o.wake.deliveryId))
    }),
    ...wakeMethods(delivery, transport, load),
    recordRead(exec, revision, groupId, claimId, versions) {
      const copy = structuredClone(versions)
      return execute(exec, revision, groupId, c => recordRead(c, checked('ClaimId', claimId), copy))
    },
  })
}
export { triggerFacts } from './messages.js'
