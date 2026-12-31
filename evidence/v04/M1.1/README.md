# M1.1 · Signed file identity and group_self_check

Local contract probe for [spec §§2–5, UC-03/06/15](../../../docs/v0.4/spec/v0.4-spec.md), with selected UC-07/12/14 observations. [G0 R6](../../../reviews/v04/G0-r6-review.md) supersedes the R5 pause in M0.2. Gate 1 requires separate evidence and independent review.

## G1-1 · isolated Web follow-up · 2026-12-31

[Raw CLI lines and selected Host/session events](runtime.ndjson) · [runner](../../../spikes/v04/identity/runtime/run.mjs) · [Host and adapter](../../../spikes/v04/identity/runtime/index.js) · [resolver](../../../spikes/v04/identity/runtime/scope.js) · [offline assertions](../../../spikes/v04/identity/runtime/verify.mjs). Gate 1 remains for independent review.

Windows, Node v25.9.0, Electron Node v24.22.3, installed DSH 0.4.0-rc.2. Final DSH_HOME and cwd parent were .tmp/v04-m11r-2Hw8PD. The first log row gives the executable, CLI arguments and absolute paths. The runner stages a Cordis Host bundle under profiles/web, allows only selected environment variables, redirects home, AppData and temporary paths, restricts Node socket names and rejects external LLM providers. This is process-level isolation only. Keep scratch homes private because DSH generates local secrets. Chrome 159.0.8154.108 was installed (PowerShell file version below). No browser was launched. The probe ran during Host apply, before the Web URL announcement. Anonymous loopback GET / returned 401. An exploratory runner expected 200 and failed on that 401. The final runner checks denial, redacts the CLI token and awaits child exit (PID 14248, SIGTERM). Only the final run is inventoried.

### Trust path

1. workspaceRegistry.create and sessionController.create, selectModel and prompt use three ordinary standard sessions. The in-memory LlmAdapter emits one tool-call-delta then stops on the next step. DSH selects the declared tool registered by tools.register(defineTool(...)). The shared execute(args, exec) reads exec.agent.session.id. No session ID is passed to the adapter as authority. Each events row projects sessionQuery.readSession for the prompted ID. Match its tool/call, tool/result and turn/end to delta and execute by call ID. The verifier checks both the rendered result and the callback session against this independent record.
2. The Host checks the Cordis ctx.baseUrl against the staged bundle's profile directory, exact Agent object equality in ctx.agents, workspaceRegistry.resolveBySession, archivedSessionIds and the independent standard session header. The same checks run for the admin on verified reads. This establishes ownership inside this running profile. The local executionHostId is a probe namespace derived from the profile URL within that process. It makes no cross-machine or persistent host-ID claim.
3. The tool runs as host-independent verification code. It explicitly checks workingDirectory.host(session), whose rc.2 local selection is undefined. Any selected remote or contradictory exec.host is refused before local file reads. workingDirectory.get supplies the current local path. ctx.fs.resolve, stat and processPath plus native realpath and device/file ID establish the directory. The directoryId hashes that exact tuple. The original header alone cannot track moves. The Host derives the signed seed root from the admin and verifies member co-location before publishing. Every read must match the pinned locator and root. ctx.fs checks containment and reads signed bytes under that root into a per-call snapshot for ProbeHost.identity. Only one known group g is in scope. The synchronous Target, Ed25519 keys, initial bindings, Host revision and bootstrap writes are probe fixtures. The runtime does not use toolFor.
4. DSH forwarded extra fields to execute. The frozen SelfCheckInput guard rejects them before lookup. ToolInvocation and SelfCheckOutput guards also run. A separate direct call to the registered definition without an Agent exercises missing context. All 13 other cases use model-driven DSH dispatch.

| Cases in log order | Result | Observation |
| --- | --- | --- |
| Empty execution context | PASS | CALLER_UNAVAILABLE |
| admin, member, shared | PASS | admin, member, none/no_binding at identical canonical cwd |
| forge-sessionId, forge-role, forge-cwd | PASS | outsider received INVALID_INPUT separately for each field |
| return, missing-binding | PASS | switching prompts back resolved member, hiding its signed file gave unknown/unreadable |
| remote | PASS | workingDirectory.setHost selected offline-probe with identical cwd, UNVERIFIED before filesystem resolution |
| move, missing-directory | PASS | setHost(null) then set to another directory, then removal after turn admission, both UNVERIFIED |
| alias, replacement | PASS | set through Windows junction canonicalized to original work and restored member, new directory at same path changed file ID and returned UNVERIFIED |
| Real remote I/O, cross-restart ownership and production sandbox writes | BLOCKED | no remote transport, durable keys or production writer in this probe |

Switching here means successive controller prompts to different sessions plus real Host directory and host changes. No UI switch or cold resume was tested. The offline handle is a stand-in selected through the real service. No remote daemon was contacted. The tests do not establish race-free reads under concurrent replacement, general discovery, production creation policy or durable revocation. The resolver refuses other locations even when potentially valid for a different group.

### Reproduction and G1-2

Run from the repository root in PowerShell. The first two Node checks are read-only. The live run overwrites runtime.ndjson with new IDs, times and paths. Refresh files.txt after an intentional evidence change. The last block builds a clean LF-only copy under ignored scratch, then runs both verifiers and the original suite there.

~~~powershell
(Get-Item "$env:ProgramFiles/Google/Chrome/Application/chrome.exe").VersionInfo.ProductVersion
node spikes/v04/identity/runtime/verify.mjs
node spikes/v04/identity/inventory.mjs
node spikes/v04/identity/runtime/run.mjs
node spikes/v04/identity/runtime/verify.mjs
node spikes/v04/identity/inventory.mjs --write
$copy = node spikes/v04/identity/inventory.mjs --lf-copy
Push-Location $copy
try {
  node spikes/v04/identity/inventory.mjs
  node spikes/v04/identity/runtime/verify.mjs
  node --test --test-reporter=spec spikes/v04/identity/identity.test.mjs
} finally { Pop-Location }
~~~

The [inventory generator](../../../spikes/v04/identity/inventory.mjs) covers both M1.1 trees recursively plus packages/contracts/index.js and schema.js, excluding files.txt itself. All inputs are UTF-8 text. SHA-256 uses CRLF converted to LF, retaining any BOM and final newline exactly as stored. This matches Git text normalization. The original results.txt and frozen contracts are unchanged.

## Original fixture suite


Windows PowerShell environment, Node v25.9.0, built-ins and the frozen repository contracts. No package install, network, credentials, DSH build or running profile. Each test generates its own key and removes its isolated workspaces under ignored `.tmp/v04-m11-*`.

[Final output](results.txt) records **20 passed, 0 failed, exit 0**. During development an isolated replay failed the test with actual role member, expected unknown. A stale canonical discovery copy was skipped for a caller in another directory. Checking both canonical and caller discovery now rejects that replay. The regression restores each document before replaying the next, then replays the entire old snapshot.

### Fixture observations

- The probe Host registers a unique target root per execution host and canonical directory pair within one profile. It maps an off-band session ID to a live target handle on every invocation. It checks root file identity and real path, rejects symbolic links and junctions on target directories, and compares the two opaque locator fields exactly. Tests exercise case-distinct directory IDs, identical directory IDs on different simulated hosts, real Windows junction substitution, copied workspaces and a signed discovery at a new location.
- The canonical target stores group.json, roster.json, discovery.json and all exact bindings. Other targets store discovery.json and their own bindings. Each root represents a scoped groups directory. The probe uses UTF-8 hex for group and session path components. Multiple sessions can share one directory. A directory association alone gives no role. Association candidates come from local group folders and independent Host membership/location records, including known missing folders.
- The dedicated ephemeral Ed25519 private key stays in process memory outside every workspace. The public pin and key ID are independent of files. Domain separation uses the dedicated key, protected suite name `Ed25519.DSH.identity.v04` and signed payload kind/version. The signature covers exactly `canonicalBytes(input)`. Encoding is unpadded base64url. The probe additionally requires compact JSON that round-trips byte-for-byte through Node JSON parsing and serialization. This rejects duplicate keys, invalid UTF-8, lossy numbers and also some otherwise valid formatting. Object property order can vary.
- Contract guards validate decoded shapes. Verification also joins the signed descriptor, exact roster, canonical and local discovery, admin binding and caller binding copies to the Host snapshot. A freshly signed contradictory claim fails too. Other members' remote files are outside the caller check. Revision advances on refresh, removal and rejoin. A Host revocation map retains prior binding IDs with removal revisions. Rejoin assigns a fresh UUID. Old binding files may remain after removal without granting membership.
- The Host fixture writes a signed canonical tombstone before recording terminal deletion. Historical files remain to simulate pending cleanup. Losing the tombstone file yields uncertainty while the independent terminal record continues blocking reuse. Confirmed admin absence plus verified files declares pending_rebind for ordinary members. Archive pauses the group, unknown status withholds verification, and no session is promoted.
- Only the bound tool closure receives decoded plain JSON model arguments. It uses the frozen tool input, ToolInvocation and output guards. It returns only groupId and own identity fields. Unrelated and nonexistent filters both return FORBIDDEN. An unresolved directory returns UNVERIFIED. Missing caller context returns CALLER_UNAVAILABLE. Missing or malformed required files yield unknown. A missing verification pin or signed discovery without a Host snapshot yields unknown with file_only. Verified absence of a binding gives none. The tests compare exact output, workspace bytes, modification times and Host records, and check that reads never repair missing files. No grants, memory reads, joins or UI actions are issued.

### Fixture-only limits

- ProbeHost, Target and Signer are fixture components. This suite supplies DSH facts directly. See the separate live run above for local caller and directory provenance. The suite label, encoding, layout and stricter disk decoder are local conventions beyond the contract shapes. The Host supplies complete trusted session and group facts. No production discovery or recovery index is established.
- Writes stage and flush a sibling file, recheck the prior SHA-256 or absence, then publish by exclusive hard link for creation or rename for replacement. This assumes a single synchronous Host writer and a local filesystem supporting these operations. Tests inject interruption and edits before publication and a mid-batch conflict. Mixed generations fail verification. No cross-file transaction, race-free OS compare-and-swap against external writers, directory durability, process crash recovery or restart persistence is demonstrated. Revision, revocation, file versions and deletion facts are in memory.
- No admin creation policy, actual deletion/cleanup, rebind, queue or access authorization is implemented. M1.2 handle/lifecycle and M1.3 Host+Client, delivery and browser integration remain separate. Icon rendering and Gate 1 acceptance are outside this evidence.

### Fixture source index

| File | Purpose |
| --- | --- |
| [files.mjs](../../../spikes/v04/identity/files.mjs) | Signatures, decoding, scoped file reads and publication |
| [host.mjs](../../../spikes/v04/identity/host.mjs) | Fixture generations, caller resolution, identity and readonly tool |
| [identity.test.mjs](../../../spikes/v04/identity/identity.test.mjs) | Isolated examples, fault injection and regression assertions |
