import { lstatSync, mkdirSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { connect, version } from './schema.js'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import type { Sender, RequestKey, RequestReceipt, RequestContent } from '../../../packages/contracts/index.js'

function key(value: unknown) {
  if (typeof value !== 'string' || !value || !value.isWellFormed() || value.includes('\0'))
    throw new TypeError('Invalid store key')
  return value
}

function encode(value: unknown) {
  const json = JSON.stringify(value)
  if (json === undefined || !isDeepStrictEqual(value, JSON.parse(json)))
    throw new TypeError('Expected lossless JSON')
  return json
}

function senderKey(sender: Sender) {
  if (sender?.kind === 'owner') return 'owner'
  if (sender?.kind === 'session') return 'session:' + key(sender.sessionId)
  throw new TypeError('Invalid sender')
}

function repository(db: DatabaseSync) {
  const read = db.prepare('SELECT value FROM records WHERE bucket=? AND id=?')
  const list = db.prepare('SELECT id,value FROM records WHERE bucket=? ORDER BY id')
  const insert = 'INSERT INTO records VALUES(?,?,?)'
  const create = db.prepare(insert)
  const put = db.prepare(insert + ' ON CONFLICT(bucket,id) DO UPDATE SET value=excluded.value')
  const remove = db.prepare('DELETE FROM records WHERE bucket=? AND id=?')
  const append = db.prepare('INSERT INTO audit(value) VALUES(?)')
  const events = db.prepare('SELECT seq,value FROM audit WHERE seq>? ORDER BY seq LIMIT ?')
  const receipt = db.prepare('SELECT value FROM receipts WHERE sender=? AND request=?')
  const reserve = db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?)')
  const decode = (row?: Record<string, SQLOutputValue>) => {
    if (!row) return undefined
    if (typeof row.value !== 'string') throw new TypeError('Invalid store value')
    return JSON.parse(row.value)
  }
  return {
    get: (bucket: string, id: string) => decode(read.get(key(bucket), key(id))),
    scan: (bucket: string) => list.all(key(bucket)).map(row => ({ id: key(row.id), value: decode(row) })),
    insert: (bucket: string, id: string, value: unknown) => { create.run(key(bucket), key(id), encode(value)) },
    put: (bucket: string, id: string, value: unknown) => { put.run(key(bucket), key(id), encode(value)) },
    delete: (bucket: string, id: string) => remove.run(key(bucket), key(id)).changes === 1,
    appendAudit: (value: unknown) => append.run(encode(value)).lastInsertRowid,
    audit(after = 0, limit = 100) {
      if (![after, limit].every(n => Number.isSafeInteger(n) && n >= 0))
        throw new TypeError('Invalid audit range')
      return events.all(after, limit).map(row => ({ seq: row.seq, value: decode(row) }))
    },
    receipt: ({ sender, requestId }: RequestKey) => decode(receipt.get(senderKey(sender), key(requestId))),
    insertReceipt(value: RequestReceipt, content: RequestContent) {
      const { key: request, committed } = value
      let target: string
      switch (committed.kind) {
        case 'message': target = committed.messageId; break
        case 'dispatch': target = committed.batchId; break
        case 'retry': target = committed.deliveryId; break
        default: throw new TypeError('Invalid receipt reference')
      }
      reserve.run(senderKey(request.sender), key(request.requestId), committed.kind,
        key(target), encode({ receipt: value, content }))
    },
  }
}

export type Transaction = Readonly<ReturnType<typeof repository>>
type Work<T> = (tx: Transaction) => T

function execute<T>(db: DatabaseSync, methods: Transaction, work: Work<T>, invalidate: () => void): T {
  let active = true
  let failed = false
  const tx = Object.create(null)
  for (const [name, method] of Object.entries(methods)) {
    tx[name] = (...args: unknown[]) => {
      if (!active || failed) throw new Error('Inactive transaction')
      try { return Reflect.apply(method, undefined, args) } catch (error) {
        failed = true
        throw error
      }
    }
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work(Object.freeze(tx))
    active = false
    if (typeof (result as { then?: unknown } | null)?.then === 'function') {
      Promise.resolve(result).catch(() => {})
      throw new TypeError('Transaction callback must be synchronous')
    }
    if (failed) throw new Error('Transaction aborted')
    db.exec('COMMIT')
    return result
  } catch (error) {
    active = false
    try {
      // Node 22.13–22.15 do not expose isTransaction. BEGIN succeeded above.
      if (db.isTransaction !== false) db.exec('ROLLBACK')
    } catch (rollback) {
      invalidate()
      throw new AggregateError([error, rollback], 'Rollback failed')
    }
    throw error
  }
}

export function openStore(dataDir: string) {
  if (!isAbsolute(dataDir)) throw new TypeError('Absolute plugin data directory required')
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const directory = join(dataDir, 'store')
  let fresh = false
  try {
    mkdirSync(directory, { mode: 0o700 })
    fresh = true
  } catch (error) {
    if (error.code !== 'EEXIST' || !lstatSync(directory).isDirectory()) throw error
  }
  const db = connect(directory, fresh)
  let methods: Transaction
  try { methods = repository(db) } catch (error) {
    db.close()
    throw error
  }
  let tail: Promise<unknown> = Promise.resolve()
  let closing: Promise<void> | undefined
  let broken = false
  return Object.freeze({
    version,
    transaction<T>(work: Work<T>): Promise<T> {
      if (closing) return Promise.reject(new Error('Store closed'))
      const job = tail.then(() => {
        if (broken) throw new Error('Store unavailable')
        return execute(db, methods, work, () => { broken = true })
      })
      tail = job.catch(() => {})
      return job
    },
    close() {
      return closing ??= tail.then(() => db.close())
    },
  })
}
