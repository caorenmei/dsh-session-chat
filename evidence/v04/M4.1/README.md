# M4.1 implementation evidence

Gate 4 awaits independent review. Scope covers UC-08/09 and the suspension and removal boundaries of UC-07/12/13. See [API and invariants](../../../src/host/messaging/README.md) and [captured output](results.txt).

Run from the repository root with Node built-ins.

```sh
node --test --test-reporter=spec tests/host/messaging
node evidence/v04/M4.1/check.mjs
```

25 tests passed. The fixture uses isolated .tmp/v04-m41-* directories, ephemeral signing keys, M2.2 SQLite, M2.3 signed identity, M2.4 access, M3.1 registry, M3.2 lifecycle and work gate, and M3.3 memory. Runtime, target files, execution contexts, external fence, messaging clock, messaging IDs and transport are test adapters. The fault injection throws after staging writes inside the SQLite callback. Restart tests close and reopen the actual store.

Coverage includes routing, private isolation, trigger eligibility, multi-hop chains, replay and conflict, atomic rejection, counter boundaries, lost handoffs, grant recovery, terminal precedence, revocation races in both orders, suspension, rebind and immutable memory observations. No production DSH delivery, cross-group scheduling, distributed fencing, power-loss, performance, bootstrap, packaging, UI, dispatch batch or manual retry validation. No installation, network or current profile required.

SHA256SUMS covers implementation, tests, this evidence and executable local dependencies. check.mjs normalizes CRLF to LF before SHA-256. Use --write only to regenerate after a deliberate evidence update.
