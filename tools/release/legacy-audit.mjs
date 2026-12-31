// Read-only audit for overlapping durable message claims in an old groups-v04 store.
// Usage: node tools/release/legacy-audit.mjs <stopped-copy/host.sqlite> [--json]
// It reports only; it never opens the database writable and never repairs stores.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

const file = process.argv[2]
const json = process.argv.includes('--json')
if (!file) {
  console.error('usage: node tools/release/legacy-audit.mjs <stopped-copy/host.sqlite> [--json]')
  process.exit(64)
}

const db = new DatabaseSync(file, { readOnly: true })
try {
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='records'").get()
  assert.ok(table, 'not a groups store: records table missing')
  const rows = db.prepare("SELECT bucket,id,value FROM records WHERE bucket IN ('messaging.claims','messaging.inbox','messaging.results')").all()
  const claims = []
  const inbox = new Map()
  const finished = new Set()
  for (const row of rows) {
    const value = JSON.parse(row.value)
    if (row.bucket === 'messaging.claims') claims.push({ deliveryId: row.id, value })
    else if (row.bucket === 'messaging.inbox') inbox.set(row.id, value)
    else finished.add(row.id)
  }
  const active = claims.filter(c => !finished.has(c.value.claimId))
  const bySession = new Map()
  for (const c of active) {
    const sessionId = c.value.key?.recipient?.sessionId
    const item = inbox.get(c.deliveryId)
    assert.ok(sessionId && item, `incomplete claim record ${c.deliveryId}`)
    const row = { claimId: c.value.claimId, deliveryId: c.deliveryId, groupId: item.groupId,
      chainId: item.chainId, status: item.status, sessionId }
    const list = bySession.get(sessionId) ?? []
    list.push(row)
    bySession.set(sessionId, list)
  }
  const conflicts = [...bySession.entries()]
    .filter(([, list]) => list.length > 1)
    .map(([sessionId, claims]) => ({ sessionId, claims }))
  const report = { store: file, claims: active.length, conflicts }
  if (json) console.log(JSON.stringify(report, null, 2))
  else {
    console.log(`active claims: ${active.length}; conflicting sessions: ${conflicts.length}`)
    for (const conflict of conflicts) {
      console.log(`session ${conflict.sessionId}: ${conflict.claims.length} unfinished claims`)
      for (const c of conflict.claims) console.log(`  group=${c.groupId} delivery=${c.deliveryId} claim=${c.claimId} chain=${c.chainId} status=${c.status}`)
    }
  }
  process.exitCode = conflicts.length > 0 ? 2 : 0
} finally {
  db.close()
}
