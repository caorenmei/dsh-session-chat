# M3.2 lifecycle and cleanup evidence · 2026-12-31

Gate 3 pending independent re-review. [Implementation and port assumptions](../../../src/host/lifecycle/README.md) · [Tests](../../../tests/host/lifecycle/index.js) · [Results](results.txt) · [Manifest](SHA256SUMS)

## Reproduction

Windows PowerShell at repository root, Node v25.9.0, no installation. The recorded run exited 0 with 34 passes, zero failures and zero skips.

```powershell
node evidence/v04/M3.2/check.mjs
node --test --test-reporter=spec tests/host/lifecycle
```

To deliberately refresh the log and UTF-8 LF-normalized hashes, redirect the second command to evidence/v04/M3.2/results.txt, check exit status, then run `node evidence/v04/M3.2/check.mjs --write` and verify again. Timings vary. Inventory includes all three M3.2 directories except SHA256SUMS and the imported Host and contract runtime sources.

## Coverage

- G3-2 covers close before startup, a shared barrier cancelled during resume, late handle disposal, closure during fence exit, disposal failure and retry, and fresh acquisition by a replacement. The unchanged R5 probe now reports rejected startup, zero live handles and NOT_READY after close.

- UC-02/07/12/13/16 use the real M2.2 SQLite store, ephemeral M2.3 Ed25519 keys and local files, M2.4 access and M3.1 registry on an in-memory runtime port. The tests create and remove private ignored .tmp/v04-m32-* fixtures. Each test switches cwd into its disposable workspace to keep the key separate.
- Command matrix, independent pause causes, archive, exact absence, contradictory or missing facts, foreign ownership, failed delete, multi-ID deletion, member loss, delayed callbacks, correlation conflicts and startup refusal. Rebind races another rebind or group deletion. Failed writes at each of five publication positions, invalid external generation before commit and interrupted rollback across SQLite reopen exercise recovery.
- UC-09/13 lifecycle boundary checks first claim against removal and admin loss, original grant recovery and submission under suspension, rejoin denial and unchanged queued work. The fixture supplies work rows. Messaging, HostChain and terminal result semantics await M4.
- UC-14/15 cover deletion from every retained state, signed offline marker before cleanup, preservation of sessions and unrelated files, cleanup retries after target and memory failures, tampering, old file replay and terminal restart. The memory callback is a spy. M3.3 owns group memory deletion.

## Limits

No live DSH was launched. The M3.1 port targets DSH 0.4.0-rc.2. No current profile, real credentials, network, UI, probe edits, bootstrap or package changes. Local conditional file operations assume the isolated fixture fence. Real atomic target operations, external generation fencing, remote filesystems, persistent deletion provenance, physical process or power loss, orphan-session reconciliation and production readiness remain unverified. Reopen tests simulate interruption by injected errors and retained durable intents. A conflicted rollback blocks recovery until trusted repair. Gate 3 requires independent review and M3.3 integration evidence.
