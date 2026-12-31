# M3.3 memory evidence · 2026-12-31

Gate 3 pending independent re-review. [API and policy](../../../src/host/memory/README.md) · [Tests](../../../tests/host/memory/index.js) · [Fixture](../../../tests/host/memory/fixture.js) · [Results](results.txt) · [Hashes](SHA256SUMS)

Windows PowerShell, Node v25.9.0, repository root. The recorded test process exited 0 with 12 passes, zero failures and zero skips. No DSH runtime was launched. No installation, network, real credentials or current profile. The fixture creates ephemeral identity keys and a private SQLite store in ignored .tmp/v04-m33-* directories and cleans them up.

```powershell
node evidence/v04/M3.3/check.mjs
node --test --test-reporter=spec tests/host/memory
```

The checker hashes UTF-8 with CRLF normalized to LF across the memory implementation, tests, evidence except SHA256SUMS, imported Host sources and contract runtime. To regenerate, redirect the test command to evidence/v04/M3.3/results.txt, verify its exit code, then run the checker with --write and verify again without arguments. Timings vary.

## Scope and limits

- UC-11 and UC-15 exercise real M2.2 store, M2.3 signatures and native locator resolution, M2.4 access and M3.2 lifecycle. Two local workspaces simulate distinct execution hosts. Tests cover encoded hostile IDs, cross-session denial, target policy, hard-link rejection, CAS races, external edits, encoding, absent and empty files, owner correction audit and interrupted publication.
- UC-12–14 and G3-1 cover read-only pause and pending rebind from both active and owner-paused groups. Denied writes preserve bytes, heads and audit. Both unchanged R8 cases now return PENDING_REBIND with no audit phases and original bytes. Tests also cover stale lifecycle and file revisions, new admin continuity, owner correction after rebind, removal and rejoin, durable pending deletion, restart, conditional retry and terminal refusal. M2.4 and frozen contracts are unchanged.
- The fixture supplies synthetic runtime and caller facts and a synchronous filesystem adapter. Its local checks and staged rename simulate conditional operations only within the test process. Real DSH permissions, external fencing, remote hosts, OS redirect races, power loss and production integration are unverified. Lost publication acknowledgment requires audit reconciliation. Task read accounting belongs to M4.
