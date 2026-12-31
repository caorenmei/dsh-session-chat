# M7.3 · Local release candidate · 2026-12-31

**PARTIAL. Gate 6 pending independent re-review.** Source baseline `5d9956b414d849ad0cc13ca75d0d3b8eb1779639`. The M7.1 and M7.3 command logs share one fresh build, package and release suite run. Windows 10.0.19045, Node 25.9.0, npm 11.12.1, installed DSH 0.4.0-rc.2, bundled pnpm 11.28.5 and headless Chrome. No real profile, credentials, remote downloads, publication or upload. [Gate 5 R2](../../../reviews/v04/G5-r2-review.md) applies to controlled local integration only.

| Check | Verdict | Observations and limits |
| --- | --- | --- |
| Source and package | PASS | [Commands](results.txt) validated both entries. Check and test each passed 7/7. Release tests passed 4/4 with no skips. Offline npm pack repeated identical bytes. |
| Clean local installation | PASS | [Live log](live.txt) starts with an empty DSH_HOME. The manager registered the absolute tarball once. All 41 installed file hashes matched before and after installing the external adapter. Zero packages downloaded. No product overlay. |
| Host and Client | PASS | Chrome opened the empty Groups panel. Authenticated same-origin owner commands created an active group, its administrator, one public message and one delivery. HTTP 200 ready, one administrator handle and eight distinct group tools. |
| Restart and persistence | PASS | A fresh Chrome profile and Host instance reopened the same Web profile with provisioning off. The panel displayed the same group ID. Group revision, administrator, message ID and body, policy bytes and queued delivery ID persisted. |
| Installed manager disable and enable | PASS | On the retained page the entry and panel disappeared and POST returned 405. A disabled cold start had neither UI nor handle, zero group tools and POST 405. Re-enable returned HTTP 200 with at least one of the entry or panel present. The retained-page probe cannot distinguish them. Handle and tool counts were sampled before toggling. Immediate release, reacquisition and ownership remain unverified. Cold restart restored panel, handle and eight tools. Both selections persisted in the manager manifest. The seed used owner POSTs. No create-form submission or delivery completion was tested. |
| SIMULATED upgrade and rollback | PARTIAL | Both manager replacements passed, including cold boots, all 41 hashes, selected dependency, data and policy. Only root package version changed. No historical code, schema migration, incompatible downgrade or previous release is represented. |
| Artifact grant and privacy regressions | PASS | [9/9](regress.txt) on a separate fresh extraction with only test files added. Three unchanged R2 delayed callback cases and six integration cases include private access, owner authentication, forged inputs, visibility and stale targets. These use fixture ports. |
| Legacy claims | PARTIAL | The test rejects duplicate claimed inbox rows for one session conservatively, including a synthetic positive control. Read-only stopped stores showed one queued delivery each and no overlaps. No legacy repair tested. |
| Cleanup | PASS | Seven Web launches, seven Chrome closures, seven Host exits 0 and seven refused loopback connections. The external test bundle awaits disposal of each active Groups fiber before exiting the enclosing CLI. Both homes were removed. The separate M7.1 smoke test uses process termination and also checks listener closure. |
| GitHub and CI | BLOCKED | Local YAML parser and local commands passed. No remote repository run, hosted CI result or GitHub release download. A real authorized repository, green workflow and immutable release asset with verified digest are needed to repeat this matrix. |
| Desktop, development HMR and real login | BLOCKED | Installed Web bundle changes cover the manager only. Repeat the [M6.1 E4 procedure](../M6.1/README.md) with isolated Desktop OS data, supported development launcher and separately authorized test account. Verify retained views, cancellations, handle ownership, routes and single tool registrations during startup and reload. |
| Distribution and review | BLOCKED | Owner license decision, independent Gate 6 review and separate publication authorization remain outstanding. |

## Artifacts

The [acceptance runner](../../../tests/release/accept.mjs) calls [pack](../../../tools/release/pack.mjs) on the current checkout. Local ignored directory `.tmp/v04-m73-lOTjEF/` contains these raw archives.

| File | SHA-256 |
| --- | --- |
| [dsh-groups-plugin-0.4.0.tgz](manifest.json) | `21b4416d4fa353441eb93b184e52486f41923ffa9dad68e8d652cce681d5e7a4` |
| [SIMULATED dsh-groups-plugin-0.4.0-rc.1.tgz](simulated.json) | `4e0842beef42001f64ba4773f95cf77a93be5ffe86b1c5ea63e2918dcf88bd54` |
| m71-local-0.0.1.tgz, test only | `8bd3c770833a2603c9bca059a4ee6373e50e0cdfd74254c592a4fcebb9c92b53` |

The standalone pack command produced the same current hash under `.tmp/v04-m73-qd4AsZ/`. The two linked manifests give every path and hash. The simulation repacks a copy of the extracted candidate with root version 0.4.0-rc.1. Contracts and all runtime bytes stay unchanged. Never distribute this fixture.

The prior candidate adb9cb6c… and simulation f0e88491… are historical. Their captures remain in Git at 5d9956b. Only README.md changed among the 41 candidate file hashes.

## Documentation comparison against [G6](../../../reviews/v04/G6-review.md)

No remaining contradiction found in the four reviewed areas. This is an implementation comparison, pending independent review.

- Guide §3 matches messaging/messages.js and queue.js. One sender/request key yields one message receipt, with separate deliveries per target. Recovery can repeat an unclaimed hint. Re-reading a grant gives no new authority. A successful send clears the client retry key. External effects can repeat.
- Guide §§1 and 6 match integration/index.js, local.js, identity/documents.js and memory/files.js. The profile holds groups-host.json and groups-v04. Fresh provisioning requires true. Restart used false. The local verifier checks the guide JSON against the extracted policy validator and exercises both hex paths. The Web fixture uses its own quota unit and no planner.
- Guide §§2 and 5 match client/index.js and integration/ui.js, work.js and workflows.js. Create takes a workspace. The owner sends a message. Only the administrator dispatches from a current claimed message. The four planner bounds require positive safe integers. The verifier tests the example bounds with a stub and checks rejection without groupPlanner. This does not test model output quality.
- Both guide links and all seven notes links resolve, including direct M7.3 references. Installed Web, simulated transitions and outstanding platform work are distinguished. The extracted README has no relative links. Strict sandbox and remote filesystem equivalence, real model planning, legacy recovery and a genuine predecessor or first-release decision remain open.

## Offline reproduction from repository root

~~~powershell
$env:npm_config_offline='true'
$env:M71_REQUIRE_DSH='1'
git rev-parse HEAD
node --version
npm --version
node tools/release/pack.mjs
npm run build
npm run check
npm test
node --test tests/release/*.test.mjs
$env:ELECTRON_RUN_AS_NODE='1'
& "$env:LOCALAPPDATA/Programs/DeepSeek Harness/DeepSeek Harness.exe" tests/release/workflow.cjs
Remove-Item Env:ELECTRON_RUN_AS_NODE
node tests/release/regress.mjs
node tests/release/accept.mjs
# After recording fresh results and live logs
& ./evidence/v04/M7.3/cleanup.ps1
node evidence/v04/M7.1/check.mjs
node evidence/v04/M7.3/check.mjs
node evidence/v04/M7.3/check.mjs --local
~~~

[Live harness](../../../tests/release/live.mjs) uses the installed executable in Electron Node mode. For each fresh home it sets HOME, USERPROFILE, application data, temporary paths and DSH_HOME to scratch, DSH_INSTALL_DIR to the bundled SDK, a loopback registry and the local socket preload. Chrome uses an isolated profile, dead proxy and blocked external DNS. The CLI invocations below show argument expansion for each absolute archive path.

~~~powershell
$app="$env:LOCALAPPDATA/Programs/DeepSeek Harness"
$cli=@('--expose-internals','--require',"$PWD/spikes/v04/integration/local.cjs","$app/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js")
& "$app/DeepSeek Harness.exe" @cli plugin --profile web add $absoluteTgz --offline --ignore-scripts
& "$app/DeepSeek Harness.exe" @cli --profile web --host 127.0.0.1 --port 0 --no-open
~~~

Use the runner to supply the isolated environment and absolute paths. It installs the product first and the separate credential-free adapter second. The runner writes `profiles/web/groups-host.json` with `provision:true` for first boot only. Its explicit **test-only** BudgetPolicy sets hops 6, deliveries 20, rate 30, quota 100, windowDurationMs 60000, quotaUnit test and costs wake 1, claim 2, reply 3, retry 2, dispatch 5. These are not product defaults.

1. Install 0.4.0, seed through the owner route, close Chrome, dispose Groups and stop Web. Set provision false. Restart and check persistence. The [external controller](../../../tests/release/control.js) calls `ctx.get('pluginManager').setBundleEnabled('@dsh-groups/plugin',false)`. Restart disabled, call the same method with true, then restart enabled.
2. In a second new home install SIMULATED rc.1 and the adapter. Seed, stop and turn provisioning off. Run the same offline add with 0.4.0, verify registration and files, boot, compare state and stop. Repeat add with SIMULATED rc.1 and verify again. No database restoration or re-seeding between versions.
3. After each stop read `groups-v04/store/host.sqlite` read-only. The duplicate-claim check is a test guard only. For suspected legacy overlaps keep the store offline, preserve a private snapshot, reconcile grants against durable results and external effects with the owner before resuming. Never auto-replay uncertain work. Historical qualification requires a tested recovery procedure.

[SHA256SUMS](SHA256SUMS) covers LF-normalized evidence, M7.1 evidence, guide and notes, current inputs and harness. Use `node evidence/v04/M7.3/check.mjs --local` while the recorded scratch exists to compare both raw archive hashes and trees. Use `--write` only for deliberate re-indexing.

[Post-run check](cleanup.txt) compared the 16 logged browser and CLI PIDs against Chrome and DeepSeek Harness processes, checked test command lines and confirmed all three profile directories absent. Ignored archive scratch remains local.

Both verification modes passed for 76 LF-normalized files, 41 artifact inputs and seven stopped Web launches. The local run also matched both raw archives and trees.
