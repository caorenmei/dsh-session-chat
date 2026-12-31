# Host lifecycle · M3.2

Host-only ESM for one profile. Import `createLifecycle`, `currentBinding` and `allows` from ./index.js. Use one coordinator and one exclusive M2.2 store per profile. Keep every capability, receipt, observation, snapshot and error internal. Never expose these objects as RPCs.

## Bootstrap

```js
const lifecycle = createLifecycle(ports)
try {
  await lifecycle.start()
  // Publish authorized Host entry points only after the startup barrier.
} catch (error) {
  await lifecycle.close()
  throw error
}
```

Calls to `start()` share one barrier until closure. Readiness requires successful reconciliation and return from the external fence. Calling `close()` immediately revokes readiness. An unfinished startup and all later starts reject with `CLOSED`, even after a previous successful start or failed disposal. Queued operations reject with `NOT_READY`. Await close to drain in-flight work and release owned handles, including a late resume. Retry close if disposal fails. A replacement coordinator must acquire its own handles before publishing entry points.

Wire the M2.1 signal, await close before store closure and retry failed disposal. Replace a failed startup instance. start compensates journaled file writes, validates canonical identity, starts its own M3.1 AdminHandleRegistry for retained current admins and reconciles current archive or confirmed absence and ordinary member changes. Unknown admin status or failed verification blocks startup. Foreign restore is an AggregateError with FOREIGN_HANDLE in errors. Require restart with plugin-first acquisition. Inspect the returned acquisition snapshot separately from the reconciled group. No automatic destructive retries. Await a fresh owner cleanup request for pending terminal records.

### Required trusted ports

- store from [M2.2](../store/README.md), runtime from [M3.1](../runtime/README.md), profileId, key(), files(location), resolve(sessionId, exec?) and sessionCaller(exec) as in [M2.3](../identity/README.md). Use independently pinned keys. Bind runtime and resolver to the same profile. Only report absent from independent, durable proof of permanent deletion. The coordinator also requires an exact missing runtime header and no live agent. A failed delete, missing list row, unloaded session or lost response cannot supply this proof.
- cwd(locator) resolves the original canonical location to the verified DSH cwd for standard creation. Reject unsupported execution hosts, remounts and fallbacks. The new live location must match exactly. FileScope additionally needs removeAtomic(path, expectedSha256) returning true only after durable conditional removal. Use the same target sandbox and lock as writeAtomic. No raw path fallback.
- caller(exec) returns the independently authenticated RuntimeCaller for [M2.4](../access/README.md). Never infer owner from missing credentials. Bind the owner channel to the explicit operation and confirmation. Only a trusted profile event adapter calls observe.
- fence(async valid => ...) acquires a profile-wide external fence through asynchronous verification, publication, commit and compensation. Run the callback once and return its outcome. valid() is synchronous, side-effect-free and true only while the authenticated caller, session ownership, target scopes and external generations remain stable, accounting for the coordinator's own effects. Fail closed if unavailable. Local FIFO serialization and SQLite CAS cannot prevent changes by independent external writers. Route all lifecycle, membership, file, memory and work mutations through this fence. Never call a queued coordinator method recursively or await event processing from a runtime call inside it.
- cleanGroupMemory({ groupId, canonical, revision }) is the idempotent M3.3 cleanup adapter for the exact tombstone. Return true for verified completion including confirmed absence. Preserve member memory and sessions. Failures leave cleanup pending. Supply workFacts and target as described below when enabling M4.

## Commands and observations

```js
const created = await lifecycle.command(ownerExec, {
  groupId, actor: 'owner', action: 'create', mode: 'group', canonical,
  expectedRevision: null, correlationId: crypto.randomUUID(),
})
const row = await lifecycle.snapshot(groupId)
await lifecycle.observe({
  profileId, actor: 'runtime', groupId, action: 'archived',
  sessionId, bindingId, expectedRevision: row.revision, correlationId,
})
```

Use frozen owner LifecycleCommand fields plus expectedRevision and a fresh correlationId. Only delete_group requires the additional confirmed true field. Require distinct confirmation flows for deleting a session and deleting a group. Use sessionId on delete_admin_session, add_member and remove_member. Ordinary self-leave requires a separately authenticated member entry point and is outside this owner API. For rebind supply mode group and the original canonical. The coordinator reserves the fresh UUID itself. No existing-session input, preset choice, fork or promotion.

Capture the observation's session, binding and lifecycle revision at the source. Actions are live, archived and absent. Re-read runtime facts under the fence. Stale, retired and terminal observations have no effect. Rescan trusted state if an event went stale. Same group and correlation with identical input returns the recorded outcome or failure, with no repeated effect. Replayed successes describe the original revision, with current cleanup status for terminal commands. Read a fresh snapshot before acting. Changed content conflicts. Fresh retries use new correlations. Inspect deletedIds and unresolved after successful runtime deletion and reconcile unresolved associations. HANDLE_BUSY requires restart. DELETE_FAILED leaves lifecycle unchanged and can leave the handle released. Restore ownership before work or explicitly retry through M3.1.

| Prior | Condition | Next |
| --- | --- | --- |
| new | Owner creates standard admin in group mode, signed publication accepted | active |
| active | Owner pause or admin archive | paused |
| paused | Clear last cause with present verified admin | active |
| paused | Clear one cause while another remains | paused |
| active or paused | Confirm permanent admin absence and valid canonical files | pending_rebind |
| pending_rebind | Owner creates and binds fresh admin at original location | active |
| active, paused or pending_rebind | Confirmed owner deletion with durable signed termination | deleted, cleanup pending |
| deleted | Owner retry of pending cleanup | deleted, pending or complete |

Other state transitions fail closed. Active owner add/remove uses signed publication. Repeated add is inert. Member archive and absence only suspend that exact binding. Permanent loss cannot be unarchived. Removal and rejoin retire the old generation. Pending retains the historical admin entry to verify existing files and records the deleted ID in history. Rebind retires the old binding. All terminal entries are historical. currentBinding(row, sessionId) filters inactive and historical entries and is only a candidate lookup. Use lifecycle.identity for association discovery and live self-check.

## Persistence and recovery

snapshot returns null or a detached row. Use row.revision for lifecycle CAS. record.revision tracks the signed file generation, so archive, pause and absence require no workspace writes. The terminal file uses the lifecycle event revision. lifecycle.groups stores both generations, pause causes, history, inactive bindings and the terminal ledger. lifecycle.receipts deduplicates outcomes. lifecycle.adminIds prevents candidate reuse. All buckets are private to this coordinator.

lifecycle.intents precedes runtime effects. Each M2.3 conditional file write records its verified preimage and proposed hash first. The final transaction compares the whole prior row, validates the transition, commits acceptance and receipt, and retires the intent. Interrupted publication rolls back in reverse order only against exact expected bytes. Inaccessible or conflicting compensation leaves the intent and blocks acceptance until recovery. Reopen after restoring access. Never adopt workspace versions. A failed create can leave an ordinary orphan session. Audit records the candidate ID. Never delete it automatically. Lost runtime responses need independent reconciliation.

Deletion signs the M2.3 tombstone locally even offline. The terminal row holds that signed envelope and blocks all roles atomically before handle release or cleanup. Cleanup publishes and verifies the canonical tombstone, conditionally removes only recorded identity slots including historical copies, and invokes M3.3. A conflict or outage leaves pending. Keep the tombstone permanently. Only exact pending generations can complete. Stale files cannot authorize resurrection.

## M3.3 and M4

- withGroup(groupId, expectedRevision, async (row, run, identity) => ...) holds the same fence, checks canonical state and exposes run(syncTxCallback) for immediate M2.2 CAS. Await it within the callback. Enforce M2.4 authorization and memory versions there. Defer memory mutations outside active. No asynchronous effects in SQLite.
- allows(state, operation) is a state predicate. New sends, replies, dispatch, wake, retry and first claim require active. Paused and pending retain queued work untouched. Only exact outstanding grant recovery and result submission remain available, without follow-on activity. Deleted and unknown deny all work.
- work(exec, expectedRevision, condition, lookup, apply) requires frozen WorkPrecondition and a corresponding M2.4 lookup without caller. For recover_claim use claim with claimId equal to existingClaimId. First claim omits claimId. The gate runs M2.4 write and returns its decision. Lifecycle or provider failures may reject. Supply synchronous workFacts(request, tx) from authoritative current rows including item, grant, current Recipient, location and applicable provenance. For send_private, wake and retry supply async target(lookup, identity) resolving the actual stored target under the fence and returning { current, identity } with its fresh M2.3 effective identity.
- apply(tx, request, { condition, followOn }) must synchronously return undefined or throw to roll back. followOn is always false. Authorize every subsequent activity separately. M4 must enforce HostChain, complete recipient and budget checks, immutable routing, original grants, uniqueness, terminal replay and notification timing. This module creates no messages, queue entries or memory content.

M2.3 has no index-level canonical-only check, offline termination or rollback API. The adapters use its exported documents, runtime and keys helpers, with the same signed payload and slot conventions. Revalidate these dependencies if file formats change. Real transport fencing, bootstrap wiring, artifact inclusion and M3.3/M4 consumers remain integration work.

Run `node --test tests/host/lifecycle`. See [evidence](../../../evidence/v04/M3.2/README.md).
