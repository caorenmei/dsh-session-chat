import { assemble } from './assemble.js'

export const inject = ['agentPresets']

export async function apply(ctx) {
  await assemble(ctx, [])
}
