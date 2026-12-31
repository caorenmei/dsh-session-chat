# M2.3 · Signed file identity

Windows PowerShell, Node v25.9.0, local offline run. [Results](results.txt) record exit 0 with 15 passed, 0 failed, 0 skipped. Gate 2 remains pending independent review.

Run from the repository root.

```powershell
node --test tests/host/identity
node evidence/v04/M2.3/check.mjs
```

[Implementation and integration requirements](../../../src/host/identity/README.md) · [Tests](../../../tests/host/identity/index.js) · [Fixture](../../../tests/host/identity/fixture.js) · [SHA256SUMS](SHA256SUMS)

- UC-03/06 checks actual Agent object selection against a synthetic registry, profile ownership, same-cwd nonmembership, multiple groups, missing files, status overlays, host ambiguity and bounded identity results. Native Windows junction and directory replacement exercise real directory IDs. No live DSH or remote daemon was used.
- UC-07/12/13/14 exercises generation retirement, fresh rejoin, archived and absent admin, original location rebind, terminal record, stale callbacks and retry after rejected termination commit. These are identity operations only.
- UC-15 exercises real Ed25519 generation and reload, separate Node verification, pin replacement, malformed and mutated envelopes, validly signed contradictions, wrong targets, isolated and whole-generation replay, mid-read changes, outages, publish interruption, competing writers and disposal. The first fixture run had five failures due to a missing slash byte in a hardcoded hex path. Correcting that test path restored the expected checks.
- Tests generate throwaway keys in isolated plugin directories beside simulated cwd under ignored .tmp/v04-m23-* and remove scratch after each case. No credentials, installs, network, bootstrap changes or store writes. Host records and FileScope CAS are in-memory fixtures. Production DSH resolution, ACLs, durable store, atomic transport behavior, offline termination, cross-file recovery, authorization and packaging require integration and separate verification.

The inventory covers both identity trees, this evidence tree except SHA256SUMS itself, and the two frozen runtime contract files. The checker converts CRLF to LF, retains final newlines and compares the normalized blob to Git clean-filter output without adding objects. After intentional changes regenerate with `node evidence/v04/M2.3/check.mjs --write`. Test timings vary.
