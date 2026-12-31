# M1.1 · Signed file identity and group_self_check

Local contract probe for [spec §§2–5, UC-03/06/15](../../../docs/v0.4/spec/v0.4-spec.md), with selected UC-07/12/14 observations. [G0 R6](../../../reviews/v04/G0-r6-review.md) supersedes the R5 pause in M0.2. Gate 1 requires separate evidence and independent review.

## Run and evidence

Windows PowerShell environment, Node v25.9.0, built-ins and the frozen repository contracts. No package install, network, credentials, DSH build or running profile. Each test generates its own key and removes its isolated workspaces under ignored `.tmp/v04-m11-*`.

[Final output](results.txt) records **20 passed, 0 failed, exit 0**. During development an isolated replay failed the test with actual role member, expected unknown. A stale canonical discovery copy was skipped for a caller in another directory. Checking both canonical and caller discovery now rejects that replay. The regression restores each document before replaying the next, then replays the entire old snapshot.

Run from the repository root in PowerShell. Timings and therefore the log hash change on rerun.

```powershell
$e = 'evidence/v04/M1.1'
New-Item -ItemType Directory -Force $e | Out-Null
& {
  node --version
  node --test --test-reporter=spec spikes/v04/identity/identity.test.mjs
  "exit $LASTEXITCODE"
  if ($LASTEXITCODE) { throw "Tests failed" }
} | Set-Content -Encoding utf8 "$e/results.txt"
$files = @('spikes/v04/identity/files.mjs','spikes/v04/identity/host.mjs',
  'spikes/v04/identity/identity.test.mjs','evidence/v04/M1.1/results.txt',
  'evidence/v04/M1.1/README.md','packages/contracts/index.js','packages/contracts/schema.js')
$files | ForEach-Object {
  "$((Get-FileHash -Algorithm SHA256 -LiteralPath $_).Hash)  $_"
} | Set-Content -Encoding utf8 "$e/files.txt"
```

## Supported observations

- The probe Host registers a unique target root per execution host and canonical directory pair within one profile. It maps an off-band session ID to a live target handle on every invocation. It checks root file identity and real path, rejects symbolic links and junctions on target directories, and compares the two opaque locator fields exactly. Tests exercise case-distinct directory IDs, identical directory IDs on different simulated hosts, real Windows junction substitution, copied workspaces and a signed discovery at a new location.
- The canonical target stores group.json, roster.json, discovery.json and all exact bindings. Other targets store discovery.json and their own bindings. Each root represents a scoped groups directory. The probe uses UTF-8 hex for group and session path components. Multiple sessions can share one directory. A directory association alone gives no role. Association candidates come from local group folders and independent Host membership/location records, including known missing folders.
- The dedicated ephemeral Ed25519 private key stays in process memory outside every workspace. The public pin and key ID are independent of files. Domain separation uses the dedicated key, protected suite name `Ed25519.DSH.identity.v04` and signed payload kind/version. The signature covers exactly `canonicalBytes(input)`. Encoding is unpadded base64url. The probe additionally requires compact JSON that round-trips byte-for-byte through Node JSON parsing and serialization. This rejects duplicate keys, invalid UTF-8, lossy numbers and also some otherwise valid formatting. Object property order can vary.
- Contract guards validate decoded shapes. Verification also joins the signed descriptor, exact roster, canonical and local discovery, admin binding and caller binding copies to the Host snapshot. A freshly signed contradictory claim fails too. Other members' remote files are outside the caller check. Revision advances on refresh, removal and rejoin. A Host revocation map retains prior binding IDs with removal revisions. Rejoin assigns a fresh UUID. Old binding files may remain after removal without granting membership.
- The Host fixture writes a signed canonical tombstone before recording terminal deletion. Historical files remain to simulate pending cleanup. Losing the tombstone file yields uncertainty while the independent terminal record continues blocking reuse. Confirmed admin absence plus verified files declares pending_rebind for ordinary members. Archive pauses the group, unknown status withholds verification, and no session is promoted.
- Only the bound tool closure receives decoded plain JSON model arguments. It uses the frozen tool input, ToolInvocation and output guards. It returns only groupId and own identity fields. Unrelated and nonexistent filters both return FORBIDDEN. An unresolved directory returns UNVERIFIED. Missing caller context returns CALLER_UNAVAILABLE. Missing or malformed required files yield unknown. A missing verification pin or signed discovery without a Host snapshot yields unknown with file_only. Verified absence of a binding gives none. The tests compare exact output, workspace bytes, modification times and Host records, and check that reads never repair missing files. No grants, memory reads, joins or UI actions are issued.

## Limits and blocked integration

- ProbeHost, Target and Signer are fixture components. Real DSH caller provenance, session existence, profile ownership, authoritative alias/remount resolution, target sandbox permissions, remote I/O, key custody, rotation and recovery remain unverified. The suite label, encoding, layout and stricter disk decoder are local conventions beyond the contract shapes. The Host supplies complete trusted session and group facts. No production discovery or recovery index is established.
- Writes stage and flush a sibling file, recheck the prior SHA-256 or absence, then publish by exclusive hard link for creation or rename for replacement. This assumes a single synchronous Host writer and a local filesystem supporting these operations. Tests inject interruption and edits before publication and a mid-batch conflict. Mixed generations fail verification. No cross-file transaction, race-free OS compare-and-swap against external writers, directory durability, process crash recovery or restart persistence is demonstrated. Revision, revocation, file versions and deletion facts are in memory.
- No admin creation policy, actual deletion/cleanup, rebind, queue or access authorization is implemented. M1.2 handle/lifecycle and M1.3 Host+Client, delivery and browser integration remain separate. Icon rendering and Gate 1 acceptance are outside this evidence.

## Inventory and SHA-256

[files.txt](files.txt) records SHA-256 for this README, results.txt, the three source files below and both read-only runtime contract inputs. The manifest excludes itself.

| File | Purpose |
| --- | --- |
| [files.mjs](../../../spikes/v04/identity/files.mjs) | Signatures, decoding, scoped file reads and publication |
| [host.mjs](../../../spikes/v04/identity/host.mjs) | Fixture generations, caller resolution, identity and readonly tool |
| [identity.test.mjs](../../../spikes/v04/identity/identity.test.mjs) | Isolated examples, fault injection and regression assertions |
