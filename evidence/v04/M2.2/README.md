# M2.2 implementation evidence · 2026-12-31

Gate 2 pending independent review. Covers storage prerequisites for UC-09, UC-10, UC-13 and UC-16. No end-to-end use case or authorization claim. Changes are confined to [store](../../../src/host/store/README.md), [tests](../../../tests/host/store/index.js) and this evidence directory. No contract, manifest, loader or dependency changes.

## Reproduce on Windows

From the repository root with Node v25.9.0 and DeepSeek Harness installed under %LOCALAPPDATA%/Programs/DeepSeek Harness, run

```powershell
node --test tests/host/store
node evidence/v04/M2.2/check.mjs
```

The second command verifies [SHA256SUMS](SHA256SUMS) against exact UTF-8 LF files. To intentionally refresh [results](results.txt) and hashes, run `node evidence/v04/M2.2/check.mjs --write`. This runs the same test directory under both Node and the installed executable with ELECTRON_RUN_AS_NODE=1. DSH version comes from its bundled package. Test durations vary. The manifest excludes itself. Scratch directories under ignored .tmp/v04-m22-* hold synthetic data only. No DSH profile startup, network, login or credentials.

## Observations

- 13 passed, 0 failed on each of Node v25.9.0 with SQLite 3.51.3 and DSH 0.4.0-rc.2 Electron 44.11.5 Node v24.22.3 with SQLite 3.54.1.
- FIFO updates, close drain, expired methods, validation failures, duplicate keys, immutable audit and receipts, cross-operation conflicts, same-process and child-process contention exercised.
- Synthetic v1 fixture made by removing v2 objects and resetting both markers. A duplicate committed reference fails index creation after trigger DDL. Original bytes remain identical and the backup opens with both rows. Successful upgrade retains data and produces one backup across two opens.
- Future schema, mismatched version, missing trigger, empty and malformed main files, malformed journals and a changed checksum in a real hot journal were refused.
- [Child](../../../tests/host/store/crash.mjs) writes a synchronous marker and kills itself without close. Windows reported exit 1 and null signal. After acknowledged commit the row and audit survived. Before commit both changes disappeared. Cache spill grew the main file from 32,768 to 8,839,168 bytes before death. Reopen restored the original value and no spill rows remained.

## Limits

Process termination on this Windows filesystem does not simulate power failure, faulty fsync, torn sectors, disk exhaustion or interrupted migration backup. Corruption tests cover detectable damage, not authenticated storage. Exclusive locking, synchronous I/O and full startup checks need workload testing. No real Host plugin lifecycle, deployment path, profile ACLs, live identity or messaging integration tested. The root package still stages only M2.1 files. See the module README for integration and recovery responsibilities.
