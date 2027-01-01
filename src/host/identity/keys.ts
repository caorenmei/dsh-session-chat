import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'
import { closeSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync,
  realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import { canonicalBytes, is } from '../../../packages/contracts/index.js'
import type { SignatureEnvelope } from '../../../packages/contracts/index.js'

type KeyConfig = { dataDir: string; workspaces: string[] }

const suite = 'Ed25519.DSH.identity.v04'
export const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
export function check(value: unknown, reason = 'binding_mismatch'): asserts value {
  if (!value) throw Error(reason)
}

function directory(path: string) {
  check(isAbsolute(path), 'unsafe_directory')
  const root = realpathSync.native(path)
  check(lstatSync(root).isDirectory(), 'unsafe_directory')
  return root
}

function keyPath({ dataDir, workspaces }: KeyConfig) {
  const root = directory(dataDir)
  check(Array.isArray(workspaces), 'unsafe_directory')
  for (const base of workspaces) {
    const path = relative(directory(base), root)
    check(path === '..' || path.startsWith('..' + sep) || isAbsolute(path), 'unsafe_directory')
  }
  if (process.platform !== 'win32') {
    const stat = lstatSync(root)
    check(process.getuid && stat.uid === process.getuid() && !(stat.mode & 0o077), 'unsafe_directory')
  }
  return join(root, 'identity-v1.pk8')
}

const fingerprint = key => digest(createPublicKey(key).export({ type: 'spki', format: 'der' }))
const der = { type: 'pkcs8', format: 'der' } as const

// Explicit first provisioning only. A torn or existing file blocks reprovisioning.
export function provisionKey(config: KeyConfig) {
  const path = keyPath(config)
  const { privateKey } = generateKeyPairSync('ed25519')
  const fd = openSync(path, 'wx', 0o600)
  try {
    writeFileSync(fd, privateKey.export(der))
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  return fingerprint(privateKey)
}

export function loadKey(config: KeyConfig, pin: string) {
  let privateKey
  try {
    const path = keyPath(config)
    const stat = lstatSync(path, { bigint: true })
    check(stat.isFile() && stat.nlink === 1n && stat.size <= 1024n)
    const fd = openSync(path, 'r')
    try {
      const opened = fstatSync(fd, { bigint: true })
      check(opened.isFile() && opened.ino === stat.ino && opened.nlink === 1n && opened.size <= 1024n)
      if (process.platform === 'win32' && stat.dev === 0n && opened.dev !== 0n) {
        // Older Windows libuv reports zero for path-based device IDs. Pin
        // a second handle to the path rather than skipping the volume check.
        const witness = openSync(path, 'r')
        try {
          const current = fstatSync(witness, { bigint: true })
          const link = lstatSync(path, { bigint: true })
          check(current.dev === opened.dev && current.ino === opened.ino && current.nlink === 1n &&
            link.isFile() && link.ino === opened.ino && link.nlink === 1n)
        } finally {
          closeSync(witness)
        }
      } else check(opened.dev === stat.dev)
      if (process.platform !== 'win32')
        check(process.getuid && opened.uid === BigInt(process.getuid()) && !(opened.mode & 0o077n))
      const key = readFileSync(fd)
      privateKey = createPrivateKey({ ...der, key })
      check(privateKey.asymmetricKeyType === 'ed25519' && privateKey.export(der).equals(key))
      check(fingerprint(privateKey) === pin)
    } finally {
      closeSync(fd)
    }
  } catch {
    throw Error('missing_key')
  }
  const publicKey = createPublicKey(privateKey)
  return Object.freeze({
    keyId: pin,
    encode(payload) {
      const input = { algorithm: suite, keyId: pin, payload }
      const signature = sign(null, canonicalBytes(input), privateKey).toString('base64url')
      const bytes = Buffer.from(JSON.stringify({ input, signature }))
      check(bytes.length <= limit, 'unreadable')
      return bytes
    },
    decode(raw) {
      const { input, signature } = parseEnvelope(raw)
      const bytes = Buffer.from(signature, 'base64url')
      check(input.keyId === pin && input.algorithm === suite && bytes.length === 64 &&
        bytes.toString('base64url') === signature &&
        verify(null, canonicalBytes(input), publicKey, bytes), 'invalid_signature')
      return input.payload
    },
  })
}

const limit = 4 * 1024 * 1024
export function parseEnvelope(raw: unknown): SignatureEnvelope {
  try {
    check(Buffer.isBuffer(raw) && raw.length <= limit)
    const value = JSON.parse(raw.toString())
    check(is('SignatureEnvelope', value) && raw.equals(Buffer.from(JSON.stringify(value))))
    return value
  } catch {
    throw Error('unreadable')
  }
}
