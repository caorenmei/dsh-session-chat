# Host dispatch · M4.2

Use one ESM service per started lifecycle coordinator and exclusive profile store. See [M4.1](../messaging/README.md) for Host authentication, policy, target verification, scheduler, memory and transport requirements. [Gate 4 evidence](../../../evidence/v04/M4.2/README.md) awaits independent re-review.

```js
import { createDispatch } from './index.js'

const api = createDispatch({
  lifecycle, profileId, caller, sessionCaller, targetExec, transport, policy,
  id, now, trigger, planner, maxTasks, maxInstructionBytes, warningShown,
})
const outcome = await api.dispatch(adminExec, revision, input)
```

## Bootstrap and tool adapter

Use this facade for **all** messaging and task operations on the profile. It inherits M4.1 send, reply, message, room and pending. It supplies unified wake, claim, result and recordRead with the same signatures for both sources and their retries. M4.1 alone loads only message sources. Do not run its delivery methods alongside this facade. Preserve the M3.2 external fence across live identity, planning and publication. Never reenter lifecycle from a port. Bound planner time and response size in the adapter. Use strict decoded plain JSON, rejecting duplicate fields, invalid UTF-8, accessors and lossy values before passing data across these boundaries.

- Supply mandatory Host id() and now() returning fresh opaque IDs and safe nonnegative integer milliseconds. Supply a complete pinned BudgetPolicy and positive safe integer maxTasks and maxInstructionBytes. The byte bound applies independently to input and each proposed task in UTF-8. No numeric fallback.
- trigger(exec, groupId) returns { messageId, claimId } from the authenticated execution. Bind it to the real triggering claim, including on response recovery. An outstanding grant on an addressed message is required for new work. A matching receipt can be recovered after that grant completes. No model-selected trigger. A task claim cannot dispatch. The instruction can express the admin's decomposition request separately from the source message body.
- planner(instruction) returns an array of closed { sessionId, instruction } records. Its only input is the validated instruction. Keep the port free of execution side effects. Empty, oversized, duplicate session/instruction pairs, extra fields and ineligible endpoints fail the whole plan. Different tasks can share one exact ordinary member binding. Host resolves recipients and mints every work ID.
- warningShown(ownerExec, retryInput) verifies the owner channel displayed the warning for this exact request before acknowledgment. Require true and sideEffectsAcknowledged equal to true. Suggested UI text is “Retrying may repeat external actions, even when no result was received. Continue?” Collect confirmation before entering the fence. No agent may confirm on behalf of the owner.
- Pass Host lifecycle row.revision and authenticated execution separately. Keep ports, raw ledger, admin triggers, errors and receipts internal. Only DispatchInput is exposed to group_dispatch. Return the frozen failure shape or { ok: true, value }. No plan, clock, identity or policy from tool arguments.

## Operations and owner UI

| Call | Success value |
| --- | --- |
| dispatch(adminExec, revision, DispatchInput) | { batchId, taskIds } in plan order |
| progress(ownerExec, revision, groupId, batchId) | BatchProgress with latest delivery ID and status per logical task |
| cancel(ownerExec, revision, CancelInput) | { taskId, deliveryId, status } for the queued attempt cancelled |
| retry(ownerExec, revision, RetryInput) | { deliveryId } for the newly linked task or message attempt |

Show the per-task breakdown, including claimed (running), succeeded, failed, unknown and cancelled. Completion of one task leaves siblings untouched. Cancellation races the first grant under the same fence, including when the notification already left the Host. Refresh progress after ambiguous cancellation. Only failed or unknown attempts with no successor can advance. Reuse the same owner request ID after response loss. A new human authorization uses a separate owner send. A retry always preserves the old source, group, chain and binding and starts with empty memory observations. Revocation or rejoin blocks old work.

## Invariants

The coordinator serializes sender/request lookup before planning. Replay compares the complete RequestContent and digest and checks the referenced work and original trigger. M2.4 checks current dispatch authority before planning. The M3.2 work gate checks it again on commit. The shared SQLite transaction reserves counters, validates HostChain and writes the immutable automatic commit witness, task index, inbox, order, hints, events and receipt. Rejection rolls it all back. A crash after commit may lose the acknowledgment. Recover by replaying the unchanged request.

The messaging.batches and messaging.tasks records preserve original routing. Current statuses come from messaging.inbox. UniqueRows enforces grant, result and successor uniqueness. Reuse joins the stored trigger grant, root pin, message path, receipt, task index and deliveries, including retries. messaging.events records transitions with Host IDs and time. messaging.order places new attempts after the last committed message, breaking ties by insertion ordinal. This assumes append-only source and ordering records. Snapshot scans and repeated joins need scale testing.

Dispatch costs a hop, delivery per task, rate event and dispatch price. Retry costs one delivery, rate event and retry price. Notification and first grant spend separately. After commit the Host scheduler may call wake for eligible queued IDs. Only the delivery ID and claim hint enter transport. A task claim exposes only taskId and instruction. Recovery spends nothing. Suspension keeps outstanding grants usable for authorized recovery and results. No result, unknown status or cancellation triggers new activity. External actions can happen more than once. Cross-group serialization and busy-session handling belong to the trusted scheduler.

The facade uses [shared queue advancement and private history checks](../messaging/README.md#queue-advancement-and-private-history). Message, task and retry predecessors use the same ordering and mandatory claim cost. Each spent task is revalidated against the stored batch before retirement. Progress shows cancelled, messaging.events records the transition and messaging.retirements distinguishes budget exhaustion from owner cancellation. A cancellation grants no retry authority. An outstanding sibling keeps its grant.
