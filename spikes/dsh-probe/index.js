// Isolated-profile probe. It is not product code.
// Verifies session creation with a preassigned id, prompt-request dedupe in
// queue mode, permanent deletion, and post-delete convergence signals.
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const inject = ['sessionController', 'workspaceRegistry', 'sessionQuery', 'agents', 'agentPresets']

const marker = 'dsh-feasibility-probe-notification'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function summariseEvent(event) {
  const data = event?.data
  const messages = Array.isArray(data?.inserted)
    ? data.inserted
    : (Array.isArray(data?.messages) ? data.messages : (data === undefined ? [] : [data]))
  const rpcIds = messages.map((message) => message?.source?.rpcId).filter(Boolean)
  return {
    type: event?.type,
    seq: event?.seq,
    dataKeys: data === null || typeof data !== 'object' ? [] : Object.keys(data),
    sourceKinds: messages.map((message) => message?.source?.kind).filter(Boolean),
    rpcIds,
    hasMarker: JSON.stringify(data ?? {}).includes(marker),
    snippet: JSON.stringify(data ?? {}).slice(0, 320),
  }
}

export function apply(ctx) {
  const resultPath = process.env.DSH_PROBE_RESULT
  if (!resultPath) return
  const workDirectory = process.env.DSH_PROBE_CWD
  void (async () => {
    const result = {
      startedAt: new Date().toISOString(),
      steps: {},
      sessionId: 'session-' + randomUUID(),
    }
    const flush = async () => {
      await mkdir(dirname(resultPath), { recursive: true })
      await writeFile(resultPath, JSON.stringify(result, null, 2), 'utf8')
    }
    try {
      const deletions = []
      ctx.on('workspace/session-deleted', (request) => {
        deletions.push({
          at: new Date().toISOString(),
          rootSessionId: request?.rootSessionId,
          sessionIds: request?.sessionIds,
        })
        result.steps.deleteEvent = deletions
      }, { global: true })

      await sleep(250)
      if (process.env.DSH_PROBE_DELETE_SESSION) {
        const target = process.env.DSH_PROBE_DELETE_SESSION
        result.sessionId = target
        result.steps.beforeDeleteListed = (await ctx.sessionQuery.listSessions())
          .some((record) => (record.sessionId ?? record.id) === target)
        try {
          result.steps.coldDelete = {
            deleted: await ctx.workspaceRegistry.deleteSession(target),
          }
        } catch (error) {
          result.steps.coldDelete = {
            name: error?.name,
            message: String(error?.message ?? error),
          }
        }
        await sleep(150)
        result.steps.afterDeleteListed = (await ctx.sessionQuery.listSessions())
          .some((record) => (record.sessionId ?? record.id) === target)
        result.steps.deleteEvent = deletions
        return
      }
      await mkdir(workDirectory, { recursive: true })
      let ownedHandle
      let created
      if (process.env.DSH_PROBE_OWNED === '1') {
        const presets = ctx.get('agentPresets')
        const defaults = ctx.get('agentDefaultModel')
        const filesystem = ctx.get('fs')
        const preset = await presets.resolve(undefined)
        const agentModulePath = resolve(process.env.DSH_INSTALL_DIR, '..', 'dsh-agent', 'lib', 'index.js')
        const { installModelSelection } = await import(pathToFileURL(agentModulePath).href)
        const canonicalCwd = filesystem === undefined
          ? workDirectory
          : filesystem.processPath(await filesystem.resolve(workDirectory))
        const selection = defaults.currentSelection()
        ownedHandle = await ctx.agents.create({
          sessionId: result.sessionId,
          agentOptions: {
            provider: selection.provider,
            model: selection.model,
            ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
          },
          meta: {
            cwd: canonicalCwd,
            ...(preset.id === undefined ? {} : { agentPreset: preset.id }),
          },
          setup: async (agentCtx, agent) => {
            installModelSelection(agentCtx)
            await presets.mount(agentCtx, preset.id)
          },
        })
        created = { sessionId: ownedHandle.agent.id, agentPreset: preset.id }
        result.steps.owned = {
          presetMounted: preset.id,
          liveViaAgents: ctx.agents.get(result.sessionId) !== undefined,
          handleHasDispose: typeof ownedHandle.dispose === 'function',
        }
      } else {
        created = await ctx.sessionController.create({
          sessionId: result.sessionId,
          cwd: workDirectory,
        })
      }
      result.steps.create = created
      result.steps.createdWithRequestedId = created.sessionId === result.sessionId
      await flush()

      const requestId = 'probe-request-' + randomUUID()
      const request = {
        sessionId: result.sessionId,
        requestId,
        mode: 'queue',
        content: [{ type: 'text', text: `${marker}. Please take no action.` }],
      }
      result.steps.promptRequest = { type: 'prompt', requestId }
      const first = await ctx.sessionController.prompt(request, new AbortController().signal)
      const second = await ctx.sessionController.prompt(request, new AbortController().signal)
      result.steps.prompt = { first, second }
      await flush()

      let events = []
      for (let attempt = 0; attempt < 20; attempt++) {
        await sleep(150)
        const snapshot = await ctx.sessionQuery.readSession(result.sessionId)
        result.steps.snapshotKeys = Object.keys(snapshot ?? {})
        events = snapshot?.events ?? snapshot?.records ?? snapshot?.log?.events ?? []
        if (events.some((event) => event?.type === 'user/message')) break
      }
      result.steps.events = events.map(summariseEvent)
      const requestCarriers = events.filter((event) => {
        const items = JSON.stringify(event?.data ?? {})
        return event?.type === 'user/message' && items.includes(requestId)
          || event?.type === 'agent/inbox/spliced' && items.includes(requestId)
      })
      result.steps.requestIdCarrierCount = requestCarriers.length
      result.steps.requestIdCarriers = requestCarriers.map(summariseEvent)
      const messageIds = new Set()
      for (const event of requestCarriers) {
        const data = event?.data
        const items = Array.isArray(data?.inserted) ? data.inserted : (data?.id === undefined ? [] : [data])
        for (const item of items) {
          if (item?.source?.rpcId === requestId && item?.id !== undefined) messageIds.add(item.id)
        }
      }
      result.steps.requestIdMessageIds = [...messageIds]
      await flush()

      await sleep(500)
      if (ownedHandle !== undefined) {
        await ownedHandle.dispose()
        ownedHandle = undefined
        result.steps.disposedOwnedHandle = ctx.agents.get(result.sessionId) === undefined
        await sleep(100)
      }
      let deleted
      let deleteError
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          deleted = await ctx.workspaceRegistry.deleteSession(result.sessionId)
          deleteError = undefined
          break
        } catch (error) {
          deleteError = { name: error?.name, message: String(error?.message ?? error) }
          await sleep(400)
        }
      }
      result.steps.delete = { deleted, deleteError }
      await sleep(100)
      result.steps.afterDeleteListed = (await ctx.sessionQuery.listSessions())
        .some((record) => (record.sessionId ?? record.id) === result.sessionId)
      if (deleted === undefined) {
        try {
          await ctx.workspaceRegistry.archiveSession(result.sessionId, { stopActivity: true })
          result.steps.archive = { ok: true }
          await sleep(500)
          deleted = await ctx.workspaceRegistry.deleteSession(result.sessionId)
          result.steps.deleteAfterArchive = { deleted }
        } catch (error) {
          result.steps.deleteAfterArchive = {
            name: error?.name,
            message: String(error?.message ?? error),
          }
        }
      }
      await flush()
    } catch (error) {
      result.error = {
        name: error?.name,
        message: String(error?.message ?? error),
        stack: String(error?.stack ?? '').slice(0, 2000),
      }
      await flush().catch(() => {})
    } finally {
      result.finishedAt = new Date().toISOString()
      await flush().catch(() => {})
    }
  })()
}
