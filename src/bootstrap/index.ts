import { assemble, type BootstrapContext } from './assemble.js'
import { runtimeServices } from '../host/runtime/index.js'
import { initialize } from '../host/integration/index.js'

export const inject = [...runtimeServices,'sessionController','workingDirectory','fs','tools','webServer']

export async function apply(ctx: BootstrapContext & Parameters<typeof initialize>[0]) {
  await assemble(ctx,[initialize])
}
