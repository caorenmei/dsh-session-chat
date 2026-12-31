# Host messaging · M4.1

ESM for one trusted Host/profile. Run `node --test tests/host/messaging` from the repository root. [Evidence](../../../evidence/v04/M4.1/README.md) covers message deliveries. Gate 4 awaits independent re-review.

## Host integration

```js
import { createMessaging } from './index.js'

const core = createMessaging({
  lifecycle, profileId, caller, sessionCaller, targetExec, policy, transport,
})
const sent = await core.send(ownerExec, revision, input)
```

Use the started M3.2 lifecycle coordinator backed by the exclusive M2.2 store. Supply the same authenticated caller and sessionCaller providers as lifecycle. Only the local owner channel or trusted notification job can supply an owner context. targetExec(sessionId) must resolve the actual trusted execution context for that exact live session under the same fence. Fail if unavailable. Bind external runtime, profile, file and session facts through commit and notification handoff. Use Host row.revision for revision. Resolve groupId for claim and result from trusted job context or a protected delivery/grant lookup. Strictly decode plain JSON before passing arguments. Never expose the service, Host facts, receipt store or internal errors as RPCs.

Each call resolves to `{ ok: true, value }` or `{ ok: false, code }`. A failed acknowledgment can be ambiguous. Repeat the original request unchanged to resolve acceptance.

| Method | Behavior |
| --- | --- |
| send(exec, revision, SendInput) | Owner root. Returns SendOutput. Mentions are unique exact session IDs. Empty routes only to current admin. Private needs one session endpoint. |
| reply(exec, revision, ReplyInput) | Explicit session tool. Returns SendOutput. Public replies require a visible parent and use the same mention rules. A private reply requires the addressed owner root, original binding and no mentions field. Only the human receives it. |
| room(exec, revision, groupId) | Ordered PublicRoomEntry array. No private history, tool logs or terminal details. |
| message(exec, revision, groupId, messageId) | One stored Message for an authorized reader. Private history requires owner or exact endpoint generation. |
| pending(ownerExec, revision, groupId) | Host-only pending delivery IDs. May include suspended or blocked rows. Enumeration confers no authority. |
| wake(ownerExec, revision, groupId, deliveryId) | One separately authorized pending hint attempt. Returns notified and attempts. |
| claim(exec, revision, groupId, ClaimInput) | ClaimOutput with first or recovered grant and only that source Message. No new grant or work read after completion. |
| result(exec, revision, groupId, ResultInput) | ResultOutput. Exact replay returns the saved status. A changed status or detail conflicts. |
| recordRead(exec, revision, groupId, claimId, versions) | Host-only. Pass one actual M3.3 read's versions before releasing its text. Joins the matching memory head and persists the merged read set on the outstanding attempt. |

The memory adapter must associate every read with the correct execution and withhold the body if recording fails. Use the same actor, revision and group. An unused scope stays absent, verified absence is null. An already recorded revision cannot change. No automatic memory reads, final-answer scanning, private text logging or extraction.

## Transaction and delivery rules

- M3.2 withGroup holds the publication and lifecycle fence across target verification, the same work gate used by lifecycle.work, M2.4 authorization and synchronous SQLite callbacks. The final transaction checks the lifecycle generation and live rows again. All messaging writers must share this fence. M2.2 reserves sender plus requestId across operations. Operation belongs to RequestContent. SHA-256 over recursively key-sorted JSON and exact structural comparison preserve whitespace, Unicode, list order and field presence. Matching replay rechecks access and original work before returning the stored message ID.
- The messaging.* buckets hold immutable message records with original admin and targets, receipt keys, root pins, mutable counters, inbox, outbox, notification attempts, grants and outcomes. Insert-only IDs and UniqueRows enforce uniqueness. OwnerCommit or HostChain checks the complete fan-out before publication. The message, receipt, counters and all deliveries and hints commit together. Delivery grants, results and notification reservations are separate transactions. Full profile snapshot scans favor correctness and need scale testing.
- Use a Host scheduler after acceptance. There is no background loop. transport(sessionId, wake, requestId) must enqueue only the Wake object as payload, using the other arguments solely for routing and transport correlation. Return true for confirmed handoff. False or an exception leaves an attempt charged and pending. Explicit retry uses a fresh transport ID. A crash after reservation may spend an attempt without handoff. Never re-enter lifecycle or await worker execution in transport. The outer fence stays held during this bounded call, outside SQLite. Queue heads serialize by group and exact recipient binding. Production transport must serialize across groups per session and avoid preempting busy turns.
- Recovery rechecks identity, binding, original source, grant and chain. It does not authorize another execution. Paused and pending_rebind preserve the queue and allow outstanding recovery and result only for still-effective claimants. Removal and rejoin cannot revive old authority. Unknown is terminal. No result starts follow-on work. External effects have no exactly-once guarantee.
- Supply a complete BudgetPolicy. No numeric defaults. A root needs a policy to initialize the mandatory Commit budget with zero usage. Each reply spends one hop and the new delivery count. Each reply, wake attempt and first grant spends one rate event and its configured quota price. A private reply to the owner spends zero deliveries. Host now() defaults to Date.now and id() to randomUUID. Only rate resets on fixed half-open window rollover. Backward time, a changed policy, an invalid counter or crossing a window during authorization blocks charging. Recovery, receipts and results spend nothing.

## Queue advancement and private history

Acceptance records the full fan-out without reserving future grants. Other deliveries, replies and lost handoffs can spend the same budget later. The scheduler should try later IDs even when an older ID fails. A lone blocked attempt can remain queued until another request advances the queue.

During an authorized wake or first claim, queue.js checks earlier queued deliveries for the same group and exact binding. A grant in flight or an earlier runnable item blocks advancement. The Host can retire an ungranted predecessor on an independent chain only after validating its source, root, policy, counters and clock. Permanent insufficiency means used plus a mandatory cost strictly exceeds a non-resetting limit. Under the current contract direct first claim needs policy.costs.claim quota, zero new hops and zero new deliveries. Thus only quota.limit - quota.used < policy.costs.claim qualifies. Equality is funded. Wake is optional and charged separately. An ambiguous handoff cannot be repeated when prior charges already rule out a grant. Rate windows, suspension, missing or changed policy and unverified records never justify retirement.

The same transaction marks each spent predecessor cancelled, cancels pending hints and inserts messaging.retirements keyed by delivery ID with BUDGET_EXCEEDED, chain, operation, remaining and required quota. Confirmed notifications, attempts, receipts, original messages and spent counters remain intact. Retirement creates no grant, execution result or refund. If the successor reservation or grant fails, retirement rolls back too.

Private history and receipt replay join the reply author to the owner parent's sole target and original inbox recipient in the same group and chain. Both session and binding ID must match. Contradictions return FORBIDDEN even to an owner reading the inconsistent reply. Valid owner history survives membership changes.

## M4.2 handoff

Use triggerFacts(tx, row, adminSessionId, messageId) inside the protected dispatch workFacts lookup with the actual Host trigger. It returns current, location, message and originalBindingId after checking the original delivery. Direct owner-to-admin private roots, unmentioned public messages and explicit admin mentions qualify. It grants no authority. Run current M2.4 admin authorization and M3.2 work checks as well.

Reserve the shared sender/requestId namespace before repeating decomposition under the fence. Use ledger.js replay, snapshot, ancestry, charge and reserve with the stored trigger and atomic HostChain automatic branch. Extend the keys index, task provenance, queue ordering and delivery joins together for batches. M4.1 loads message sources only. Dispatch, cancellation and manual retry belong to M4.2. Require owner warning and acknowledgment, failed or unknown prior attempt, fresh key and linked delivery, same root, original binding, immutable prior memory and RetryCommit plus HostChain. Each retry costs one delivery, one rate event and the configured retry price. Charge any later wake and first grant separately.
