# M7.1 · Local release artifact · 2026-12-31

**PARTIAL. Gate 6 pending independent re-review.** Candidate inputs at `5d9956b414d849ad0cc13ca75d0d3b8eb1779639`. [Command log](results.txt) covers Windows 10.0.19045, Node 25.9.0 and npm 11.12.1. No current DSH profile, account, publication or upload was used.

| Check | Result | Observed |
| --- | --- | --- |
| Source build | PASS | Host and Web entries validated. |
| Package check and test | PASS | Both commands ran the same bootstrap suite, 7/7 each. [Historical pre-fix log](historical-pre-fix.txt) recorded 6/7 against the obsolete inventory before 46398b3. |
| Offline npm pack | PASS | Repeated identical archive bytes. Preserved private package, root, client and metadata exports, bundle patch and Web registration. The 41 files include 31 Host modules, both bootstrap modules, classic client, four contracts files, patch, README and package metadata. |
| Inventory and integrity | PASS | npm selection and tar listing matched the local import graph and explicit metadata. Regular files only, hashes compared after extraction. Negative cases include missing modules, extra tests, evidence, spikes, scratch, credentials, traversal and duplicates. This checks file selection, not arbitrary secrets embedded in approved code. |
| Artifact tests | PASS | 4/4 with no skips, including the live Web manager install. |
| Isolated Web | PASS | DSH 0.4.0-rc.2 added the local file and registered the bundle. pnpm 11.28.5 downloaded zero packages. Installed hashes matched all 41 extracted files. Chrome opened Groups and rendered the empty panel. The same-origin owner POST returned 200, ready, no_groups. No missing-file diagnostics. Chrome and Host stopped, loopback connection refused afterward. |
| GitHub Actions | PARTIAL | [Local YAML parse](yaml.txt) checked triggers, permission and commands. Local commands passed with the pack tests included in the release suite. GitHub Actions has not run. |
| Distribution terms | BLOCKED | License choice pending owner decision. No license added. |
| M7.3 and Gate 6 | PARTIAL | [Local candidate acceptance](../M7.3/README.md) covers restart, manager disable/enable and simulated version transitions. GitHub artifact, historical upgrade and legacy grant reconciliation, Desktop, HMR, login and independent Gate 6 remain open. |

## Artifact and installation

The tested archive is `.tmp/v04-m73-uOVzNa/dsh-groups-plugin-0.4.0.tgz` with SHA-256 `21b4416d4fa353441eb93b184e52486f41923ffa9dad68e8d652cce681d5e7a4`. The CLI output under `.tmp/v04-m73-qd4AsZ/` matched it. The prior adb9cb6c… archive predates the packaged README correction. The [manifest](manifest.json) lists the entire extracted and installed tree relative to each root. [Artifact checksums](artifact.sha256) cover raw archive and manifest bytes. Scratch is ignored and local only.

- Extracted root under `.tmp/v04-m73-uOVzNa/package/`
- Installed root under `.tmp/v04-m73-0Bo3tI/profiles/web/node_modules/@dsh-groups/plugin/`

[Pack](../../../tools/release/pack.mjs) checks npm dry-run selection against relative JS imports and explicit shipping files, stages LF-normalized text, then runs actual offline npm pack with lifecycle scripts disabled. Compare hashes with the same npm and unchanged inputs. Direct packaging of mixed line endings can differ. The Node floor of 22.13.0 reflects unflagged node:sqlite. The floor was not independently tested. Host SDK modules come from DSH_INSTALL_DIR.

[Load test](../../../tests/release/load.test.mjs) invokes the bundled desktop-host CLI in Electron Node mode with the existing local socket preload and fresh home, work and app data paths. It runs `plugin --profile web add <absolute-tgz> --offline --ignore-scripts`, verifies the manager registration and installed files, then inserts a separate local adapter before the plugin in the profile. The fixture creates one workspace, provisions a test key and supplies an explicit budget policy via groups-host.json. It launches Web on loopback port zero with a fresh Chrome profile and dead external proxy. No product files are overlaid. A plain install alone does not supply this Host policy. Initial browser trials needed separate local/roaming directories and the M6.1 workspace and viewport setup. The final run uses all three.

## Reproduce from repository root

Use npm, tar and Node as above. The live test needs Windows with the installed DeepSeek Harness and Chrome paths in the runner. M71_REQUIRE_DSH prevents a missing prerequisite from yielding a skip. No npm install is needed.

```powershell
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
node evidence/v04/M7.1/check.mjs
```

[Evidence inventory](SHA256SUMS) hashes LF-normalized text, including the artifact inputs, release tooling, tests and logs. The verifier also checks every manifest entry against the normalized checkout. Use --write only to index a new evidence capture. Earlier milestone inventories that pin package.json belong to their original revisions.

Verification passed for 61 LF-normalized files and all 41 artifact inputs.
