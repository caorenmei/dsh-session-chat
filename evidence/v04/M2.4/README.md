# M2.4 · Host authorization and session self-check

2026-12-31 · Windows PowerShell host · Node v25.9.0 · Gate 2 pending independent review.

## Reproduction

From repository root, with built-in node:sqlite and no package installation.

```powershell
node --test --test-reporter=spec tests/host/access tests/host/tools
node evidence/v04/M2.4/check.mjs
```

[Recorded run](results.txt) exited 0 with 17 passes and no failures. [SHA256SUMS](SHA256SUMS) covers implementation, tests, evidence excluding the manifest, frozen runtime contracts, M2.3 fixture and Host identity/store dependencies. The verifier compares LF-normalized UTF-8 with Git clean bytes before hashing. Use --write only when regenerating evidence. Test durations vary.

## Coverage and limits

- [Access matrix and API](../../../src/host/access/README.md) and [tests](../../../tests/host/access/index.js) cover 27 operations across five caller categories, UC-06/07/08/09/10/11/13/14 authorization boundaries, private direction, generation checks, revocation, paused and pending restrictions, actor substitution, and write gating. An M2.2 SQLite test checks the synchronous state read, rollback and successful commit under a fixture outer transaction. The first local cleanup attempted removal before closure on Windows. The final test closes SQLite first.
- [Tool API](../../../src/host/tools/README.md) and [tests](../../../tests/host/tools/index.js) cover UC-06/12/13/14/15 projections with fake registry, caller, execution context and read spies, plus real M2.3 signing, discovery, lost access, removal, archive, absence and termination. The unchanged M2.3 fixture runs under ignored .tmp/v04-m24-* with disposable local key material and in-memory FileScopes. Snapshot comparisons include bytes and Host records.
- The tool follows the M1.1 DSH 0.4.0-rc.2 callback pattern and M1.3 membership visibility boundary. No DSH, browser, UI, real profile, network, bootstrap, package build or credentials used in this run. No live registration or production concurrency claim.
- Host integration must provide trusted caller resolution, complete association index, authoritative facts and the external generation fence across async verification and synchronous commit. Separate M2.2 and M2.3 integration tests do not establish distributed atomicity. M3 lifecycle and memory workflows and M4 stored chain, recipient and budget enforcement remain downstream.
