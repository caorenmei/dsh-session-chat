import { isDeepStrictEqual as equal } from 'node:util'
import { is } from '../../../packages/contracts/index.js'
import type { Association, RuntimeCaller } from '../../../packages/contracts/index.js'

// Host supplies one profile-bound caller and IdentityService for this execution.
export async function runtime(ports, exec) {
  try {
    const actor = structuredClone(await ports.caller(exec))
    if (is('RuntimeCaller', actor) && (actor.kind === 'owner' ||
      actor.sessionId === exec?.agent?.session?.id)) return actor
  } catch (error) {
    if (error?.message === 'UNVERIFIED') return { code: 'UNVERIFIED' }
  }
  return { code: 'CALLER_UNAVAILABLE' }
}

export async function associations(ports, exec, actor: RuntimeCaller, groupId?: string) {
  const failure = (code: string) => ({ ok: false as const, code })
  if (actor?.kind !== 'session') return failure('CALLER_UNAVAILABLE')
  try {
    const ids = await ports.identity.discover(exec)
    if (!Array.isArray(ids) || !Array.from(ids).every(id => is('GroupId', id)))
      return failure('UNVERIFIED')
    const selected = new Set(ids)
    if (groupId !== undefined && !selected.has(groupId)) return failure('FORBIDDEN')
    const value: Association[] = []
    for (const id of groupId === undefined ? selected : [groupId]) {
      const identity = structuredClone(await ports.identity.query(exec, id))
      if (!is('Identity', identity)) return failure('UNVERIFIED')
      value.push({ groupId: id, identity })
    }
    if (!equal(actor, await runtime(ports, exec))) return failure('CALLER_UNAVAILABLE')
    return { ok: true as const, value }
  } catch {
    return failure('UNVERIFIED')
  }
}
