// Measures whether the Web carrier can answer while an async plugin apply is
// still pending. Isolated-profile probe only; never runs without the env flag.
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export const inject = ['agents', 'agentPresets', 'sessionController', 'workspaceRegistry']

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function apply() {
  const resultPath = process.env.DSH_STARTUP_RESULT
  if (!resultPath) return
  const delay = Number(process.env.DSH_STARTUP_DELAY_MS ?? '5000')
  const flush = async (value) => {
    await mkdir(dirname(resultPath), { recursive: true })
    await writeFile(resultPath, JSON.stringify(value, null, 2), 'utf8')
  }
  const state = {
    applyStartedAt: new Date().toISOString(),
    delayMs: delay,
    applyFinishedAt: null,
  }
  await flush(state)
  await sleep(delay)
  state.applyFinishedAt = new Date().toISOString()
  await flush(state)
}
