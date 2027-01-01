import { is } from '../../../packages/contracts/index.js'
import type { OwnedHandle, RuntimePort } from './dsh.js'
export { createDshPort, runtimeServices } from './dsh.js'

interface AdminRef { groupId: string; sessionId: string }
interface AdminRow extends AdminRef {
  preset: string
  state?: 'cold' | 'missing' | 'owned' | 'foreign' | 'refused' | 'failed' | 'deleting' | 'deleted'
  handle?: OwnedHandle
  code?: string
  released?: boolean
}

export class AdminRuntimeError extends Error {
  readonly code: string
  constructor(code: string, cause?: unknown) {
    super(code, { cause })
    this.name = 'AdminRuntimeError'
    this.code = code
  }
}

function descriptor({ groupId, sessionId, preset = 'standard' }: Partial<AdminRef> & {preset?: string} = {}): AdminRow {
  if (!is('GroupId', groupId) || !is('SessionId', sessionId) || preset !== 'standard') {
    throw new AdminRuntimeError('INVALID_ADMIN')
  }
  return { groupId, sessionId, preset }
}

function plan(input: unknown) {
  if (!Array.isArray(input)) throw new AdminRuntimeError('INVALID_ADMIN')
  const sessions = new Map<string, AdminRow>()
  const groups = new Set<string>()
  for (const item of input) {
    const admin = descriptor(item)
    if (sessions.get(admin.sessionId)?.groupId === admin.groupId) continue
    if (sessions.has(admin.sessionId) || groups.has(admin.groupId)) throw new AdminRuntimeError('ADMIN_CONFLICT')
    sessions.set(admin.sessionId, admin)
    groups.add(admin.groupId)
  }
  return [...sessions.values()].sort((a, b) => a.sessionId < b.sessionId ? -1 : 1)
}

function snapshot({ groupId, sessionId, state, handle, code }: AdminRow) {
  return Object.freeze({ groupId, sessionId, state, held: !!handle, code })
}

function failure(row: AdminRow, cause, fallback: string) {
  const code = cause?.name === 'SessionAlreadyOwnedError' ? 'FOREIGN_HANDLE'
    : cause instanceof AdminRuntimeError ? cause.code : fallback
  row.code = code
  row.state = code === 'FOREIGN_HANDLE' ? 'foreign' : code === 'UNRESOLVED' ? 'refused' : 'failed'
  return Object.assign(new AdminRuntimeError(code, cause), { admin: snapshot(row) })
}

export class AdminHandleRegistry {
  #port: RuntimePort
  #phase = 'new'
  #rows = new Map<string, AdminRow>()
  #used = new Set<string>()
  #cleanup = new Set<AdminRow>()
  #plan?: string
  #startup?: Promise<ReturnType<typeof snapshot>[]>
  #closing?: Promise<void>
  #tail: Promise<unknown> = Promise.resolve()

  constructor(port: RuntimePort) { this.#port = port }
  get phase() { return this.#phase }
  observations() { return [...this.#rows.values()].map(snapshot) }

  #open() {
    if (this.#closing || this.#phase === 'cleanup_failed') throw new AdminRuntimeError('CLOSED')
  }

  #enqueue<T>(work: () => Promise<T>) {
    const operation = this.#tail.then(work)
    this.#tail = operation.catch(() => {})
    return operation
  }

  start(input: unknown) {
    try {
      this.#open()
      const admins = plan(input)
      const key = JSON.stringify(admins)
      this.#open()
      if (this.#startup) {
        if (this.#plan !== key) throw new AdminRuntimeError('START_CONFLICT')
        return this.#startup
      }
      this.#plan = key
      this.#phase = 'starting'
      this.#startup = this.#enqueue(() => this.#restore(admins))
      return this.#startup
    } catch (error) {
      return Promise.reject(error)
    }
  }

  async #restore(admins: AdminRow[]) {
    const errors: AdminRuntimeError[] = []
    for (const admin of admins) {
      if (this.#closing) break
      const row: AdminRow = { ...admin, state: 'cold' }
      this.#rows.set(row.sessionId, row)
      this.#used.add(row.sessionId)
      try {
        const status = await this.#inspect(row)
        this.#open()
        if (status === 'missing') row.state = 'missing'
        else await this.#acquire(row)
      } catch (cause) {
        errors.push(failure(row, cause, 'RESTORE_FAILED'))
      }
    }
    // Earlier acquisitions can change while later resumes are pending.
    for (const row of this.#rows.values()) {
      if (this.#closing) break
      if (row.code) continue
      try { this.#checkLive(row) }
      catch (cause) { errors.push(failure(row, cause, 'INSPECT_FAILED')) }
    }
    // live() can initiate shutdown inline or queue it for the next microtask.
    // Keep the last cancellation check and ready publication in one turn.
    await Promise.resolve()
    if (this.#closing || errors.length) {
      errors.push(...await this.#drain())
      if (!this.#closing) this.#phase = 'failed'
      else if (!errors.some(e => e.code === 'CLOSED')) errors.push(new AdminRuntimeError('CLOSED'))
      throw new AggregateError(errors, 'Admin recovery failed')
    }
    this.#phase = 'ready'
    return this.observations()
  }

  #ready<T>(work: () => Promise<T>) {
    if (this.#closing || this.#phase === 'cleanup_failed') return Promise.reject(new AdminRuntimeError('CLOSED'))
    if (this.#phase !== 'ready') return Promise.reject(new AdminRuntimeError('NOT_READY'))
    return this.#enqueue(() => {
      this.#open()
      return work()
    })
  }

  #checkLive(row: AdminRow) {
    const live = this.#port.live(row.sessionId)
    if (live !== undefined && live !== row.handle?.agent) throw new AdminRuntimeError('FOREIGN_HANDLE')
    if (row.handle && (!live || live.id !== row.sessionId)) throw new AdminRuntimeError('UNRESOLVED')
  }

  async #inspect(row: AdminRow) {
    this.#checkLive(row)
    this.#open()
    const status = await this.#port.read(row.sessionId)
    this.#open()
    this.#checkLive(row)
    if (status !== 'present' && status !== 'missing') throw new AdminRuntimeError('UNRESOLVED')
    if (status === 'missing' && row.handle) throw new AdminRuntimeError('UNRESOLVED')
    return status
  }

  async #acquire(row: AdminRow, cwd?: string) {
    this.#open()
    const { sessionId, preset } = row
    const handle = cwd === undefined
      ? await this.#port.resumeOwnedAdmin({ sessionId, preset })
      : await this.#port.createOwnedAdmin({ sessionId, preset, cwd })
    if (!handle) throw new AdminRuntimeError('UNRESOLVED')
    row.handle = handle
    this.#cleanup.add(row)
    this.#open()
    this.#checkLive(row)
    row.state = 'owned'
  }

  async #release(row: AdminRow) {
    if (!row.handle) return
    await this.#port.disposeOwned(row.handle)
    this.#cleanup.delete(row)
    row.handle = undefined
    if (!row.code) row.state = 'cold'
  }

  createAdmin({ groupId, sessionId, preset, cwd }: AdminRef & {preset?: string; cwd: string}) {
    return this.#ready(async () => {
      const admin = descriptor({ groupId, sessionId, preset })
      if (typeof cwd !== 'string' || !cwd.trim()) throw new AdminRuntimeError('INVALID_ADMIN')
      if (this.#used.has(sessionId) || [...this.#rows.values(), ...this.#cleanup].some(
        r => r.groupId === groupId
      )) throw new AdminRuntimeError('ADMIN_CONFLICT')
      try {
        if (await this.#inspect(admin) !== 'missing') throw new AdminRuntimeError('SESSION_EXISTS')
        this.#used.add(sessionId)
        await this.#acquire(admin, cwd)
        this.#open()
        this.#checkLive(admin)
        this.#rows.set(sessionId, admin)
        return snapshot(admin)
      } catch (cause) {
        const error = failure(admin, cause, 'CREATE_FAILED')
        try { await this.#release(admin) }
        catch (cleanup) { throw new AggregateError([error, cleanup], 'Create cleanup failed') }
        throw error
      }
    })
  }

  #lookup(groupId: string, sessionId: string) {
    const row = this.#rows.get(sessionId)
    if (!row || row.groupId !== groupId) throw new AdminRuntimeError('UNRESOLVED')
    return row
  }

  releaseAdmin({ groupId, sessionId }: AdminRef) {
    return this.#ready(async () => {
      const row = this.#lookup(groupId, sessionId)
      try { await this.#release(row) }
      catch (cause) { throw failure(row, cause, 'DISPOSE_FAILED') }
      this.#rows.delete(sessionId)
    })
  }

  deleteAdmin({ groupId, sessionId }: AdminRef) {
    return this.#ready(async () => {
      const row = this.#lookup(groupId, sessionId)
      if (row.state === 'deleted') return { ...snapshot(row), deleted: false }
      row.code = undefined
      row.state = 'deleting'
      let stage = 'INSPECT_FAILED'
      try {
        const before = await this.#inspect(row)
        this.#open()
        this.#checkLive(row)
        if (before === 'missing') {
          row.released = false
          row.state = 'missing'
          return { ...snapshot(row), deleted: false }
        }
        if (row.handle) {
          stage = 'DISPOSE_FAILED'
          await this.#release(row)
          row.released = true
          this.#open()
          stage = 'INSPECT_FAILED'
          if (await this.#inspect(row) !== 'present') {
            row.released = false
            throw new AdminRuntimeError('UNRESOLVED')
          }
        }
        if (!row.released) throw new AdminRuntimeError('UNRESOLVED')
        this.#open()
        this.#checkLive(row)
        row.state = 'deleting'
        stage = 'DELETE_FAILED'
        const ids = await this.#port.permanentlyDelete(sessionId)
        if (!Array.isArray(ids) || !ids.includes(sessionId)) throw new AdminRuntimeError('DELETE_UNCONFIRMED')
        stage = 'DELETE_UNCONFIRMED'
        if (await this.#inspect(row) !== 'missing') throw new AdminRuntimeError(stage)
        row.state = 'deleted'
        return { ...snapshot(row), deleted: true, deletedIds: [...ids] }
      } catch (cause) {
        const error = failure(row, cause, stage)
        if (error.code === 'FOREIGN_HANDLE' || stage === 'DELETE_UNCONFIRMED') row.released = false
        if (error.code === 'CLOSED') throw error
        const event = error.code === 'FOREIGN_HANDLE' ? 'handle_busy' : 'admin_delete_failed'
        return { ...snapshot(row), deleted: false, observation: { groupId, event } }
      }
    })
  }

  async #drain() {
    const errors: AdminRuntimeError[] = []
    for (const row of this.#cleanup) {
      try { await this.#release(row) }
      catch (cause) { errors.push(failure(row, cause, 'DISPOSE_FAILED')) }
    }
    return errors
  }

  close() {
    if (!this.#closing) {
      this.#phase = 'closing'
      this.#closing = this.#enqueue(async () => {
        const errors = await this.#drain()
        this.#phase = 'closed'
        if (errors.length) {
          this.#closing = undefined
          this.#phase = 'cleanup_failed'
          throw new AggregateError(errors, 'Admin disposal failed')
        }
      })
    }
    return this.#closing
  }
}
