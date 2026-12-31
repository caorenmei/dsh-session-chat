# M4.1 implementation evidence

## Gate 5 scheduler follow-up · 2026-12-31

The shared queue now handles owner inspection, priced wake and cold recovery for both loaders. Repeated scheduler attempts must leave the first-claim price available. Standalone pending wake retains Gate 4 pricing. Only the guarded successor transaction can retire a spent predecessor. [Messaging, dispatch and recovery](scheduler-results.txt) passed 48/48 on Node 25.9.0. [Drain tests and probe outcomes](../M6.1/README.md) include rollback, suspension and rollover. Gate 5 awaits re-review.

## Historical module evidence

Gate 4 awaits independent re-review. Scope covers UC-08/09 and the suspension and removal boundaries of UC-07/12/13. See [API and invariants](../../../src/host/messaging/README.md) and [captured output](results.txt).

Run from the repository root with Node built-ins.

```sh
node --test --test-reporter=spec tests/host/messaging
node --test --test-reporter=spec tests/review/G4-independent.mjs
node --test --test-reporter=spec tests/review/G4-probes.mjs
node evidence/v04/M4.1/check.mjs
```

31 tests passed. The fixture uses isolated .tmp/v04-m41-* directories, ephemeral signing keys, M2.2 SQLite, M2.3 signed identity, M2.4 access, M3.1 registry, M3.2 lifecycle and work gate, and M3.3 memory. Runtime, target files, execution contexts, external fence, messaging clock, messaging IDs and transport are test adapters. The fault injection throws after staging writes inside the SQLite callback. Restart tests close and reopen the actual store.

Coverage includes routing, private isolation, trigger eligibility, multi-hop chains, replay and conflict, atomic rejection, counter boundaries, lost handoffs, grant recovery, terminal precedence, revocation races in both orders, suspension, rebind and immutable memory observations. No production DSH delivery, cross-group scheduling, distributed fencing, power-loss, performance, bootstrap, packaging, UI, dispatch batch or manual retry validation. No installation, network or current profile required.

## Gate 4 corrections

Both APIs are in the same [before](../M4.2/before.txt) and [after](../M4.2/after.txt) captures from the unchanged reviewer scripts. G4-independent went from 1/3 to 3/3 and G4-probes from 4/8 to 8/8. These are implementation reruns pending independent re-review.

G4-1 now preserves the original 4/5 spend while advancing the fresh request after restart. The reply-exhausted case keeps 5/5 spent. Regression tests cover failed handoffs, direct claims, duplicate attempts, exact limits, rate rollover, suspension, policy mismatch and transaction rollback. G4-2 denies contradictory private reply reads and receipt reuse after rejoin and reopen while retaining valid owner history.

SHA256SUMS covers implementation, tests, this evidence and executable local dependencies. check.mjs normalizes CRLF to LF before SHA-256. Use --write only to regenerate after a deliberate evidence update.
