// Isolated-profile probe for admin-session ownership across a DSH restart.
// It is not product code and only runs when DSH_LIFECYCLE_RESULT is set.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const inject = [
  'agents',
  'agentPresets',
  'agentDefaultModel',
  'sessionController',
  'workspaceRegistry',
  'sessionQuery',
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function setupHelpers(ctx) {
  const agentModulePath = resolve(process.env.DSH_INSTALL_DIR, '..', 'dsh-agent', 'lib', 'index.js')
  const { installModelSelection } = await import(pathToFileURL(agentModulePath).href)
  const presets = ctx.get('agentPresets')
  const defaults = ctx.get('agentDefaultModel')
  const filesystem = ctx.get('fs')
  const selection = defaults.currentSelection()
  const agentOptions = {
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
  }
  const preset = await presets.resolve(undefined)
  const setup = async (agentCtx) => {
    installModelSelection(agentCtx)
    await presets.mount(agentCtx, preset.id)
  }
  const canonical = async (cwd) => filesystem === undefined
    ? cwd
    : filesystem.processPath(await filesystem.resolve(cwd))
  return { agentOptions, sessions: presets, preset, setup, canonical }
}

async function listVisible(ctx) {
  try {
    const listed = await ctx.sessionController.list({}, new AbortController().signal)
    return listed.items.map((item) => item.sessionId)
  } catch (error) {
    return { error: String(error?.message ?? error) }
  }
}

export function apply(ctx) {
  const resultPath = process.env.DSH_LIFECYCLE_RESULT
  if (!resultPath) return
  const recordPath = process.env.DSH_LIFECYCLE_RECORD
  const stage = process.env.DSH_LIFECYCLE_STAGE
  const workDirectory = process.env.DSH_LIFECYCLE_CWD
  void (async () => {
    const result = {
      startedAt: new Date().toISOString(),
      stage,
      steps: {},
    }
    const flush = async () => {
      await mkdir(dirname(resultPath), { recursive: true })
      await writeFile(resultPath, JSON.stringify(result, null, 2), 'utf8')
    }
    try {
      await sleep(250)
      const helper = await setupHelpers(ctx)
      if (stage === 'hold') {
        await mkdir(workDirectory, { recursive: true })
        const cwd = await helper.canonical(workDirectory)
        const handles = {}
        for (const key of ['normal', 'raced']) {
          const sessionId = 'session-' + randomUUID()
          const handle = await ctx.agents.create({
            sessionId,
            agentOptions: helper.agentOptions,
            meta: { cwd, agentPreset: helper.preset.id },
            setup: helper.setup,
          })
          handles[key] = handle
          let rename
          try {
            rename = await ctx.sessionController.rename({
              sessionId,
              title: key === 'normal' ? 'Lifecycle Probe Normal' : 'Lifecycle Probe Raced',
            })
          } catch (error) {
            rename = { error: String(error?.message ?? error) }
          }
          result.steps[key] = {
            sessionId,
            live: ctx.agents.get(sessionId) !== undefined,
            hasDispose: typeof handle.dispose === 'function',
            rename,
          }
        }
        const record = {
          normal: result.steps.normal.sessionId,
          raced: result.steps.raced.sessionId,
          cwd,
          preset: helper.preset.id,
          createdAt: new Date().toISOString(),
        }
        await mkdir(dirname(recordPath), { recursive: true })
        await writeFile(recordPath, JSON.stringify(record, null, 2), 'utf8')
        result.record = record
        result.steps.visibleThroughControllerList = await listVisible(ctx)
        result.steps.visibleThroughQuery = (await ctx.sessionQuery.listSessions())
          .map((item) => item.sessionId ?? item.id)
        // Deliberately keep both handles alive for this process.
        await flush()
        return
      }

      if (stage === 'resume' && recordPath) {
        const record = JSON.parse(await readFile(recordPath, 'utf8'))
        result.record = record
        result.steps.liveBeforePlugin = {
          normal: ctx.agents.get(record.normal) !== undefined,
          raced: ctx.agents.get(record.raced) !== undefined,
        }

        // Case 1: the plugin takes ownership first after restart.
        let normalHandle
        normalHandle = await ctx.agents.resume({
          resumeSessionId: record.normal,
          agentOptions: helper.agentOptions,
          setup: helper.setup,
        })
        result.steps.normalResumedByPlugin = {
          agentId: normalHandle.agent.id,
          live: ctx.agents.get(record.normal) !== undefined,
          hasDispose: typeof normalHandle.dispose === 'function',
        }
        await sleep(100)

        // Case 2: a normal session-controller caller loads the session first.
        result.steps.racedResolveAgent = await ctx.sessionController.resolveAgent(record.raced)
          .then((found) => 'error' in found
            ? { error: found.error.code, message: String(found.error.message) }
            : { live: true, agentId: found.agent.id })
        result.steps.racedLiveAfterResolve = ctx.agents.get(record.raced) !== undefined
        result.steps.visibleAfterLoads = await listVisible(ctx)

        // The plugin can dispose only its own handle. First try deleting normal.
        await normalHandle.dispose()
        result.steps.normalDisposed = ctx.agents.get(record.normal) === undefined
        await sleep(100)
        try {
          result.steps.normalDelete = {
            deleted: await ctx.workspaceRegistry.deleteSession(record.normal),
          }
        } catch (error) {
          result.steps.normalDelete = { name: error?.name, message: String(error?.message ?? error) }
        }

        // The raced session is live but has no handle held by this plugin.
        try {
          result.steps.racedDelete = {
            deleted: await ctx.workspaceRegistry.deleteSession(record.raced),
          }
        } catch (error) {
          result.steps.racedDelete = { name: error?.name, message: String(error?.message ?? error) }
        }
      }
    } catch (error) {
      result.error = {
        name: error?.name,
        message: String(error?.message ?? error),
        stack: String(error?.stack ?? '').slice(0, 2000),
      }
    } finally {
      result.finishedAt = new Date().toISOString()
      await flush().catch(() => {})
    }
  })()
}
