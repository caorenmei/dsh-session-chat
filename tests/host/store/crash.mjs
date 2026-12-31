import { openStore } from '../../../src/host/store/index.js'
import { writeSync } from 'node:fs'
import assert from 'node:assert/strict'

const [, , dir, mode] = process.argv
if (mode === 'contend') {
  assert.throws(() => openStore(dir), /locked|busy/)
  process.exit(0)
}
const store = openStore(dir)
function crash() {
  writeSync(1, 'kill:' + mode)
  process.kill(process.pid, 'SIGKILL')
  // A normal return must never count as a successful crash probe.
  setInterval(() => {}, 1000)
}
await store.transaction(tx => {
  tx.put('state', 'id', mode)
  tx.appendAudit(mode)
  if (mode === 'abort') crash()
  if (mode === 'spill') {
    const block = 'x'.repeat(65536)
    for (let i = 0; i < 160; i++) tx.insert('spill', String(i), block)
    crash()
  }
})
crash()
