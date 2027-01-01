import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, lstatSync, openSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const application = 0x44534847
const payload = 'value TEXT NOT NULL CHECK(json_valid(value))'
const immutable = (table: string) => ['UPDATE', 'DELETE'].map(action =>
  `CREATE TRIGGER no_${action}_${table} BEFORE ${action} ON ${table}
   BEGIN SELECT RAISE(ABORT, 'immutable'); END`)

// Released steps are immutable. Each prefix describes the complete expected DDL.
const steps = [
  [
    'CREATE TABLE meta (version INTEGER PRIMARY KEY CHECK(version > 0)) STRICT',
    `CREATE TABLE records (bucket TEXT NOT NULL, id TEXT NOT NULL, ${payload},
      PRIMARY KEY(bucket,id)) STRICT`,
    `CREATE TABLE audit (seq INTEGER PRIMARY KEY, ${payload}) STRICT`,
    `CREATE TABLE receipts (sender TEXT NOT NULL, request TEXT NOT NULL,
      kind TEXT NOT NULL, target TEXT NOT NULL, ${payload},
      PRIMARY KEY(sender,request)) STRICT`,
    ...immutable('audit'),
  ],
  [
    ...immutable('receipts'),
    'CREATE UNIQUE INDEX one_receipt ON receipts(kind,target)',
  ],
]
export const version = steps.length

function check(condition: unknown, reason = 'Invalid store schema'): asserts condition {
  if (!condition) throw new Error(reason)
}

function verify(db: DatabaseSync, current: number) {
  check(db.prepare('PRAGMA application_id').get()?.application_id === application)
  check(current > 0 && current <= version, 'Unsupported store version')
  const actual = db.prepare('SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL')
    .all().map(row => row.sql).sort()
  check(JSON.stringify(actual) === JSON.stringify(steps.slice(0, current).flat().sort()))
  const markers = db.prepare('SELECT version FROM meta').all()
  check(markers.length === 1 && markers[0].version === current)
  const status = db.prepare('PRAGMA integrity_check').all()
  check(status.length === 1 && status[0].integrity_check === 'ok', 'Store integrity failure')
}

// SQLite playback can stop at a bad checksum. Check synced rollback segments
// before letting SQLite consume them. SQLite alone performs actual recovery.
function inspectJournal(fd: number, size: number) {
  const header = Buffer.alloc(28)
  const validSize = (n: number) => n >= 512 && n <= 65536 && !(n & (n - 1))
  let offset = 0
  while (offset < size) {
    check(readSync(fd, header, 0, 28, offset) === 28, 'Truncated journal')
    const magic = header.subarray(0, 8).toString('hex')
    // Exclusive locking retains storage with a cleared header after commit.
    // Unsynced segments and unused space after the last segment are not replayed.
    if (header.equals(Buffer.alloc(28))) {
      check(size >= 512, 'Truncated cleared journal')
      return
    }
    if (offset && magic !== 'd9d505f920a163d7') return
    const count = header.readUInt32BE(8)
    const seed = header.readUInt32BE(12)
    const pages = header.readUInt32BE(16)
    const sector = header.readUInt32BE(20)
    const page = header.readUInt32BE(24)
    check(validSize(sector) && validSize(page) && size >= offset + sector,
      'Invalid rollback journal')
    if (magic === '0000000000000000' && count === 0) return
    offset += sector
    check(magic === 'd9d505f920a163d7' && count <= pages &&
      size >= offset + count * (page + 8), 'Invalid rollback journal')
    const record = Buffer.alloc(page + 8)
    for (let n = 0; n < count; n++) {
      check(readSync(fd, record, 0, record.length, offset) === record.length, 'Short journal read')
      const number = record.readUInt32BE(0)
      let sum = seed
      for (let i = page - 200; i > 0; i -= 200) sum += record[4 + i]
      check(number > 0 && number <= pages && (sum >>> 0) === record.readUInt32BE(page + 4),
        'Invalid journal record')
      offset += record.length
    }
    offset = Math.ceil(offset / sector) * sector
  }
}

function inspectFiles(file: string, fresh: boolean) {
  const journal = file + '-journal'
  check(!existsSync(file + '-wal') && !existsSync(file + '-shm'), 'Unexpected WAL')
  if (fresh) {
    check(!existsSync(file) && !existsSync(journal))
    return
  }
  const main = lstatSync(file)
  check(main.isFile() && main.size >= 512, 'Missing or truncated database')
  if (!existsSync(journal)) return
  const stat = lstatSync(journal)
  check(stat.isFile(), 'Invalid journal')
  if (!stat.size) return
  const fd = openSync(journal, 'r')
  try {
    inspectJournal(fd, stat.size)
  } finally {
    closeSync(fd)
  }
}

function backup(db: DatabaseSync, directory: string, current: number) {
  const path = join(directory, `before-v${current}-${randomUUID()}.sqlite`)
  db.prepare('VACUUM INTO ?').run(path)
  const fd = openSync(path, 'r+')
  try { fsyncSync(fd) } finally { closeSync(fd) }
  const copy = new DatabaseSync(path, { readOnly: true })
  try {
    check(copy.prepare('PRAGMA user_version').get()?.user_version === current)
    verify(copy, current)
  } finally {
    copy.close()
  }
}

export function connect(directory: string, fresh: boolean) {
  const file = join(directory, 'host.sqlite')
  inspectFiles(file, fresh)
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=EXTRA; PRAGMA busy_timeout=0')
    check(db.prepare('PRAGMA synchronous').get()?.synchronous === 3)
    check(db.prepare('PRAGMA locking_mode=EXCLUSIVE').get()?.locking_mode === 'exclusive')
    db.exec('BEGIN EXCLUSIVE')
    check(db.prepare('PRAGMA journal_mode').get()?.journal_mode === 'delete')
    let current = db.prepare('PRAGMA user_version').get()?.user_version
    check(typeof current === 'number' && Number.isSafeInteger(current))
    if (fresh) {
      check(current === 0 && !db.prepare('SELECT 1 FROM sqlite_schema').get())
      db.exec(`PRAGMA application_id=${application}`)
    } else {
      verify(db, current)
      if (current < version) {
        // VACUUM requires autocommit. EXCLUSIVE locking mode retains ownership.
        db.exec('COMMIT')
        backup(db, directory, current)
        db.exec('BEGIN EXCLUSIVE')
      }
    }
    const upgrading = current < version
    while (current < version) {
      for (const sql of steps[current]) db.exec(sql)
      current++
      db.exec(`DELETE FROM meta; INSERT INTO meta VALUES(${current}); PRAGMA user_version=${current}`)
    }
    if (upgrading) verify(db, version)
    db.exec('COMMIT')
    return db
  } catch (error) {
    db.close() // SQLite rolls back any unfinished transaction.
    throw error
  }
}
