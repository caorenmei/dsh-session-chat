# Host access · M2.4

Import `createAccess` and the frozen list `operations` from `./index.js`. Node ESM, no runtime packages. Use a separate Host-owned provider for each entry point.

```js
const service = createAccess({ caller, identity, facts, transaction })
const decision = await service.authorize(exec, { operation: 'read_public', groupId })
const outcome = await service.write(exec, { operation: 'leave', groupId }, (tx, request) => {
  recordLeaveIntent(tx, request)
})
```

Both calls produce a frozen-contract AuthorizationResult. Never reuse a decision to read or write later. Check each read against the same stable snapshot as its projection. Use write for protected mutations. An exception from the transaction or application callback propagates to the Host for rollback or reconciliation. Map failures to bounded codes at external boundaries.

## Trust boundary

- Supply a decoded plain lookup containing AuthorizationRequest fields except caller. The service adds caller and validates the closed request. An owner provider authenticates the local owner out of band. Never expose that provider to tools or infer owner from missing execution context. Use the owner channel for internal wake scheduling only after authenticating the Host job.
- For sessions use [sessionPorts](../tools/README.md). The same profile and execution context must drive caller(exec), identity.discover(exec) and identity.query(exec, groupId). A successful self_check decision allows only the limited projection. All other session operations require current M2.3 EffectiveMember. The service derives no roles from store rows.
- facts(request, tx) is a synchronous Host lookup of independent current facts, scoped to the exact requested group and references. For standalone checks tx is undefined. Supply a coherent current snapshot. Return no facts on ambiguity. Never echo a requested target as proof. Supply groupId, effective state and adminSessionId including the historical admin during pending. For creation supply state new only for verified absence including no tombstone. Allocate a group ID before publication.
- For sessions include location and current (contract Recipient) for the authenticated live binding. Resolve both from the same accepted generation as M2.3. For send_private, retry and wake supply current for the exact target and targetIdentity from fresh M2.3 evaluation of that target. No model-provided witnesses.
- transaction(work) must serialize the entire async work(context) against lifecycle, session, file publication and binding changes. The context supplies fresh caller, identity and facts plus run(check) for the synchronous store transaction, e.g. check => store.transaction(check). Hold the outer fence through commit. Actor, association and identity are resolved again inside the fence. Inside run, facts must re-read authoritative rows through tx and reject changed generations, revocations, locator changes or stale external observations before the synchronous void apply(tx, request) runs. No I/O in the SQLite callback. The Host owns serialization and generation comparison because M2.3 Identity omits bindingId and revision. A bare SQLite transaction cannot fence asynchronous file or runtime checks.

## Operation matrix

Retained means active, paused or pending_rebind. Sessions includes the current effective admin. All unspecified combinations deny.

| Operations | Actor | State and additional facts |
| --- | --- | --- |
| self_check | runtime session | Associated IDs only, including none, unknown and deleted projections |
| create | owner | new |
| pause, resume, rebind | owner | active, paused, pending_rebind respectively |
| delete_group, retry_cleanup | owner | retained for deletion, deleted with cleanup pending for retry |
| delete_admin_session | owner | active or paused, targetSessionId equals current admin |
| add_member, remove_member | owner | active, non-admin targetSessionId matches eligibleSessionId for add or memberSessionId for removal |
| leave | ordinary member | active, self only |
| read_public, read_private | owner or sessions | retained, stored Message in facts.message for messageId, private limited to owner and endpoints. Omit ID only for a public-only collection |
| send_public, send_private | owner | active, private requires one targetSessionId |
| reply | sessions | active, explicit stored parent messageId, private owner root addressed to caller with matching originalBindingId |
| dispatch | admin | active, messageId of actual stored trigger, private addressed to caller or public with empty mentions or caller mentioned |
| claim, submit_result | sessions | exact InboxItem in item, current recipient and deliveryId for claim. First claim active and queued. Supply claimId for recovery or result, retained with matching outstanding Claim in grant |
| wake, retry | owner channel | active, exact item by deliveryId, queued for wake or failed/unknown for retry |
| cancel_task | owner | retained, exact batchId and taskId with status queued |
| read_group_memory, read_member_memory | owner or sessions | retained, member targetSessionId limited to self or owner with matching memberSessionId |
| write_group_memory, write_member_memory | admin for group, sessions for self | active, member targetSessionId must be self |
| correct_memory | owner | active, optional targetSessionId must match memberSessionId. Audit correction |

This layer decides actor and resource scope. M3 still verifies group-mode provenance, explicit owner actions, pause causes, deletion, idempotence, memory CAS and audit. M4 must load stored provenance and enforce the frozen HostChain, routing, complete effective recipients, automation limits, grant uniqueness and replay rules before effects or content release. In particular a public send check alone does not validate a recipient list. Retained grant recovery and results cannot start follow-on activity.

Run `node --test tests/host/access tests/host/tools` at repository root.
