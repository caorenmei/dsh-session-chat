# M0.2 response to Gate 0 R5 · 2026-12-31

**Pending independent re-review.** The [R5 FAIL decision](../../../reviews/v04/G0-r5-review.md) remains in force. M1.1–M1.3 remain paused. Writes were limited to packages/contracts and evidence/v04/M0.2. No installations, credentials, DSH execution, staging or commits.

## R5 decision and acceptance criteria

The [unchanged probes](../../../tests/review/G0-r5-probes.mjs) reproduced [four mismatches, exit 1](r5-before.txt) from the [review log](../../../tests/review/G0-r5-results.txt). The [rerun](r5-after.txt) passed 30/30, exit 0. Only the four numbered outcomes below changed from true to false.

| Finding | Changed checks | Preserved controls |
| --- | --- | --- |
| R5-1 high · UC-07/08/09 | 13 changed caller and original binding, 14 claimed witness for cancelled delivery. HostChain matches supplied originals to the complete stored row. UniqueRows checks its claim and result facts. | 11 exact owner reply passes without new delivery, 12 changed caller fails. Public path and batch checks 15–26 unchanged. |
| R5-2 medium · UC-09/13 | 5 paused and 9 pending_rebind replacement recovery. HostChain checks the same stored grant for recovery and result. ClaimAccess and ClaimRead tie all local IDs to it. | 1–4 and 6–8 retain saved grants and reject replacement results. 10 rejects deleted recovery. |

[Verification](results.txt) covers the prior 48 tests and three [additional regressions](../../../packages/contracts/contracts.test.js), generation, drift, strict TypeScript, G0, RR, R3, R4 and R5. Message and batch recovery require no new charge. First claims reject IDs held by another delivery. The [contract](../../../packages/contracts/README.md) and generated declaration document these runtime checks. JSON shapes are unchanged. The Host remains responsible for snapshot completeness, omitted history, live authorization and serialized persistence. Prior sections record historical runs.

## R4 decision and acceptance criteria

Both findings follow from atomic creation in spec §§2, 6 and UC-07–10. The [unchanged probes](../../../tests/review/G0-r4-probes.mjs) reproduced [14 mismatches, exit 1](r4-before.txt) and reached [148/148, exit 0](r4-after.txt). Only the following numbered checks changed.

| Finding | Guard and controls | Newly rejected |
| --- | --- | --- |
| R4-1 high | HostChain joins all supplied path deliveries by message ID. Count only originals for empty public mentions. UniqueRows verifies successors. Explicit fan-out and either legal retry remain valid in 82–86. | 92, 97 |
| R4-2 high | TaskBatch checks binding consistency across dispatcher and tasks. Commit and HostChain share matchesBatch for reserved IDs, sources, tasks, exact targets, groups and chains. Same endpoint for multiple tasks passes 98–106. Chain mismatch still fails 142–143. | 108–110, 115–118, 123, 128, 133, 138, 148 |

Seven [regressions](../../../packages/contracts/contracts.test.js) also cover earlier hops, multiple successors, missing siblings, partial completion, unrelated older bindings, reserved IDs under changed sources and result submission. The [Host contract](../../../packages/contracts/README.md) and generated declaration add an internal result branch with the outstanding grant and snapshot. Automatic commits, reads and wakes can include a prior snapshot. Retry already requires one. No model input changed. Local RetryCommit has neither message scope nor a plan. HostChain must run against trusted source data. The Host verifies completeness, historical admin identity, live authorization and transaction ordering.

[Verification](results.txt) includes 48/48 tests, declaration drift and strict TypeScript checks, all 13 original outcomes, RR 132/132, R3 107/107 and R4 148/148. Earlier sections describe their respective historical runs.

## R3 decision and acceptance criteria

Both findings agree with [spec §§1, 6 and UC-08–10](../../../docs/v0.4/spec/v0.4-spec.md). The mandatory [HostChain transaction guard](../../../packages/contracts/index.js) has both the path and operation context. Local guards without the path retain their existing scope. Controls 99–104 still pass.

| Finding | Required invariant and implementation | Independent probe results |
| --- | --- | --- |
| R3-1 high | Before branching, HostChain MUST check the last message against the new or persisted batch admin. An owner DM must name that session. Public mentions must include it when nonempty. Retry also checks recorded trigger deliveries against scope and the dispatcher binding. | 94–98 changed from accepted to rejected across dispatch, wake, first claim, recovery and retry. Controls 13, 25, 32, 51, 67, 106 and 107 still pass. |
| R3-2 high | Every delivery in retry.before.inbox referencing a path message MUST match its group and chain. Use the existing ancestor map for the entire path, including a batch trigger. No delivery is inferred for an absent row. | 92 changed from accepted to rejected. Root and leaf mutations 91 and 93 remain rejected. Multi-hop 7, message retry 19 and unrelated chain 105 remain accepted. |

Four [new regressions](../../../packages/contracts/contracts.test.js) cover both endpoint directions, a different admin, multiple mentions, an earlier hop addressed to another session, exact trigger binding, and group and chain mutations at each hop. Only retry carries a complete snapshot. Wake, first claim and recovery test the supplied path and original delivery. The prior RR batch test used a positive trigger mentioning only ordinary member s for admin a. Section 6 reserves execution for mentioned sessions. The positive fixture now mentions a, all prior assertions remain, and the member-only input is a negative case. Reviewer scripts are unchanged.

Before editing, `node --test --test-reporter=spec` passed 37/37. From the root, `node tests/review/G0-final-probes.mjs` reproduced [six mismatches, exit 1](r3-before.txt). The [rerun](r3-after.txt) matches 107/107, exit 0. Only the six numbered outcomes above changed. [Full verification](results.txt) records Node v25.9.0, 41/41 tests, 103 validators, generation and drift check success, strict TypeScript 6.0.3 noEmit with zero diagnostics, 13 original outcomes as expected and 132/132 RR outcomes identical to rr-after.txt. Regeneration preserved index.d.ts byte for byte because the JSON shapes did not change.

Host integration must still verify the actual trigger, historical routing and grants, transaction ordering and private content isolation. JSON consistency checks cannot authenticate the supplied records or detect private text copied into free-form instructions.

## Earlier RR-1 and RR-2 response

Read the [reviewer output](../../../tests/review/G0-rereview-results.txt) and [unchanged probes](../../../tests/review/G0-rereview-probes.mjs). Before editing, ran `node tests/review/G0-rereview-probes.mjs` from the root, then `node --test` and `node generate.js --check` from packages/contracts. Generation passed and 32/32 tests passed. The [baseline](rr-before.txt) reproduced six mismatches and exit 1. The [RR rerun](rr-after.txt) has 132/132 matches, zero accepted controls in each identifier sweep and exit 0. Only the six defective numbered outcomes changed.

| Finding | Previously accepted, now rejected | Implementation and additional tests |
| --- | --- | --- |
| RR-1 | 16 owner with another root, 17 new answer as root, 18 session parent as root | AutomaticCommit checks both authors before branching by visibility and rejects a two-message cycle. Message and PublicRoomEntry reject parented owners. Commit pins owner IDs. HostChain checks the independently stored root, ordered path and operation. Tests cover private, direct, deeper public replies, broken paths, dispatch and wake. Controls 6, 15 and 19 still pass. |
| RR-2 | 23 owner source with another root, 127 private owner first read with another root, 128 public session first read as root | RetryCommit checks the unique source receipt, author and related chain facts alongside exact retry binding and session. ClaimRead binds the first charge to the actual author. HostChain joins immutable source, receipt and original target where applicable. Tests include session and batch retries, conflicting receipts, task instructions and uncharged recovery. Controls 20–21, 66, 70 and 84 still pass. |

**Required composition** is documented in the [contract README](../../../packages/contracts/README.md). HostChain is a new mandatory transaction guard with a generated declaration. Its nested checks cannot establish provenance alone. Probe 19 supplies no owner record, 126 only has the grant route and 130 only tests commit rows. These remain valid local checks. The Host must independently load the pinned root and path, enforce the complete combination and serialize the transaction. A fabricated but internally consistent snapshot cannot be authenticated by a JSON validator. No model-facing input gains a provenance field.

The earlier RR run recorded 37/37 passing on Node v25.9.0, 103 named guards, generated declaration agreement and TypeScript 6.0.3 strict noEmit with zero diagnostics. The [original probes](../../../tests/review/G0-probes.mjs) retain all 13 expected outcomes from the first response. P2, R0 and A1 return true. P1, P3, P4, R1–R4, U1, A2 and I1 return false. A1 checks lookup syntax only.

## Original Gate 0 findings


Run the full suite and unchanged probes below for each row. Test names in results.txt carry the probe IDs. The [contract README](../../../packages/contracts/README.md) specifies which guards must run together.

| Finding | Implementation and regression coverage |
| --- | --- |
| G0-1 high | Message/Commit enforce direction and zero delivery to owner. OwnerSend/OwnerCommit check the one human-selected session. AutomaticCommit checks the stored private human parent, original delivery, caller binding, visibility, chain and absence of mentions. P1/P2, OwnerSend, public routing and private claim recovery tests cover redirects, wrong/extra recipients, non-endpoints and visibility conversion. |
| G0-2 high | UniqueRows checks exact binding, source and chain, linear ancestry and retry receipt bijection. RetryCommit joins fresh request, warning, acknowledgment, exact live target, charged delivery and wake to before and resulting snapshots. R0-R4 and retry tests cover missing, duplicate, dangling, cyclic, successful, unknown, repeated and revoked/rejoined attempts. No retry reauthorization path. |
| G0-3 medium | DefaultSelection checks all definite states before filtering. U1 test covers mixed states, verified paused/pending members, unknown, removal, archive and cross-host candidates. |
| G0-4 medium | Message and PublicRoomEntry share attribution. P3/P4 test covers owner roots, parented session replies, missing and self parents. |
| G0-5 low | Identifier rejects C0, DEL and C1. I1 iterates the full ranges and neighboring printable characters. Safe path encoding remains mandatory. |

## Freeze choices and limits

- Automatic work and dispatch tests exercise mandatory Host policy, units, fixed windows, quota prices, exact charges and current roles. Host supplies every limit and price. RequestReplay tests compare full immutable arguments including operation even with matching digest.
- Claim tests separate active first grant from recovery and result recording on an existing binding without follow-on work. Suspension retains queued work. Proposed conservative choices pending confirmation include deferring memory mutations and denying revoked claimants further access. Memory tests distinguish unused scope, verified absence and versioned empty file.
- Pause/cleanup and earlier lifecycle tests cover overlapping causes, failed rebind, confirmed absence only, retained sessions, stale transitions and cleanup monotonicity. UI tests include cancellation and pane closure. Actual event ordering, lack of UI side effects, trusted read sets, authorization, root provenance, durable atomicity, policy rollover, signatures, handle behavior and crash recovery require Host integration and later gates. No live DSH build was tested.

## Commands from repository root in PowerShell

The existing VS Code compiler supplies TypeScript. The manifest records package SHA-256 hashes and evidence paths. Historical baseline logs are retained.

```powershell
$ErrorActionPreference='Stop'
$ts=(Get-ChildItem "$env:LOCALAPPDATA\Programs\Microsoft VS Code\*\resources\app\extensions\node_modules\typescript\lib\typescript.js" | Select-Object -First 1).FullName
$e=Join-Path $PWD 'evidence/v04/M0.2'
function Invoke-NodeCheck {
  node @args
  "exit $LASTEXITCODE"
  if ($LASTEXITCODE) { throw "Node exited $LASTEXITCODE" }
}
& {
  Push-Location packages/contracts
  try {
    Invoke-NodeCheck --version
    Invoke-NodeCheck generate.js
    Invoke-NodeCheck generate.js --check
    'generation and drift check passed'
    Invoke-NodeCheck --test
    Invoke-NodeCheck -e "const ts=require(process.argv[1]);console.log('TypeScript',ts.version);const p=ts.createProgram(['index.d.ts'],{strict:true,noEmit:true,target:ts.ScriptTarget.ES2022});const d=ts.getPreEmitDiagnostics(p);console.log('diagnostics',d.length);for(const e of d)console.log(e.messageText);process.exitCode=Number(d.length>0)" "$ts"
    Invoke-NodeCheck --input-type=module -e "import {names} from './index.js';console.log('Named validators',names.length)"
  } finally { Pop-Location }
  Invoke-NodeCheck tests/review/G0-probes.mjs
  $rr=Invoke-NodeCheck tests/review/G0-rereview-probes.mjs
  if (($rr -join [char]10) -cne ((Get-Content "$e/rr-after.txt") -join [char]10)) { throw 'RR changed' }
  'RR identical to rr-after.txt'
  $rr
  $final=Invoke-NodeCheck tests/review/G0-final-probes.mjs
  if (($final -join [char]10) -cne ((Get-Content "$e/r3-after.txt") -join [char]10)) { throw 'R3 changed' }
  $final
  $r4=Invoke-NodeCheck tests/review/G0-r4-probes.mjs
  if (($r4 -join [char]10) -cne ((Get-Content "$e/r4-after.txt") -join [char]10)) { throw 'R4 changed' }
  $r4
  $baseline=Get-Content "$e/r4-before.txt"
  $changed=1..148 | Where-Object { $baseline[$_-1] -cne $r4[$_-1] }
  "R4 changed checks $changed"
  if (($changed -join ',') -ne '92,97,108,109,110,115,116,117,118,123,128,133,138,148') { throw 'Unexpected changes' }
  $r5=Invoke-NodeCheck tests/review/G0-r5-probes.mjs
  $r5 | Set-Content -Encoding ascii "$e/r5-after.txt"
  $r5
  $baseline=Get-Content "$e/r5-before.txt"
  $changed=1..30 | Where-Object { $baseline[$_-1] -cne $r5[$_-1] }
  "R5 changed checks $changed"
  if (($changed -join ',') -ne '5,9,13,14') { throw 'Unexpected R5 changes' }
} | Set-Content -Encoding UTF8 "$e/results.txt"
$inventory = Get-ChildItem packages/contracts -File | Sort-Object Name | ForEach-Object {
  "$((Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash)  packages/contracts/$($_.Name)"
}
$paths = Get-ChildItem $e -File | Sort-Object Name | ForEach-Object { "evidence/v04/M0.2/$($_.Name)" }
($inventory + $paths) | Set-Content -Encoding UTF8 "$e/files.txt"
```
