# M1.2 isolated Web lifecycle probe

Run from the repository root on Windows with Node 25.9.0 and DeepSeek Harness 0.4.0-rc.2 installed under `$env:LOCALAPPDATA\Programs\DeepSeek Harness`. The runner uses Node built-ins. The CLI uses the installed Electron executable in Node mode (Node 24.22.3). No dependency install, checkout changes outside the probe evidence, or active DSH services are required.

```powershell
# Verify the delivered snapshot before replacing any logs
node spikes/v04/lifecycle/inventory.mjs
node spikes/v04/lifecycle/run.mjs
if ($LASTEXITCODE -ne 0) { throw 'Inspect the failed phase in evidence/v04/M1.2' }
# After updating the evidence notes for a new snapshot
node spikes/v04/lifecycle/inventory.mjs --write
node spikes/v04/lifecycle/inventory.mjs
```

Each run replaces seed, restart and verify NDJSON. Run serially. The two debug logs are historical. SHA256SUMS covers the probe, evidence except itself, and both imported contract sources, using exact local bytes.

## Launch boundary

`run.mjs` creates a fresh ignored `.tmp/v04-m12-XXXXXX` and sets it as cwd, DSH_HOME, HOME, USERPROFILE, APPDATA, LOCALAPPDATA, TEMP and TMP. Only system paths and explicit test variables reach the CLI. It copies this package's manifest, patch and index into that home's profiles/web/node_modules/dsh-m12-probe and declares it after the base and Web bundles. This is manual local staging. No pnpm, registry, global install or plugin-manager operation is involved.

The runner invokes the installed executable directly with ELECTRON_RUN_AS_NODE=1. Each log header contains the expanded executable, exact arguments, home and epoch start. The command shape is shown below for reference. Use the runner to supply the isolated environment.

```text
"DeepSeek Harness.exe" --expose-internals --require <probe>/local.cjs <install>/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js --profile web --host 127.0.0.1 --port 0 --no-open
```

The preload rejects nonlocal hostnames on Node socket connects. This is a test guard, not an OS sandbox. No model prompts, logins or browser launches. Only an anonymous GET to the host's own loopback origin is requested. The runner redacts token query values before writing lines and kills only its direct child, waiting for close before the next phase. Homes remain for diagnosis and may contain DSH-generated local secrets. Never publish them.

## Checks

* Seed creates a controller-owned peer and three plugin-held agents. Public Agent APIs use the default standard preset and the installed dsh-agent entry point for installModelSelection. Check list visibility, expected live-delete refusal, disposal, continued cold readability, delete return, event and exact missing-session error. Leave two handles live until process termination.
* Restart delays async apply and exercises both caller orders. Direct resume and delete attempts against the controller's agent are deliberate negative controls after refusal. Check invalid, missing and restored identity files against the same real deletion. Compare all surviving listed IDs to the exact signed admin ID.
* Verify starts another CLI on the same home and checks durable absence and survival by exact ID and header. Every phase requires the apply-end marker before the token line. Missing assertions, early exit, unexpected responses and startup timeouts fail the runner.

The fixture uses contract canonicalBytes, SignatureEnvelope and Transition. Its HMAC key resides outside work. Local host and encoded cwd are fixture identifiers. This narrow test requires a matching in-process deletion event plus an exact missing read before deciding pending. It does not implement offline reconciliation, scoped file service writes, roster authorization, history retention or product lifecycle storage.
