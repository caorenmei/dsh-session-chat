import { lstatSync, mkdirSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { connect, version } from './schema.js'

function key(value) {
  if (typeof value !== 'string' || !value || !value.isWellFormed() || value.includes('\0'))
    throw new TypeError('Invalid store key')
  return value
}

function encode(value) {
  const json = JSON.stringify(value)
  if (json === undefined || !isDeepStrictEqual(value, JSON.parse(json)))
    throw new TypeError('Expected lossless JSON')
  return json
}

function senderKey(sender) {
  if (sender?.kind === 'owner') return 'owner'
  if (sender?.kind === 'session') return 'session:' + key(sender.sessionId)
  throw new TypeError('Invalid sender')
}

function repository(db) {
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
  const decode = row => row && JSON.parse(row.value)
  return {
    get: (bucket, id) => decode(read.get(key(bucket), key(id))),
    scan: bucket => list.all(key(bucket)).map(row => ({ id: row.id, value: decode(row) })),
    insert: (bucket, id, value) => { create.run(key(bucket), key(id), encode(value)) },
    put: (bucket, id, value) => { put.run(key(bucket), key(id), encode(value)) },
    delete: (bucket, id) => remove.run(key(bucket), key(id)).changes === 1,
    appendAudit: value => append.run(encode(value)).lastInsertRowid,
    audit(after = 0, limit = 100) {
      if (![after, limit].every(n => Number.isSafeInteger(n) && n >= 0))
        throw new TypeError('Invalid audit range')
      return events.all(after, limit).map(row => ({ seq: row.seq, value: decode(row) }))
    },
    receipt: ({ sender, requestId }) => decode(receipt.get(senderKey(sender), key(requestId))),
    insertReceipt(value, content) {
      const { key: request, committed } = value
      const field = new Map([['message', 'messageId'], ['dispatch', 'batchId'], ['retry', 'deliveryId']])
        .get(committed.kind)
      if (!field) throw new TypeError('Invalid receipt reference')
      reserve.run(senderKey(request.sender), key(request.requestId), committed.kind,
        key(committed[field]), encode({ receipt: value, content }))
    },
  }
}

function execute(db, methods, work, invalidate) {
  let active = true
  let failed = false
  const tx = Object.create(null)
  for (const [name, method] of Object.entries(methods)) {
    tx[name] = (...args) => {
      if (!active || failed) throw new Error('Inactive transaction')
      try { return method(...args) } catch (error) {
        failed = true
        throw error
      }
    }
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work(Object.freeze(tx))
    active = false
    if (typeof result?.then === 'function') {
      Promise.resolve(result).catch(() => {})
      throw new TypeError('Transaction callback must be synchronous')
    }
    if (failed) throw new Error('Transaction aborted')
    db.exec('COMMIT')
    return result
  } catch (error) {
    active = false
    try {
      if (db.isTransaction) db.exec('ROLLBACK')
    } catch (rollback) {
      invalidate()
      throw new AggregateError([error, rollback], 'Rollback failed')
    }
    throw error
  }
}

export function openStore(dataDir) {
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
  let methods
  try { methods = repository(db) } catch (error) {
    db.close()
    throw error
  }
  let tail = Promise.resolve()
  let closing
  let broken = false
  return Object.freeze({
    version,
    transaction(work) {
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
