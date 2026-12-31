# Admin handles · M3.1

Host-only ESM. Use one registry per Host/profile. Import from ./index.js. Include this directory and packages/contracts/index.js and schema.js in the future Host build. The current bootstrap and package are unchanged.

## Startup and unload

Inject runtimeServices, ensure standard is registered, and supply installModelSelection from the Host's public @deepseek-ai/dsh-agent entry point. The Web smoke uses the installed entry point and also injects sessionController and webServer for the fixture. Injection of agentPresets alone does not guarantee registration order. Do not publish ordinary loading, RPCs or tools until recovery and M3.2 reconciliation finish. A Web URL announcement cannot establish readiness.

```js
const registry = new AdminHandleRegistry(createDshPort(ctx, installModelSelection))
ctx.effect(() => () => registry.close())
bootstrap.signal.throwIfAborted()
bootstrap.signal.addEventListener('abort', () => {
  registry.close().catch(reportCleanupFailure)
}, { once: true })
const restored = await registry.start(verifiedAdmins)
bootstrap.signal.throwIfAborted()
```

Await close before replacement. Observe and retry cleanup failures. Integrate with M2.1's sequential initializer and provide a Host diagnostic sink for reportCleanupFailure. A later initializer failure also aborts the signal. No persisted state, authorization, group transitions, automatic promotion or queue management here.

- start accepts an array of trusted { groupId, sessionId, preset? } from verified, current Host admin records. Map adminSessionId to sessionId. Never supply file-only claims, ordinary sessions, client inputs or retired generations. Only standard is allowed. The first valid plan seals the input. Equivalent calls share a promise regardless of order or repetitions. Conflicting pairs fail before acquisition. A different later plan rejects with START_CONFLICT. The returned array is the startup snapshot.
- Recovery reads headers and resumes present sessions in order. Exact missing reads yield missing rows with no handle. Missing is a reconciliation input and cannot authorize work. Other restore failures reject with AggregateError after attempting all rows and releasing acquisitions. Inspect errors[].code and observations(). A failed registry needs close and a fresh instance. For FOREIGN_HANDLE require a restart with plugin-first loading. Never call resolveAgent to recover ownership.
- phase is new, starting, ready, failed, closing, cleanup_failed or closed. Ready means acquisition attempts completed successfully, including any missing observations. Before ready, operations reject NOT_READY. Operations serialize in submission order. close immediately blocks new and queued operations with CLOSED, waits for in-flight calls and disposes every retained handle. It cannot cancel a DSH side effect already issued. A failed close rejects with AggregateError and allows another close to retry remaining handles. A hung port blocks progress.
- observations() gives detached snapshots with groupId, sessionId, state, held and optional diagnostic code. States include cold, owned, foreign, refused, deleting, missing, failed and deleted. held tracks a disposal responsibility. Neither held nor a snapshot proves current authority. Keep internal codes and causes inside the Host.

## Owner operations and reconciliation

M3.2 must serialize by group and generation, verify owner intent, canonical location, signed identity, profile ownership, archive and pause causes, and recheck current revision, revocation and tombstone at commit. Persist intents before external effects, recover interrupted work and deduplicate callbacks. Keep asynchronous DSH calls outside synchronous store transactions.

- createAdmin({ groupId, sessionId, cwd, preset? }) requires a fresh Host-allocated ID and trusted DSH cwd. Verify uniqueness against durable history. The registry rejects live or existing sessions and reserves IDs once acquisition is attempted. Failed acquisition publishes no admin. An acquired handle is released on failure, with failed cleanup retained for close. Reconcile possible orphan sessions without automatic deletion. Publish the group only after binding succeeds.
- releaseAdmin({ groupId, sessionId }) disposes and forgets the exact pair without deleting a session. Use after committed group termination, on binding rollback or to retire a historical missing/deleted row before creating a replacement. Never reuse an old ID.
- deleteAdmin({ groupId, sessionId }) rejects unknown pairs with UNRESOLVED. It checks live object identity and header, disposes its own handle, rechecks cold status and calls permanent deletion. Only an ID in the returned list plus a matching missing read with no live agent yields deleted:true and deletedIds. Process all returned IDs at the lifecycle boundary. Replays yield deleted:false. Archive is never absence.
- A refusal or error returns deleted:false with snapshot fields and a contract LifecycleObservation in observation (handle_busy or admin_delete_failed). Dispose failure retains the handle. A failed delete after successful disposal leaves held:false. An explicit retry can use that release record after checking a present cold session again. Foreign ownership or a missing observation invalidates cold retry. Reverify immutable session identity and generation externally before retry. No force or background retry.
- A missing read alone returns state missing, deleted:false. Even an exact not-found error after a lost response cannot establish permanent deletion on its own. Require independent deletion evidence and valid canonical files before any pending transition. On restart reconcile with durable facts. Keep unknown blocked. Subscribe to workspace/session-deleted in the lifecycle layer if needed and correlate events by profile, ID and generation.

## Port

live(id) synchronously returns the registered Agent or undefined. read(id) resolves present or missing or throws. DSH missing requires the exact rc.2 SessionQueryError code and target message. Other errors fail closed. createOwnedAdmin({sessionId,cwd,preset}) and resumeOwnedAdmin({sessionId,preset}) return exclusive handles with agent identity. Only return handles acquired by that call. disposeOwned(handle) releases that capability. permanentlyDelete(id) returns deleted IDs or throws. DSH remains the final arbiter of competing acquisitions. The adapter uses agents.create/resume and standard preset setup, with no controller creation or private state access. SessionList visibility is checked via controller.list in the smoke.

Run `node --test tests/host/runtime` from the repository root. See [evidence](../../../evidence/v04/M3.1/README.md) for the isolated smoke.
