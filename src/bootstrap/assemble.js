// Each initializer owns its resources through ctx.effect. Await all startup
// work before reporting bootstrap readiness, including after a reload.
export async function assemble(ctx, initializers) {
  const controller = new AbortController()
  let phase = 'starting'
  const bootstrap = Object.freeze({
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
