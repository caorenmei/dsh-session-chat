import { is, sameLocation } from '../../../packages/contracts/index.js'
import { folder, verifyFiles } from '../identity/documents.js'
import { check, digest } from '../identity/keys.js'
import { scope } from '../identity/runtime.js'
import type { Binding } from '../../../packages/contracts/index.js'
import type { IdentityRecord } from '../identity/documents.js'

export function memoryPath(groupId: string, sessionId?: string) {
  check(is('GroupId', groupId), 'INVALID_INPUT')
  const home = folder(groupId)
  if (sessionId === undefined) return home + '/group.md'
  check(is('SessionId', sessionId), 'INVALID_INPUT')
  return home + '/members/' + Buffer.from(sessionId).toString('hex') + '.md'
}

export async function readBytes(target, path: string): Promise<Buffer | null> {
  const bytes = await target.read(path)
  check(bytes === null || Buffer.isBuffer(bytes), 'UNREADABLE')
  return bytes
}

// Bind the execution policy as well as the directory. Two sessions can
// share a locator and still have different sandbox permissions.
export function memoryScope(ports, record: IdentityRecord, operation: string, member?: Binding) {
  const binding = member ?? (record.state === 'active' || record.state === 'paused'
    ? record.entries.find(entry => entry.role === 'admin') : null)
  const location = member?.location ?? record.canonical
  if (record.state === 'active' || record.state === 'paused')
    check(binding && sameLocation(binding.location, location), 'UNVERIFIED')
  const policy = { groupId: record.groupId, operation, state: record.state,
    binding: binding ? structuredClone(binding) : null }
  return scope({ profileId: ports.profileId, files: loc => ports.files(loc, policy) }, location)
}

// Called inside lifecycle's deletion fence. Never re-enter the coordinator.
export function createMemoryCleanup(ports) {
  return async ({ groupId, canonical, revision }) => {
    try {
      const path = memoryPath(groupId)
      const row = await ports.store.transaction(tx => tx.get('lifecycle.groups', groupId))
      const record = row?.record
      check(row?.tombstone && row.revision === revision && record.revision === revision &&
        record.profileId === ports.profileId && record.groupId === groupId &&
        record.state === 'deleted' && sameLocation(record.canonical, canonical))
      await verifyFiles(ports, record, await ports.key())
      const target = await memoryScope(ports, record, 'cleanup')
      const bytes = await readBytes(target, path)
      if (bytes === null) return true
      if (row.cleanup !== 'pending') return false
      return await target.removeAtomic(path, digest(bytes)) === true &&
        await readBytes(target, path) === null
    } catch {
      return false
    }
  }
}
