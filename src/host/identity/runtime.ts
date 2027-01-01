import { realpathSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { is, sameLocation } from '../../../packages/contracts/index.js'
import { check, digest } from './keys.js'
import type { Locator } from '../../../packages/contracts/index.js'

type SessionFact = { profileId: string; sessionId: string; owned: true } & (
  | { status: 'absent' }
  | { status: 'live' | 'archived'; location: Locator }
)

// Only for an explicitly selected native host with stable device and file IDs.
export function nativeLocation(executionHostId: string, cwd: string): Locator {
  check(is('Identifier', executionHostId) && isAbsolute(cwd), 'unreachable')
  const path = realpathSync.native(cwd)
  const stat = statSync(path, { bigint: true })
  check(stat.isDirectory() && stat.ino !== 0n, 'unreachable')
  const directoryId = digest(JSON.stringify([path, String(stat.dev), String(stat.ino)]))
  return { executionHostId, directoryId }
}

// Bind to one running profile. The resolver must independently check ownership,
// current execution host (including exec.host), standard preset and live cwd.
export function dshCaller(ctx, baseUrl) {
  check(typeof baseUrl === 'string' && baseUrl.length, 'session_unknown')
  return exec => {
    const agent = exec?.agent
    const id = agent?.session?.id
    check(ctx.baseUrl === baseUrl && is('SessionId', id) && ctx.agents.get(id) === agent &&
      ctx.workspaceRegistry.resolveBySession(id)?.id, 'session_unknown')
    return id
  }
}

// Ownership and absence must come from the profile's durable session registry.
// A missing Agent (e.g. unloaded session) cannot establish permanent absence.
export function dshResolver(ctx, { profileId, baseUrl, inspect, locate }) {
  const identify = dshCaller(ctx, baseUrl)
  return async (sessionId: string, exec?): Promise<SessionFact> => {
    check(ctx.baseUrl === baseUrl && (!exec || identify(exec) === sessionId), 'session_unknown')
    const status = await inspect(sessionId)
    check(ctx.baseUrl === baseUrl && status?.profileId === profileId &&
      status.sessionId === sessionId && status.owned === true, 'session_unknown')
    const fact = { profileId, sessionId, owned: true, status: status.status } as const
    if (status.status === 'absent') {
      check(!exec && !ctx.agents.get(sessionId), 'session_unknown')
      return fact
    }
    const agent = ctx.agents.get(sessionId)
    check(identify({ agent }) === sessionId && status.agentPreset === 'standard' &&
      (!exec || exec.agent === agent), 'session_unknown')
    const { session } = agent
    const wd = ctx.workingDirectory
    const host = wd.host(session)
    const cwd = wd.get(session)
    check(typeof cwd === 'string' && cwd.length > 0, 'unreachable')
    // Only the version-specific adapter can attest local selection, compare
    // transport handles and map remote aliases to stable directory identities.
    const location = await locate({ session, host, cwd, exec })
    check(is('Locator', location) && identify({ agent }) === sessionId &&
      agent.session === session && wd.host(session) === host && wd.get(session) === cwd,
      'location_mismatch')
    return { ...fact, location }
  }
}

export async function resolveSession(ports, sessionId: string, exec?: unknown) {
  check(is('SessionId', sessionId), 'session_unknown')
  const fact = await ports.resolve(sessionId, exec)
  check(fact?.profileId === ports.profileId && fact.sessionId === sessionId &&
    fact.owned === true && ['live', 'archived', 'absent'].includes(fact.status), 'session_unknown')
  if (fact.status !== 'absent') check(is('Locator', fact.location), 'unreachable')
  return structuredClone(fact)
}

export async function caller(ports, exec) {
  const id = await ports.caller(exec)
  const fact = await resolveSession(ports, id, exec)
  check(fact.status !== 'absent', 'session_unknown')
  return fact
}

export async function scope(ports, location: Locator) {
  check(is('Locator', location), 'unreachable')
  const target = await ports.files(location)
  check(target?.profileId === ports.profileId && sameLocation(target.location, location),
    'location_mismatch')
  return target
}
