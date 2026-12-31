# Gate 4 independent review · M4.1 and M4.2 · 2026-12-31

**FAIL.** A valid multi-recipient send can permanently block later human requests to one binding. This alone blocks acceptance. A separate stored-record fault also exposed a private reply across membership generations. Return both findings to the M4 authors for correction and independent retest. Hold M5 integration that depends on reliable delivery or private history. The [execution plan](../../docs/v0.4/process/execution-plan.md#L44) allows independent panel, navigation and member-pane work under its own prerequisites. This review grants no M5 acceptance.

Reviewed commits `305f978` and `b22815eb468e0ba253a907e232dbb8656d9eb5c5` against [spec §6 and UC-07–13](../../docs/v0.4/spec/v0.4-spec.md#L56), [Gate 4](../../docs/v0.4/process/execution-plan.md#L61) and [frozen transactions](../../packages/contracts/README.md#L61). No production change was made.

## G4-1 · High · A permanently unaffordable message blocks a fresh chain

[New sample](../../tests/review/G4-independent.mjs#L17) and [observed output](../../tests/review/G4-results.txt#L532) reproduce this on both APIs with normal calls, confirmed transport handoffs and no storage fault.

1. Use the fixture policy with quota 5, wake price 1 and first grant price 2. Send a public owner message mentioning a and b. Wake a, claim and submit success. Wake b. The chain has spent 4 of 5.
2. Send a separate private owner message to b. Close the coordinator and SQLite store, advance 1,000 rate windows and reopen.
3. The old b claim fails with `BUDGET_EXCEEDED`. The new wake and claim both fail with `CLAIM_DENIED` despite usage 0 of 5 on their chain. Both rows stay queued. Only the two original hints reached transport. A [second reproduction](../../tests/review/G4-results.txt#L586) exhausts the old quota entirely via reply, before its first wake.

[Charging](../../src/host/messaging/ledger.js#L117) correctly resets only rate. The last unit can never pay for a grant. [Messaging head](../../src/host/messaging/delivery.js#L17) at lines 39 and 82 and [dispatch head](../../src/host/dispatch/history.js#L28) at [delivery lines 21 and 64](../../src/host/dispatch/delivery.js#L21) reject later work behind any earlier queued item for that binding. [Cancellation](../../src/host/dispatch/commands.js#L164) requires a batch task. A queued message cannot submit a result or qualify for retry. Consequently a spent chain can also strand later tasks on the combined queue. Scheduler retries cannot resolve this.

Retest that the Host prevents or safely retires permanently unclaimable work and lets a funded independent request proceed, including after restart and failed handoffs. Preserve a single outstanding grant, normal FIFO for runnable work, temporary rate waits, suspension, immutable costs and historical records. Do not replenish quota or infer execution.

## G4-2 · High impact under a stored-record fault · Private reply author disagrees with the original endpoint

[Replayed fault probe](../../tests/review/G4-probes.mjs#L88) and [output lines 592 and 599](../../tests/review/G4-results.txt#L592). Send privately to a, record a's private reply, remove and re-add a. Both old reads initially fail. In the isolated store change only the reply record's `author.bindingId` to the new generation from a fresh delivery. The parent and its original inbox still identify the old binding. Both APIs deny the parent yet return the old reply body and accept replay of its receipt under the new generation. This requires an inconsistent Host record. Ordinary rejoin alone did not disclose content.

[Ledger lines 59–63 and 89–99](../../src/host/messaging/ledger.js#L59) compare session IDs across the private edge and check each message's targets separately. They never join the reply author binding to the parent's original recipient. [Visibility and replay lines 14 and 53](../../src/host/messaging/messages.js#L6) then trust the contradictory author. [Dispatch inherits both paths](../../src/host/dispatch/index.js#L33). Enforce the original private endpoint and generation on reuse as at creation. Retest both reads and receipt recovery after reopen, with valid owner history and normal revocation controls.

## Other reviewed behavior

| Area | Evidence and judgment |
| --- | --- |
| UC-08 routing and replay | [Publication](../../src/host/messaging/messages.js#L36) and [gate](../../src/host/messaging/gate.js#L14) use trusted owner/session facts, exact target resolution, empty mentions to admin, all-or-none mentions and explicit parents. Private replies have no agent fan-out. Public projection excludes private data. [Replay](../../src/host/messaging/ledger.js#L24) checks stored digest and complete decoded content including operation, whitespace, array order and optional fields. Shared sender keys, concurrent replay and rollback passed. G4-2 qualifies private history. |
| UC-07/09/11–13 delivery | [Work gate](../../src/host/lifecycle/work.js#L22), [lifecycle fence](../../src/host/lifecycle/index.js#L494), [access](../../src/host/access/index.js#L52) and [store](../../src/host/store/index.js#L61) serialize current-generation checks and writes. Hints carry delivery ID and claim hint only. Lost handoffs retain charges. Duplicate claims recovered one grant. First terminal persisted, changed details conflicted and unknown caused no automatic rerun. Pause and pending retained authorized recovery/results without new activity. Removal, rejoin, memory snapshots, missing policy, rollover and restart were exercised. G4-1 qualifies queue progress. |
| UC-10 dispatch | [Commands lines 31–120](../../src/host/dispatch/commands.js#L31) require current admin and a trusted addressed message grant before new planning. Closed bounded proposals, duplicate pairs, ineligible members, complete budget and final HostChain are checked before publication. Concurrent matching calls shared one plan. Invalid final targets and late write faults left no partial batch or wake. [History](../../src/host/dispatch/history.js#L42) joins trigger, path, original bindings, task index, deliveries and successors. Missing sibling prevented reuse. Retried admin trigger and completed-grant replay passed. |
| Outcomes and retry | [Commands lines 123–187](../../src/host/dispatch/commands.js#L123) preserve per-task outcomes, cancel only queued work, require owner warning and affirmative acknowledgment for a new retry and link a single fresh successor to failed/unknown work. Competing retries, rollback, cancellation races and no duplicate confirmed hints passed. The facade shares messaging publication, context, ledger and contracts but has separate delivery code. Keep running messaging tests through both APIs. |

## Scope and reproducibility

The workspace already contained untracked `G4-probes.mjs` and `G4-results.txt`. I left the former intact, reran it and appended independent output beginning at [line 327](../../tests/review/G4-results.txt#L327). Earlier output is excluded from the verdict. My additional source is `G4-independent.mjs`. The [scope check](../../tests/review/G4-results.txt#L331) shows 24 additions confined to the two modules, author suites and evidence since `a75ef2e`, no tracked working diff and no contracts diff since `619ff19`.

[G0 R6](G0-r6-review.md), [G1 R2](G1-rereview.md), [G2](G2-review.md) and [G3 R3](G3-r3-review.md) passed within their stated boundaries. The required G3 runtime digest matches both M4 manifests. [M3 inventories](../../tests/review/G4-results.txt#L459) now verify 10, 20 and 23 files, including the two previously stale downstream lists. Contract declaration check and 51 tests passed.

Run from repository root with Windows Node 25.9.0, SQLite 3.51.3. For the captured runs each test command used absolute input paths with cwd and DSH_HOME in a temporary tests/review/G4-* directory. Manifest checks ran from root without write flags. Fixtures used only local temporary stores, ephemeral keys and adapter doubles.

```sh
node evidence/v04/M4.1/check.mjs
node evidence/v04/M4.2/check.mjs
node --test --test-reporter=spec tests/host/messaging
node --test --test-reporter=spec tests/host/dispatch evidence/v04/M4.2/messaging.mjs
node tests/host/runtime/inventory.mjs
node evidence/v04/M3.2/check.mjs
node evidence/v04/M3.3/check.mjs
node packages/contracts/generate.js --check
node --test --test-reporter=spec packages/contracts/contracts.test.js
node --test --test-reporter=spec tests/review/G4-independent.mjs
node --test --test-reporter=spec tests/review/G4-probes.mjs
```

[M4 manifests](../../tests/review/G4-results.txt#L367) verified 28 and 35 files. [Messaging](../../tests/review/G4-results.txt#L373) passed 25/25. [Combined](../../tests/review/G4-results.txt#L408) passed 40/40 including the same 25 cases through dispatch. [New sample](../../tests/review/G4-results.txt#L532) passed 1/3 and [pre-existing probes rerun](../../tests/review/G4-results.txt#L585) passed 4/8. Six failures represent the two findings across both APIs. Rerun these and adjacent regressions after fixes. Real DSH transport, cross-group scheduling, planner, UI, bootstrap and production integration remain later work. No installation, network, credentials or current profile were required.
