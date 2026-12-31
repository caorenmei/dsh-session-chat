# M1.3 isolated Web integration probe

Windows, Node 25.9.0, installed DSH 0.4.0-rc.2 under `%LOCALAPPDATA%\Programs\DeepSeek Harness`, Chrome under `%ProgramFiles%\Google\Chrome\Application`. Use a Chinese UI for the exact preview button and login checks. Run serially from the repo root. No installs.

```powershell
node spikes/v04/integration/inventory.mjs
node spikes/v04/integration/verify.mjs
# Replace the recorded logs and screenshots
node spikes/v04/integration/run.mjs --control
node spikes/v04/integration/run.mjs
node spikes/v04/integration/verify.mjs
# After updating evidence notes
node spikes/v04/integration/inventory.mjs --write
node spikes/v04/integration/inventory.mjs
```

Each invocation of run.mjs creates an ignored .tmp/v04-m13-* home. The default invocation reuses that home for its restart phase. The runner supplies an environment allowlist, redirects DSH_HOME, profile, home, workspace and temp paths there, and gives Chrome separate AppData subdirectories and a fresh user-data-dir. Keep these homes private. DSH generates local secrets. The CLI preload refuses nonlocal Node socket hostnames and Chrome uses resolver restrictions. These guards do not provide OS network isolation.

The runner manually copies package.json, cordis.patch.yml and index.js into profiles/web/node_modules/dsh-m13-probe and lists it after base and Web in the profile manifest. The only Client build step wraps client.js with a literal random member ID in a closure. DSH loads the factory via its Web module loader and supplies React. This fixture compares one ID from the same generated fixture.json used by Host. Two other IDs represent nonmember and unknown at identical cwd. No production identity, authorization, RPC or dynamic membership updates. Never install this test package into a user profile.

The runner starts Electron in Node mode with --expose-internals --require local.cjs and dsh-desktop-host/lib/cli.js --profile web --host 127.0.0.1 --port 0 --no-open. See each NDJSON header for exact arguments. CDP navigates to the CLI token URL in memory, records selected console markers, visible DOM and PNGs, and clicks visible controls. Chrome closes before the runner terminates the CLI. Fixed observation windows can be sensitive to machine load. Check process exit and timestamps before interpreting results.

Control leaves the model catalog alone. Seed registers an in-memory LlmAdapter and selects its advertised model via sessionController.selectModel. The Host holds the main stream on a promise during two identical queue calls, releases the nonmember case and keeps the member case pending until process termination. Restart reads the same member session, resolves it, replays the duplicate and later submits a fresh prompt. The verifier checks the observed sequence including the stalled interval. A successful verification includes reproduction of that negative finding.

[Evidence and limitations](../../../evidence/v04/M1.3/README.md)
