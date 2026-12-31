# Host store

Import `openStore` from `./index.js` in Host ESM. Requires built-in `node:sqlite`. No package installation. Use a private, trusted, absolute plugin data directory on a local filesystem outside all session workspaces, scoped to one Host/profile. The integrator owns path resolution, permissions, ACLs and protection against link substitution. Never derive the directory from a caller or an opaque ID. The store creates a dedicated `store/` child. Linux-style creation mode is 0700 where supported. Database, rollback journal and backups contain plaintext private data.

```js
const store = openStore(pluginDataDir)
try {
  const seq = await store.transaction(tx => {
    tx.insert('example', 'one', { revision: 1 })
    return tx.appendAudit({ action: 'created', id: 'one' })
  })
  // Only now may a consumer announce success.
} finally {
  await store.close()
}
```

## Ownership and boundary

Opening is synchronous. Register disposal with the Host effect and await closure before reopening. One SQLite connection retains an exclusive lock through idle periods. A competing open fails immediately. Each call to `transaction(work)` returns a promise and queues a synchronous callback in submission order, including reads. No asynchronous work, nested store calls, live objects, input getters, external effects or I/O inside callbacks. Calls on the store itself always enqueue separate transactions. Keep callbacks short. Sync SQLite, migration and integrity checks block the Host thread.

Throw to reject validation. A repository error aborts the transaction even if caught. Escaped methods expire and returning a promise rolls back. Acknowledgment follows SQLite COMMIT with DELETE rollback journaling and synchronous EXTRA. A lost acknowledgment may still mean committed work. Resolve by durable key. Failed rollback disables further operations. `close()` rejects new work, drains accepted jobs and is idempotent.

- `get(bucket,id)` returns a decoded copy or undefined. `scan(bucket)` returns all {id,value} pairs in SQLite binary key order. `insert` requires absence, `put` upserts and `delete` returns whether a row existed. Keys are nonempty, well-formed, NUL-free strings. Encode compound IDs unambiguously, e.g. JSON arrays of strings.
- `appendAudit(value)` returns an increasing sequence. `audit(after=0,limit=100)` reads {seq,value} in ascending order, excluding the cursor. Only append via this API. No public projection or automatic redaction.
- `insertReceipt(requestReceipt, requestContent)` inserts once. `receipt(requestKey)` returns {receipt,content} or undefined. Unique by owner or exact session plus requestId across operations, and separately by committed kind and object ID. Conflicts throw. The caller validates frozen contracts, verifies originals and controls replay.
- Pass decoded plain JSON. The store checks round-trip equality. Contract guards, safe integer bounds and semantic validation belong upstream.

## Startup and recovery

Only a newly created store directory initializes. Missing or truncated files in an existing directory, unknown versions, marker or DDL drift, detected corruption and failed migrations block startup. Preserve failed directories for inspection, including interrupted first initialization. Complete directory loss cannot be distinguished from first use by this layer. Never infer authority from absence.

SQLite handles hot rollback journals. Preflight rejects unexpected WAL sidecars, invalid headers and damaged synced journal records. Cleared headers and unsynced tails are normal. Checksums sample bytes and integrity_check validates database structure. These checks cannot detect every bit change, valid-looking stale data or malicious replacement.

Schema v1 defines meta, records, audit and receipts. v2 adds receipt update/delete guards and a unique committed reference. Append future DDL steps in schema.js, keeping earlier definitions stable. Before upgrading an existing database, VACUUM INTO creates a unique logical backup under store/, followed by fsync and read-only verification. Exclusive ownership spans backup. DDL, meta and user_version advance together in one transaction. No downgrade, automatic restore or backup pruning. Preserve the original and journal on failure. Treat interrupted backup files as untrusted. Verify backups offline and reconcile revocations and tombstones before any manual recovery.

## Integration

M2.4 must recheck authoritative state in the same transaction as protected writes. M3 can store generations, revocations, lifecycle state and durable reconciliation steps in separate buckets. External file publication and DSH handles need independent recovery. M4 can reserve immutable receipts, insert unique inbox/outbox/claim/result rows, and update budgets and batches together. Compare replay inputs and enforce live eligibility before committing. Notify only after success. Keep private bodies out of public audit. No domain policies, cross-resource atomicity or exactly-once external actions are provided.

Bootstrap wiring and inclusion in the root package files list remain integration work. Run `node --test tests/host/store` from the repository root.
