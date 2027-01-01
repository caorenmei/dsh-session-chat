// Each initializer owns its resources through ctx.effect. Await all startup
// work before reporting bootstrap readiness, including after a reload.
export interface BootstrapContext {
  effect(setup: () => () => void): unknown
  agentPresets: { resolve(name: string): Promise<{ id: string } | undefined> }
}

export interface Bootstrap {
  readonly phase: 'starting' | 'ready' | 'failed' | 'disposed'
  readonly signal: AbortSignal
  stop(): void
  resolveStandardPreset(): Promise<{ id: string }>
}

type Initializer<C> = (ctx: C, bootstrap: Bootstrap) => void | Promise<unknown>

export async function assemble<C extends BootstrapContext>(ctx: C, initializers: readonly Initializer<C>[]) {
  const controller = new AbortController()
  let phase: Bootstrap['phase'] = 'starting'
  const bootstrap: Bootstrap = Object.freeze({
    get phase() { return phase },
    signal: controller.signal,
    stop() { controller.abort() },
    // The registry can be injected before the standard preset is registered.
    async resolveStandardPreset() {
      controller.signal.throwIfAborted()
      const preset = await ctx.agentPresets.resolve('standard')
      controller.signal.throwIfAborted()
      if (preset?.id !== 'standard') throw new Error('Standard agent preset unavailable')
      return preset
    },
  })
  ctx.effect(() => () => {
    phase = 'disposed'
    controller.abort()
    console.info('@dsh-groups/plugin host disposed')
  })
  try {
    for (const initialize of initializers) {
      bootstrap.signal.throwIfAborted()
      await initialize(ctx, bootstrap)
    }
    bootstrap.signal.throwIfAborted()
    phase = 'ready'
    console.info('@dsh-groups/plugin host bootstrap ready')
    return bootstrap
  } catch (error) {
    if (!bootstrap.signal.aborted) {
      phase = 'failed'
      controller.abort()
    }
    throw error
  }
}
