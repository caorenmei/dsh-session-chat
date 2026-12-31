import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { openStore } from '../../../src/host/store/index.js'

const tmp = resolve(import.meta.dirname, '../../../.tmp')
mkdirSync(tmp, { recursive: true })
const scratch = () => mkdtempSync(join(tmp, 'v04-m22-'))
const file = dir => join(dir, 'store/host.sqlite')
const request = { sender: { kind: 'owner' }, requestId: 'r' }
const receipt = { key: request, contentDigest: 'd', committed: { kind: 'message', messageId: 'm' } }
const content = { operation: 'send', args: { text: '你好' } }
const probe = (dir, mode) => spawnSync(process.execPath,
  [join(import.meta.dirname, 'crash.mjs'), dir, mode],
  { encoding: 'utf8', timeout: 20000, windowsHide: true })

test('runtime and SQLite', t => {
  const db = new DatabaseSync(':memory:')
  t.diagnostic(`Node ${process.version}, Electron ${process.versions.electron ?? '-'}, SQLite ${db.prepare('SELECT sqlite_version() v').get().v}`)
  db.close()
})

test('FIFO read-modify-write, drain close, reopen, audit cursor and record isolation', async () => {
  const dir = scratch()
  assert.throws(() => openStore('.'), /Absolute/)
  const s = openStore(dir)
  const jobs = Array.from({ length: 50 }, (_, i) => s.transaction(tx => {
    const next = (tx.get('a', 'x') ?? 0) + 1
    tx.put('a', 'x', next)
    tx.put('b', 'x', { i })
    return tx.appendAudit(next)
  }))
  const close = s.close()
  assert.equal(close, s.close())
  await assert.rejects(s.transaction(() => {}), /closed/)
  assert.deepEqual(await Promise.all(jobs), jobs.map((_, i) => i + 1))
  await close
  const reopened = openStore(dir)
  await reopened.transaction(tx => {
    assert.equal(tx.get('a', 'x'), 50)
    assert.deepEqual(tx.scan('b'), [{ id: 'x', value: { i: 49 } }])
    assert.deepEqual(tx.audit(48, 1), [{ seq: 49, value: 49 }])
    assert.equal(tx.delete('a', 'x'), true)
    assert.equal(tx.delete('a', 'x'), false)
  })
  await reopened.close()
})

test('rollback on validation, swallowed constraint and async callbacks, revoke tx', async () => {
  const s = openStore(scratch())
  let escaped
  await assert.rejects(s.transaction(tx => {
    escaped = tx
    tx.insert('a', 'x', 1)
    tx.appendAudit('event')
    throw Error('invalid batch')
  }), /invalid batch/)
  assert.throws(() => escaped.get('a', 'x'), /Inactive/)
  await assert.rejects(s.transaction(tx => {
    tx.insert('a', 'x', 2)
    assert.throws(() => tx.insert('a', 'x', 3), /UNIQUE/)
  }), /aborted/)
  await assert.rejects(s.transaction(async tx => tx.insert('a', 'x', 4)), /synchronous/)
  await assert.rejects(s.transaction(tx => tx.put('a', 'x', { bad: NaN })), /JSON/)
  await assert.rejects(s.transaction(tx => tx.put('a', 'x\0', 1)), /key/)
  await s.transaction(tx => {
    assert.deepEqual(tx.scan('a'), [])
    assert.deepEqual(tx.audit(), [])
  })
  await s.close()
})

test('unique sender/request across operations and unique committed object, original retained', async () => {
  const dir = scratch()
  const s = openStore(dir)
  await s.transaction(tx => tx.insertReceipt(receipt, content))
  const session = { ...request, sender: { kind: 'session', sessionId: 'owner' } }
  for (const other of [
    { ...receipt, committed: { kind: 'retry', deliveryId: 'y' } },
    { ...receipt, key: session },
  ]) await assert.rejects(s.transaction(tx => {
    tx.put('outbox', 'y', true)
    tx.insertReceipt(other, content)
  }), /UNIQUE/)
  await s.transaction(tx => tx.insertReceipt({ ...receipt, key: session,
    committed: { kind: 'dispatch', batchId: 'm' } }, content))
  await s.close()
  const next = openStore(dir)
  await next.transaction(tx => {
    assert.deepEqual(tx.receipt(request), { receipt, content })
    assert.equal(tx.get('outbox', 'y'), undefined)
  })
  await next.close()
})

test('exclusive ownership survives contention and releases on close', async () => {
  const dir = scratch()
  const s = openStore(dir)
  assert.throws(() => openStore(dir), /locked|busy/)
  await s.transaction(tx => tx.appendAudit('ok'))
  assert.throws(() => openStore(dir), /locked|busy/)
  const child = probe(dir, 'contend')
  assert.equal(child.status, 0, child.stderr)
  await s.close()
  await openStore(dir).close()
})

async function fixture() {
  const dir = scratch()
  const s = openStore(dir)
  await s.transaction(tx => {
    tx.put('state', 'id', 'original')
    tx.insertReceipt(receipt, content)
  })
  await s.close()
  return dir
}

function edit(dir, sql) {
  const db = new DatabaseSync(file(dir))
  try { db.exec(sql) } finally { db.close() }
}

test('append-only audit and immutable receipts enforced by SQLite', async () => {
  const dir = await fixture()
  edit(dir, "INSERT INTO audit(value) VALUES('1')")
  for (const table of ['audit', 'receipts']) {
    assert.throws(() => edit(dir, `UPDATE ${table} SET value='2'`), /immutable/)
    assert.throws(() => edit(dir, `DELETE FROM ${table}`), /immutable/)
  }
})

for (const conflict of [false, true]) test('v1 verified backup, ' +
  (conflict ? 'failed upgrade preserves v1' : 'atomic upgrade once'), async () => {
  const dir = await fixture()
  edit(dir, `DROP INDEX one_receipt; DROP TRIGGER no_DELETE_receipts;
    DROP TRIGGER no_UPDATE_receipts; UPDATE meta SET version=1; PRAGMA user_version=1;` +
    (conflict ? "INSERT INTO receipts SELECT sender,'duplicate',kind,target,value FROM receipts" : ''))
  const original = readFileSync(file(dir))
  if (conflict) {
    assert.throws(() => openStore(dir), /UNIQUE/)
    assert.deepEqual(readFileSync(file(dir)), original)
  } else {
    for (let i = 0; i < 2; i++) {
      const s = openStore(dir)
      assert.equal(s.version, 2)
      await s.transaction(tx => assert.deepEqual(tx.receipt(request), { receipt, content }))
      await s.close()
    }
  }
  const backups = readdirSync(join(dir, 'store')).filter(name => name.startsWith('before-v1-'))
  assert.equal(backups.length, 1)
  const db = new DatabaseSync(join(dir, 'store', backups[0]), { readOnly: true })
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1)
  assert.equal(db.prepare('SELECT count(*) n FROM receipts').get().n, conflict ? 2 : 1)
  db.close()
})

test('refuse future versions, inconsistent markers, schema drift and corrupt files', async () => {
  for (const sql of ['PRAGMA user_version=99', 'UPDATE meta SET version=1', 'DROP TRIGGER no_DELETE_audit']) {
    const dir = await fixture()
    edit(dir, sql)
    const before = readFileSync(file(dir))
    assert.throws(() => openStore(dir), /schema|version/)
    assert.deepEqual(readFileSync(file(dir)), before)
  }
  for (const [suffix, size] of [['', 0], ['', 4096], ['-journal', 12], ['-journal', 1024]]) {
    const dir = await fixture()
    const path = file(dir) + suffix
    writeFileSync(path, Buffer.alloc(size, 42))
    assert.throws(() => openStore(dir))
    assert.deepEqual(readFileSync(path), Buffer.alloc(size, 42))
  }
})

test('damaged synced journal record fails before playback', async () => {
  const dir = await fixture()
  assert.equal(probe(dir, 'spill').stdout, 'kill:spill')
  const path = file(dir) + '-journal'
  const bytes = readFileSync(path)
  const checksum = bytes.readUInt32BE(20) + 4 + bytes.readUInt32BE(24)
  bytes[checksum] ^= 1
  writeFileSync(path, bytes)
  assert.throws(() => openStore(dir), /Invalid journal record/)
  assert.deepEqual(readFileSync(path), bytes)
})

for (const mode of ['commit', 'abort', 'spill']) test('hard exit ' + mode, async t => {
  const dir = await fixture()
  const initial = statSync(file(dir)).size
  const child = probe(dir, mode)
  assert.ifError(child.error)
  assert.equal(child.stdout, 'kill:' + mode)
  t.diagnostic(`exit=${child.status} signal=${child.signal} bytes=${initial}->${statSync(file(dir)).size} journal=${statSync(file(dir) + '-journal').size}`)
  assert.ok(child.signal === 'SIGKILL' || (process.platform === 'win32' && child.status === 1),
    child.stderr)
  assert.doesNotMatch(child.stderr, /Error:/)
  if (mode === 'spill') assert.ok(statSync(file(dir)).size > initial)
  const s = openStore(dir)
  await s.transaction(tx => {
    assert.equal(tx.get('state', 'id'), mode === 'commit' ? mode : 'original')
    assert.deepEqual(tx.audit(), mode === 'commit' ? [{ seq: 1, value: mode }] : [])
    assert.deepEqual(tx.scan('spill'), [])
  })
  await s.close()
})
