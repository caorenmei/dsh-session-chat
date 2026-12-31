import * as fs from 'node:fs'
import { join } from 'node:path'
import { createHash, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import { canonicalBytes, is } from '../../../packages/contracts/index.js'

export function requireFact(ok, reason) {
  if (!ok) throw Error(reason)
}

// Dedicated key plus protected suite name and payload.kind separate domains.
// The signed bytes are exactly the frozen contract bytes.
const algorithm = 'Ed25519.DSH.identity.v04'
export class Signer {
  #pair = generateKeyPairSync('ed25519')
  keyId = randomUUID()
  pinned = this.#pair.publicKey

  encode(payload) {
    const input = { algorithm, keyId: this.keyId, payload }
    const bytes = canonicalBytes(input)
    const signature = sign(null, bytes, this.#pair.privateKey).toString('base64url')
    return Buffer.from(JSON.stringify({ input, signature }))
  }

  decode(raw) {
    // Compact JSON round-trip rejects duplicate keys, BOM, invalid UTF-8 and
    // rounded numbers. The signing order is independent of disk key order.
    const envelope = JSON.parse(raw.toString('utf8'))
    requireFact(raw.equals(Buffer.from(JSON.stringify(envelope))) &&
      is('SignatureEnvelope', envelope), 'unreadable')
    const { input, signature } = envelope
    requireFact(this.pinned && input.keyId === this.keyId, 'missing_key')
    const bytes = Buffer.from(signature, 'base64url')
    requireFact(input.algorithm === algorithm && bytes.length === 64 &&
      bytes.toString('base64url') === signature &&
      verify(null, canonicalBytes(input), this.pinned, bytes), 'invalid_signature')
    return input.payload
  }
}

const hex = id => Buffer.from(id).toString('hex')
export const bindingFile = id => 'b-' + hex(id) + '.json'
const digest = data => createHash('sha256').update(data).digest('hex')

function inspect(path) {
  return fs.lstatSync(path, { throwIfNoEntry: false, bigint: true })
}

function directory(path, create) {
  if (create && !inspect(path)) fs.mkdirSync(path)
  const stat = inspect(path)
  requireFact(stat?.isDirectory() && !stat.isSymbolicLink(), 'unreachable')
  return stat
}

// One trusted, pre-created root per Host locator. No model-supplied paths.
export class Target {
  #versions = new Map()
  constructor(root, location) {
    this.root = root
    this.location = Object.freeze(location)
    this.anchor = directory(root)
    this.real = fs.realpathSync.native(root)
  }

  check() {
    const stat = directory(this.root)
    requireFact(stat.dev === this.anchor.dev && stat.ino === this.anchor.ino &&
      fs.realpathSync.native(this.root) === this.real, 'location_mismatch')
  }

  path(groupId, file, create = false) {
    this.check()
    requireFact(is('GroupId', groupId) &&
      /^(group|roster|discovery|tombstone|b-[0-9a-f]+)\.json$/.test(file), 'unreadable')
    const folder = join(this.root, 'g-' + hex(groupId))
    directory(folder, create)
    return join(folder, file)
  }

  discover() {
    this.check()
    const ids = []
    for (const name of fs.readdirSync(this.root)) {
      if (!name.startsWith('g-')) continue
      const id = Buffer.from(name.slice(2), 'hex').toString()
      requireFact(is('GroupId', id) && name === 'g-' + hex(id), 'unreadable')
      ids.push(id)
    }
    return ids
  }

  read(id, file) {
    const path = this.path(id, file)
    const stat = inspect(path)
    if (!stat) return null
    requireFact(stat.isFile() && stat.nlink === 1n, 'unreadable')
    return fs.readFileSync(path)
  }

  // Synchronous single Host writer. Inject faults after staging, before publish.
  write(id, file, data, beforePublish = () => {}) {
    const path = this.path(id, file, true)
    const expected = this.#versions.get(path) ?? null
    const guard = () => {
      const current = this.read(id, file)
      requireFact((current === null ? null : digest(current)) === expected, 'VERSION_CONFLICT')
    }
    guard()
    const temp = join(this.root, 'g-' + hex(id), randomUUID() + '.tmp')
    const fd = fs.openSync(temp, 'wx')
    try {
      try {
        fs.writeFileSync(fd, data)
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      beforePublish()
      guard()
      requireFact(inspect(temp)?.isFile() && fs.readFileSync(temp).equals(data), 'VERSION_CONFLICT')
      if (expected === null) fs.linkSync(temp, path)
      else fs.renameSync(temp, path)
      this.#versions.set(path, digest(data))
    } finally {
      // Recheck containment even on the injected failure path.
      this.path(id, file)
      fs.rmSync(temp, { force: true })
    }
  }
}
