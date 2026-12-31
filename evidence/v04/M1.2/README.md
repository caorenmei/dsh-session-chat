# M1.2 evidence · isolated DSH Web · 2026-12-31

**Controller-first ownership blocks deletion.** Full restart with plugin-first acquisition worked in the isolated Web CLI. Gate 1 remains open. These are implementation observations for UC-12 and UC-16, without independent review.

## Reproduction and isolation

Run in PowerShell at the repository root. [Probe instructions](../../../spikes/v04/lifecycle/README.md) describe staging, exact launch flags, timeouts and how to refresh hashes.

```powershell
node spikes/v04/lifecycle/inventory.mjs
node spikes/v04/lifecycle/run.mjs
```

Verify first because rerunning replaces the three phase logs. [SHA256SUMS](SHA256SUMS) covers code, documentation, raw evidence and the two read-only contract inputs. No package installation. Node 25.9.0 drove the installed Electron 44.11.5 CLI in Node 24.22.3 mode, DSH 0.4.0-rc.2. Manual local bundle copy into a fresh Web profile, loopback ephemeral port, no browser, provider call or real credentials. Profile, workspace, temp and fixture key were isolated under ignored `.tmp/v04-m12-Mtjxdf`. No current DSH profile was used.

## Results

| Assertion or boundary | Result | Observation |
|---|---|---|
| Standard plugin create, held handle and controller list | PASS | Three plugin IDs and ordinary peer listed. Agent identity and dispose method checked. |
| Controller-owned live deletion refused | PASS | Peer delete raised SessionAlreadyOwnedError. Header survived and no matching deletion event occurred. |
| Fresh handle disposal and permanent delete | PASS | Cold header readable after dispose. Delete returned the ID and one matching workspace/session-deleted arrived. |
| Restart plugin-first | PASS | Cold standard header, same-ID resume, list visibility, disposal, successful delete and matching event. |
| Controller-first plugin takeover and deletion | FAIL | resolveAgent obtained the live agent. Both plugin resume and registry delete raised SessionAlreadyOwnedError. No plugin handle to release. |
| Detect external ownership and refuse false pending | PASS | Valid descriptor and live foreign agent yielded refuse_external before and after the failed deletion. Session survived restart. |
| Missing admin and signed file decision | PASS | Exact SESSION_QUERY_SESSION_NOT_FOUND plus real deletion event. Missing and altered files yielded unknown. Restored valid file yielded contract-valid pending_rebind. |
| Same-directory promotion excluded in fixture | PASS | Both surviving sessions had the same cwd. Neither ID matched the signed admin. Tampered peer claim failed validation. |
| Durable postconditions | PASS | Third process found both deleted IDs absent and both survivors readable and listed. |
| Awaited Web startup ordering | PASS | Anonymous GET returned 401 during apply. Token advertisement followed the final apply marker in all phases. |
| Authenticated UI access before apply returns | BLOCKED | Only an anonymous HTTP request and an in-process controller caller were exercised. |
| Desktop wrapper | BLOCKED | Electron ran in Node mode only. |
| HMR or plugin reload | BLOCKED | Full process restarts only. |
| Actual manager disable and re-enable | BLOCKED | Manual isolated bundle registration only. |
| Open browser session retention | BLOCKED | No client attached during deletion. |
| Real browser credentials, login and UI | BLOCKED | No authenticated browser or test provider. |

The failed takeover is an expected negative control. The runner requires refusal and survival. A plugin cannot assume that every live admin can be released. The state checks model signed descriptors only. No product group data, pending queues, browser behavior or recovery after losing the event were tested.

## Raw output and timing

[Seed](seed.ndjson), [restart](restart.ndjson) and [verify](verify.ndjson) contain the launch record, line-by-line stdout/stderr with token values redacted, plugin observations and child close status. Times in ms are relative to runner phase start. Embedded at values are child wall-clock epoch milliseconds.

On restart the runner received apply-start at +3509 ms, anonymous 401 at +3544, delay completion at +6557 (3013 ms sleep), controller-first resolution at +6660, apply-end at +6859 and the token line at +6862. The child marker to parent URL receipt delta was 4 ms. The 3 ms difference between received lines reflects separate timestamps. Pipe scheduling and clock resolution limit precision. The marker is the final statement inside apply. This establishes observed publication order only. A Host caller could already resolve a session inside apply.

## Earlier failures and retained state

* [Header failure](debug-header.ndjson) used session.meta.cwd. This CLI exposes cwd and agentPreset directly on the header. Home suffix qohF5s.
* [Missing-read failure](debug-missing.ndjson) expected filesystem ENOENT. The actual API raised SessionQueryError with SESSION_QUERY_SESSION_NOT_FOUND. The check now requires that error and the target ID. Home suffix Ry9Kf3.
* An intermediate successful run used suffix 2MVgSC before adding the direct competing resume and candidate checks. Its phase logs were replaced by the final run.
* Four ignored homes remain under `.tmp/v04-m12-*`, including final Mtjxdf. They contain isolated profile data, fixture material and runtime scratch files. The runner stopped and awaited its own CLI processes, including final PIDs 22396, 25384 and 35380. No probe server left running.
