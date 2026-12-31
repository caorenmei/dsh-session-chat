# M4.2 implementation evidence

**Gate 4 pending independent review.** UC-10 and related UC-07/08/09/12/13 boundaries. See [API and integration](../../../src/host/dispatch/README.md) and [captured run](results.txt).

From the repository root on Windows with Node 25.9.0, using built-ins only, run

```sh
node --test --test-reporter=spec tests/host/dispatch evidence/v04/M4.2/messaging.mjs
node evidence/v04/M4.2/check.mjs
```

40 passed, 0 failed. The 15 dispatch tests cover atomic failure after staging writes, budgets and bounds, forged context, private and multi-hop triggers, concurrent replay and conflict, durable recovery, malformed stored batches, shared queues, independent outcomes, cancel races, owner warning and linked retries, suspension, rebind, revocation and memory. The other 25 run the unchanged M4.1 test source against the combined API. messaging.mjs redirects only its fixture import in the test process.

The dispatch fixture uses isolated .tmp/v04-m42-* storage, temporary test signing keys, SQLite, signed identity, access, runtime registry, lifecycle, work gate, memory and messaging. Test adapters supply runtime facts, execution contexts, external fencing, file scopes, planner, warning evidence, clock, IDs and transport. Reopen tests close the coordinator and store and use the same data directory. Fault injection throws inside the SQLite callback. No real credentials, profile, network or installation.

No production DSH integration, real planner or warning UI, transport scheduling across groups, power-loss testing, external fence proof, performance, packaging or bootstrap validation. The unified delivery code adapts M4.1 under dispatch. Review both when changing the delivery protocol.

SHA256SUMS covers implementation, tests, executable local dependencies and evidence excluding the manifest itself. check.mjs normalizes CRLF to LF before hashing. Regenerate with --write after a deliberate update.
