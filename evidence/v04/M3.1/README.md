# M3.1 · Admin handle registry and startup barrier

Implementation evidence for UC-02, UC-12, UC-13, UC-14 and UC-16 at the runtime boundary. Gate 3 awaits independent review. [API and integration requirements](../../../src/host/runtime/README.md).

## Reproduce

Windows PowerShell at repository root, Node 25.9.0. Verify hashes before replacing either log. The manifest covers all files in the three M3.1 trees except itself, using UTF-8 with CRLF normalized to LF.

```powershell
node tests/host/runtime/inventory.mjs
node --test tests/host/runtime > evidence/v04/M3.1/results.txt
if ($LASTEXITCODE -ne 0) { throw "unit failure" }
node tests/host/runtime/smoke.mjs > evidence/v04/M3.1/smoke.txt
if ($LASTEXITCODE -ne 0) { throw "smoke failure" }
node tests/host/runtime/inventory.mjs --write
node tests/host/runtime/inventory.mjs
```

[Unit results](results.txt) exit 0, 17/17. Controlled ports cover duplicate and conflicting recovery, startup and close races, partial failure cleanup, foreign ownership before and during delete, missing and unresolved reads, dispose failure, delete failure and explicit retry, lost responses, stale IDs, creation rollback and release. Adapter tests check exact missing classification and a competing load during preset lookup.

[Web smoke](smoke.txt) exit 0. Installed DSH 0.4.0-rc.2, Electron 44.11.5 in Node 24.22.3 mode. Two standard sessions created with matching cwd and preset, listed via sessionController and released. After process restart the registry acquired one before ordinary loading. The controller loaded the other first and the second registry refused recovery without taking its handle. Both remained listed before deletion. Deleting the owned admin returned its exact ID, left one listed and produced an exact missing observation in a new registry. Both success markers preceded Web announcement. The runner terminated and awaited both CLI children (SIGTERM).

The [runner](../../../tests/host/runtime/smoke.mjs) manually stages a test bundle under a fresh ignored .tmp/v04-m31-* Web home. It supplies a minimal environment with isolated cwd, profile, user and temp directories. It uses the existing read-only M1.2 local socket guard, loopback ephemeral port and --no-open. Only fixture markers and process metadata are recorded. No install, external network, real credentials, current profile, prompts or browser. Scratch homes SN51rW (initial smoke) and lWS7If (final) remain ignored and may contain DSH-generated secrets. Do not publish them.

This verifies public APIs and preset timing with the fixture's injected services. Root package inclusion, bootstrap ordering in the final bundle, authenticated UI access during startup, Desktop, HMR, manager disable/re-enable and retained browser sessions remain unverified. No offline permanent-absence inference, group transition, archive policy, durable reconciliation or cross-service atomicity is claimed. M3.2 must keep unknown and failed deletion distinct from confirmed absence.
