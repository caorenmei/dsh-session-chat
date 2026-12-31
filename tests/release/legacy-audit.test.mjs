import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

const tool = new URL('../../tools/release/legacy-audit.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

function store(rows) {
  const dir = mkdtempSync(join(tmpdir(), 'groups-legacy-audit-'))
  const file = join(dir, 'host.sqlite')
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE records(bucket TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL)')
  const put = db.prepare('INSERT INTO records VALUES(?,?,?)')
  for (const [bucket, id, value] of rows) put.run(bucket, id, JSON.stringify(value))
  db.close()
  return { dir, file }
}
function run(file) {
  return spawnSync(process.execPath, [tool, file, '--json'], { encoding: 'utf8' })
}
function cleanup(dir) { rmSync(dir, { recursive: true, force: true }) }

test('reports unfinished claims held by one session across two groups', () => {
  const { dir, file } = store([
    ['messaging.claims', 'd1', { claimId: 'c1', key: { deliveryId: 'd1', recipient: { sessionId: 'a' } } }],
    ['messaging.claims', 'd2', { claimId: 'c2', key: { deliveryId: 'd2', recipient: { sessionId: 'a' } } }],
    ['messaging.inbox', 'd1', { groupId: 'g', chainId: 'x', status: 'claimed' }],
    ['messaging.inbox', 'd2', { groupId: 'h', chainId: 'y', status: 'claimed' }],
  ])
  try {
    const result = run(file)
    assert.equal(result.status, 2, result.stderr)
    const report = JSON.parse(result.stdout)
    assert.equal(report.conflicts.length, 1)
    assert.equal(report.conflicts[0].sessionId, 'a')
    assert.deepEqual(report.conflicts[0].claims.map(c => c.groupId), ['g', 'h'])
  } finally { cleanup(dir) }
})

test('finished claims are not reported as conflicts', () => {
  const { dir, file } = store([
    ['messaging.claims', 'd1', { claimId: 'c1', key: { deliveryId: 'd1', recipient: { sessionId: 'a' } } }],
    ['messaging.claims', 'd2', { claimId: 'c2', key: { deliveryId: 'd2', recipient: { sessionId: 'a' } } }],
    ['messaging.inbox', 'd1', { groupId: 'g', chainId: 'x', status: 'claimed' }],
    ['messaging.inbox', 'd2', { groupId: 'h', chainId: 'y', status: 'claimed' }],
    ['messaging.results', 'c1', { claimId: 'c1', status: 'succeeded' }],
  ])
  try {
    const result = run(file)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).conflicts.length, 0)
  } finally { cleanup(dir) }
})

test('missing store file fails instead of reporting clean data', () => {
  const result = run(join(tmpdir(), 'missing-' + Date.now() + '.sqlite'))
  assert.notEqual(result.status, 0)
})
