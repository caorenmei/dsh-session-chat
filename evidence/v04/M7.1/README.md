# M7.1 · Release package 0.4.0

`dsh-groups-plugin-0.4.0.tgz` · 42 files · MIT (Copyright 2026 caorenmei)
[SHA-256](artifact.sha256) `dfbf7852655ed9387ad928086a99a754cbb3a24a83edefef77504614ecd1e7da`

Target: DSH Desktop 0.4.0-rc.2. [M7.3](../M7.3/README.md) records Desktop acceptance.

| Local check | Result |
| --- | --- |
| Source build | PASS · Host and client entry points |
| Package check and test | PASS · same bootstrap suite, 7/7 in each command |
| Release tests | PASS · 4/4 including repeatable offline packing, inventory checks, extracted module loading and isolated Web regression |
| Web regression | PASS · CLI installation, 42 installed hashes, Chrome Groups panel, owner POST 200 with empty state, listener closed |
| Workflow YAML | PASS · bundled Electron parser checked triggers, read permission and four commands |

See [manifest](manifest.json), [command output](results.txt), [YAML output](yaml.txt) and [hosted run metadata](github-actions.txt). GitHub Actions [Release artifact #52982208663](https://github.com/caorenmei/dsh-ai-group/actions/runs/52982208663) succeeded on `9d6c65e`. The candidate is published as [GitHub Release v0.4.0](https://github.com/caorenmei/dsh-ai-group/releases/tag/v0.4.0); [M7.3](../M7.3/README.md) records clean Desktop installation from the downloaded release asset. Independent review records are under [reviews/v04](../../../reviews/v04).

## Reproduce in PowerShell

Run from the repository root with Node v25.9.0, npm, tar, Windows DSH Desktop and Chrome installed. The Web test uses a disposable profile and a test adapter.

```powershell
node tools/release/pack.mjs
node --run build
node --run check
node --run test
$env:M71_REQUIRE_DSH = '1'
node --test tests/release/pack.test.mjs tests/release/load.test.mjs
Remove-Item Env:M71_REQUIRE_DSH
$env:ELECTRON_RUN_AS_NODE = '1'
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe" tests/release/workflow.cjs
Remove-Item Env:ELECTRON_RUN_AS_NODE
gh run view 52982208663 --repo caorenmei/dsh-ai-group --json databaseId,headSha,conclusion,status,url,workflowName
node evidence/v04/M7.1/check.mjs
```

[Historical pre-fix output](historical-pre-fix.txt) is retained solely for the earlier Gate6 review citation. It predates this candidate and is excluded from the pass counts.
