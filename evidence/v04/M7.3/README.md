# M7.3 · Desktop acceptance PASS

`dsh-groups-plugin-0.4.0.tgz` · 42 files · MIT (Copyright 2026 caorenmei)
[SHA-256](artifact.sha256) `dfbf7852655ed9387ad928086a99a754cbb3a24a83edefef77504614ecd1e7da`

[Desktop summary](desktop/summary.json) records eight successful launches of Windows DSH Desktop 0.4.0-rc.2 using two isolated homes, no real profile or credentials, and token-redacted logs, installed from the downloaded [v0.4.0 release asset](https://github.com/caorenmei/dsh-ai-group/releases/tag/v0.4.0). [Release asset metadata](release-asset.txt) records the hosted digest and matching download. The [manifest](manifest.json) matches [M7.1](../M7.1/README.md) byte for byte.

| Scenario | Result | Observation |
| --- | --- | --- |
| Clean installation | PASS | Desktop initialized the profile. The offline CLI installed the downloaded GitHub release asset once. All 42 installed file hashes matched. |
| Host and Client | PASS | The Desktop window showed the Groups entry and empty panel. Owner POSTs from the renderer created a group and sent a public message. The panel showed the group. SQLite retained a queued delivery. The fresh marker and identity key existed. |
| Restart | PASS | With provisioning off, a new Host instance restored the group, administrator, revision, message and queued delivery. Configuration and key stayed unchanged. |
| Manager disable | PASS | A test-only external control bundle invoked the manager. The handle, tools, entry and panel disappeared. The route returned 405, then 503 on disabled cold start. |
| Manager enable | PASS | Re-enable and the next cold start restored the handle, eight distinct tools, panel and HTTP 200 with the same saved data. |
| Unmarked store | PASS | A separate profile with a pre-existing SQLite store and no marker refused startup. Host disposed, HTTP 405, database bytes unchanged, no marker created. |
| Extracted authorization and privacy | PASS | [9/9 regressions](regress.txt) on a freshly unpacked copy of the same archive. |
| Cleanup | PASS | All eight launches stopped. Both homes were removed with empty remaining PID lists. The [read-only check](cleanup.txt) found no matching test processes. |

GitHub Actions [Release artifact #52982208663](https://github.com/caorenmei/dsh-ai-group/actions/runs/52982208663) succeeded on `9d6c65e`. The candidate was published as [GitHub Release v0.4.0](https://github.com/caorenmei/dsh-ai-group/releases/tag/v0.4.0), and its downloaded tarball has the tested SHA-256. Independent review records are under [reviews/v04](../../../reviews/v04).

## Scope and reproduction

Only Desktop is accepted. Web install and restart checks are regressions. Use fresh storage and registered local workspaces within one Host/profile. File operations follow the target session’s DSH sandbox and permissions. Upgrade, rollback, migration and legacy recovery are unsupported. Real login, model planning and HMR are outside acceptance. The message check ends at queued delivery.

From the repository root on Windows with DSH Desktop installed under LocalAppData, Node v25.9.0, npm and tar, run the following in PowerShell. The Desktop command writes a new capture under ignored scratch so the reviewed logs remain intact.

```powershell
node tools/release/pack.mjs
$env:DSH_DESKTOP_ARCHIVE = (Resolve-Path '.tmp/release-v0.4.0/downloaded/dsh-groups-plugin-0.4.0.tgz')
node tests/release/desktop.mjs .tmp/m73-desktop-replay
Remove-Item Env:DSH_DESKTOP_ARCHIVE
node tests/release/regress.mjs
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'v04-desktop-[A-Za-z0-9]{6}' } | Select-Object Name,ProcessId
node evidence/v04/M7.1/check.mjs
node evidence/v04/M7.3/check.mjs
```
