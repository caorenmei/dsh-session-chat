# M4.2 implementation evidence

## Gate 5 scheduler follow-up · 2026-12-31

Dispatch supplies its mixed history loader and event writer to the shared guarded wake methods. The scheduler reads eligibility without spending. A funded reservation still checks FIFO, writes retirements and task events atomically, and charges before handoff. [Combined fixture and unchanged G4 probes](scheduler-results.txt) passed 47/47 and 16/16 on Node 25.9.0. Run the listed G4 commands in a staged copy to contain probe scratch directories. [Mixed drain and restart coverage](../M6.1/README.md) retains the outstanding sibling. Gate 5 awaits re-review.

## Historical module evidence

**Gate 4 pending independent re-review.** UC-10 and related UC-07/08/09/12/13 boundaries. See [API and integration](../../../src/host/dispatch/README.md) and [captured run](results.txt).

From the repository root on Windows with Node 25.9.0, using built-ins only, run

```sh
node --test --test-reporter=spec tests/host/dispatch evidence/v04/M4.2/messaging.mjs
node --test --test-reporter=spec tests/review/G4-independent.mjs
node --test --test-reporter=spec tests/review/G4-probes.mjs
node evidence/v04/M4.2/check.mjs
```

47 passed, 0 failed. The 16 dispatch tests cover atomic failure after staging writes, budgets and bounds, forged context, private and multi-hop triggers, concurrent replay and conflict, durable recovery, malformed stored batches, shared queues, independent outcomes, cancel races, owner warning and linked retries, suspension, rebind, revocation and memory. The other 31 run the same M4.1 test source against the combined API. messaging.mjs redirects only its fixture import in the test process.

The dispatch fixture uses isolated .tmp/v04-m42-* storage, temporary test signing keys, SQLite, signed identity, access, runtime registry, lifecycle, work gate, memory and messaging. Test adapters supply runtime facts, execution contexts, external fencing, file scopes, planner, warning evidence, clock, IDs and transport. Reopen tests close the coordinator and store and use the same data directory. Fault injection throws inside the SQLite callback. No real credentials, profile, network or installation.

No production DSH integration, real planner or warning UI, transport scheduling across groups, power-loss testing, external fence proof, performance, packaging or bootstrap validation. The unified delivery code adapts M4.1 under dispatch. Review both when changing the delivery protocol.

## Gate 4 corrections

Both APIs are in the same [before](before.txt) and [after](after.txt) captures from the unchanged reviewer scripts. G4-independent went from 1/3 to 3/3 and G4-probes from 4/8 to 8/8. These are implementation reruns pending independent re-review.

G4-1 now preserves the original 4/5 spend while advancing the fresh request after restart. The reply-exhausted case keeps 5/5 spent. Regression tests cover failed handoffs, direct claims, duplicate attempts, exact limits, rate rollover, suspension, policy mismatch and transaction rollback. The mixed queue test also advances a task past a spent message and a new message past multiple spent replies and a task. G4-2 denies contradictory private reply reads and receipt reuse after rejoin and reopen while retaining valid owner history.

SHA256SUMS covers implementation, tests, executable local dependencies and evidence excluding the manifest itself. check.mjs normalizes CRLF to LF before hashing. Regenerate with --write after a deliberate update.
