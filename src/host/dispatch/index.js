import { createMessaging } from '../messaging/index.js'
import { context } from '../messaging/gate.js'
import { checked, Denied, requireFact } from '../messaging/ledger.js'
import { cancel, dispatch, retry } from './commands.js'
import { loadBatch } from './history.js'
import { claim, notify, recordRead, result } from './delivery.js'

export function createDispatch(options) {
  const ports = { ...options, policy: structuredClone(options.policy) }
  requireFact(typeof ports.now === 'function' && typeof ports.id === 'function', 'UNAVAILABLE')
  async function execute(exec, revision, groupId, fn) {
    try {
      checked('GroupId', groupId, 'INVALID_INPUT')
      const value = await ports.lifecycle.withGroup(groupId, revision, async (row, run, identity) => {
        const c = await context(ports, exec, row, run, identity)
        return fn({ ...c, exec, identity, ports })
      })
      return { ok: true, value }
    } catch (error) {
      if (error instanceof Denied) return { ok: false, code: error.message }
      return { ok: false, code: ['DELETED', 'VERSION_CONFLICT'].includes(error?.message)
        ? 'FORBIDDEN' : 'UNAVAILABLE' }
    }
  }
  const command = (type, fn) => (exec, revision, input) => {
    const args = structuredClone(input)
    return execute(exec, revision, args?.groupId, c => fn(c, checked(type, args, 'INVALID_INPUT')))
  }
  const delivery = (type, fn) => (exec, revision, groupId, input) => {
    const copy = structuredClone(input)
    return execute(exec, revision, groupId, c => fn(c, checked(type, copy, 'INVALID_INPUT')))
  }
  return Object.freeze({
    ...createMessaging(ports),
    dispatch: command('DispatchInput', dispatch),
    retry: command('RetryInput', retry),
    cancel: command('CancelInput', cancel),
    progress: (exec, revision, groupId, batchId) => execute(exec, revision, groupId, c => {
      requireFact(!c.self)
      return c.run(tx => loadBatch(tx, groupId, checked('BatchId', batchId)).progress)
    }),
    wake: delivery('DeliveryId', (c, id) => notify(c, id, ports.transport)),
    recoverWake: delivery('DeliveryId', (c, id) => notify(c, id, ports.transport, true)),
    claim: delivery('ClaimInput', claim),
    result: delivery('ResultInput', result),
    recordRead(exec, revision, groupId, claimId, versions) {
      const copy = structuredClone(versions)
      return execute(exec, revision, groupId, c => recordRead(c, checked('ClaimId', claimId), copy))
    },
  })
}
