export interface OwnedHandle {
  agent: { id: string }
  dispose(): void | Promise<void>
}

interface SessionOptions { sessionId: string; preset: string }
export interface RuntimePort {
  live(id: string): OwnedHandle['agent'] | undefined
  read(id: string): Promise<'missing' | 'present'>
  createOwnedAdmin(options: SessionOptions & { cwd: string }): Promise<OwnedHandle>
  resumeOwnedAdmin(options: SessionOptions): Promise<OwnedHandle>
  disposeOwned(handle: OwnedHandle): void | Promise<void>
  permanentlyDelete(id: string): Promise<string[]>
}

export const runtimeServices = Object.freeze([
  'agents', 'agentPresets', 'agentDefaultModel', 'workspaceRegistry', 'sessionQuery'
])

// Inject the public @deepseek-ai/dsh-agent export from the Host's own runtime.
export function createDshPort(ctx, installModelSelection: (agentCtx: unknown) => void): Readonly<RuntimePort> {
  if (typeof installModelSelection !== 'function') throw new TypeError('Missing installModelSelection')
  const { agents, agentPresets, agentDefaultModel, workspaceRegistry, sessionQuery } = ctx

  async function options(preset = 'standard') {
    if (preset !== 'standard' || (await agentPresets.resolve(preset))?.id !== preset) {
      throw new Error('Standard agent preset unavailable')
    }
    const { provider, model, reasoningEffort } = agentDefaultModel.currentSelection()
    return {
      agentOptions: { provider, model, reasoningEffort },
      async setup(agentCtx) {
        installModelSelection(agentCtx)
        await agentPresets.mount(agentCtx, preset)
      }
    }
  }

  function checkCold(id: string) {
    if (agents.get(id) !== undefined) {
      throw Object.assign(new Error('Live session'), { name: 'SessionAlreadyOwnedError' })
    }
  }

  return Object.freeze<RuntimePort>({
    live: id => agents.get(id),
    async read(id) {
      let result
      try {
        result = await sessionQuery.readSession(id)
      } catch (error) {
        if (error?.name === 'SessionQueryError' && error.code === 'SESSION_QUERY_SESSION_NOT_FOUND' &&
            error.message === `session "${id}" not found`) return 'missing'
        throw error
      }
      const session = result?.session
      if (session?.id !== id || session.agentPreset !== 'standard') throw new Error('Unexpected session header')
      return 'present'
    },
    async createOwnedAdmin({ sessionId, cwd, preset }) {
      const config = await options(preset)
      checkCold(sessionId)
      return agents.create({ ...config, sessionId, meta: { cwd, agentPreset: 'standard' } })
    },
    async resumeOwnedAdmin({ sessionId, preset }) {
      const config = await options(preset)
      checkCold(sessionId)
      return agents.resume({ ...config, resumeSessionId: sessionId })
    },
    disposeOwned: handle => handle.dispose(),
    permanentlyDelete(id) {
      checkCold(id)
      return workspaceRegistry.deleteSession(id)
    }
  })
}
