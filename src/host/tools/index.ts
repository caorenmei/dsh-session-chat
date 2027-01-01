import { is, tools } from '../../../packages/contracts/index.js'
import type { GroupId, SessionCaller, SelfCheckOutput } from '../../../packages/contracts/index.js'
import { createIdentity } from '../identity/index.js'
import { associations, runtime } from '../access/associations.js'

const name = 'group_self_check'
const [input, output] = tools[name]
const failure = (code: string) => ({ ok: false as const, code })

// Reuse the exact M2.3 profile, caller, resolver and scope capabilities.
// A directory name alone must never probe another group's record or tombstone.
export function sessionPorts(ports) {
  const service = createIdentity(ports)
  const discoveryOnly = createIdentity({ ...ports, store: { read: () => null } })
  async function caller(exec): Promise<SessionCaller | undefined> {
    const sessionId = await ports.caller(exec)
    if (!is('SessionId', sessionId) || exec?.agent?.session?.id !== sessionId) return
    let fact
    try {
      fact = await ports.resolve(sessionId, exec)
    } catch {
      throw Error('UNVERIFIED')
    }
    if (fact?.owned !== true || fact.profileId !== ports.profileId || fact.sessionId !== sessionId ||
      !['live', 'archived'].includes(fact.status)) return
    if (!is('Locator', fact.location)) throw Error('UNVERIFIED')
    return { kind: 'session', sessionId, location: fact.location }
  }
  return {
    caller,
    identity: {
      discover: exec => service.discover(exec),
      async query(exec, groupId: GroupId) {
        const actor = await caller(exec)
        if (!actor) throw Error('UNVERIFIED')
        const { sessionId, location } = actor
        const ids = await ports.store.associated(sessionId, location)
        if (!Array.isArray(ids)) throw Error('UNVERIFIED')
        const source = ids.includes(groupId) ? service : discoveryOnly
        return source.query(exec, groupId)
      },
    },
  }
}

export function selfCheck(ports) {
  return async (args: unknown, exec): Promise<SelfCheckOutput | ReturnType<typeof failure>> => {
    if (!is(input, args)) return failure('INVALID_INPUT')
    const snapshot = structuredClone(args)
    const caller = await runtime(ports, exec)
    if ('code' in caller) return failure(caller.code)
    if (!is('ToolInvocation', { name, caller, args: snapshot })) return failure('CALLER_UNAVAILABLE')
    const result = await associations(ports, exec, caller, snapshot.groupId)
    return is(output, result) ? result : failure('UNVERIFIED')
  }
}

export function registerSelfCheck(registry, defineTool, ports) {
  const check = selfCheck(ports)
  return registry.register(defineTool({
    name, host: 'independent', description: 'Check your own group identity without making changes.',
    parameters: { groupId: { type: 'string', description: 'Optional associated group ID' } },
    output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
    async execute(args, exec) { return JSON.stringify(await check(args, exec)) },
  }))
}
