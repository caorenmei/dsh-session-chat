# M1.3 · isolated DSH Web · 2026-12-31

**Gate 1 remains open.** The conditional entry and session switching worked with a local model fixture. Cold replay returned accepted but did not restart delivery within the measured window.

## Run and isolation

PowerShell from the repository root. [Spike instructions](../../../spikes/v04/integration/README.md) cover staging and regeneration. Verify the delivered [SHA-256 inventory](SHA256SUMS) before replacing evidence.

```powershell
node spikes/v04/integration/inventory.mjs
node spikes/v04/integration/run.mjs --control
node spikes/v04/integration/run.mjs
node spikes/v04/integration/verify.mjs
```

Node 25.9.0 drove the installed DSH 0.4.0-rc.2 Web CLI via Electron Node mode and headless Chrome 159.0.8154.108 via CDP. Manual local bundle copy with a generated fixture constant in the Web entry. The control used .tmp/v04-m13-NMttI7 and the provider run used .tmp/v04-m13-qPpxly. Each had its own DSH_HOME, Chrome data, cwd and temp paths. Only loopback Web URLs issued by the test CLI were opened. Token values redacted. No user profile, account, API key, remote model or auth override. Chrome PIDs 15884 and 9352 exited with code 0. CLI PIDs 5128, 33452 and 2208 were stopped and awaited. No matching probe server or browser remained.

## Results

| Check | Result | Evidence |
|---|---|---|
| Host and Web Client registration before login | PASS | [Control log](control.ndjson) records root HTTP 200, factory, pane, apply and header markers before preview dismissal. |
| First run without local adapter | PASS | [Preview](control-initial.png) → 继续 → [login gate](control-after.png) with 添加 API Key and 登录. No login action. Control also reported default workspace creation failure. |
| Real account login | BLOCKED | No credentials used. This path ends at the gate. |
| In-memory provider and standard sessions | PASS | [Seed log](seed.ndjson) shows three IDs in one workspace, standard preset and m13-local/fixture selections. [Preview](initial.png) → [workspace](after.png). |
| Header and sidebarRight | PASS | [Member](member.png) showed the M13 Groups utility button. Its click logged the exact ID and opened the [right pane](pane.png). |
| Switching and negative controls | PASS | [Nonmember](nonmember.png) and [unknown](unknown.png) lacked both entry and pane. [Return](return.png) restored the member tab and ID. |
| Busy queue and duplicate admission | PASS | Two sequential accepted calls per held session with the same requestId produced a single next-turn insertion per session and no immediate user message for it. |
| Warm drain | PASS | Nonmember release completed turn 1, then turn 2 consumed the queued message once and completed. |
| Cold persistence and deduplication | PASS | [Restart](restart.ndjson) had no live agent before read. The same pending ID survived interruption, resolution and replay without another insertion. |
| Resolve plus duplicate alone starts delivery in window | FAIL | No second turn through +12530 ms from restart, including 5005 ms after URL publication. |
| Fresh prompt after restart | PASS | The old item ran in turn 2 before the new item in turn 3. Both completed. |

## Reading the logs

Each NDJSON line has runner-relative ms. Parse the JSON following M13 in CLI line fields. Session snapshots are projections of sessionQuery.readSession events in order, with zero-based indices and original inbox, RPC user-message and turn-end payloads. Other payloads are omitted. The browser logs include selected console messages, document statuses, button clicks and visible text excerpts. PNG names match capture labels.

Warm message f7c80770-f130-46c0-821c-bdadd53b9e78 appears in nonmember-held and drained. Cold message 80722756-0cf7-4140-b9f4-87da638f26e0 appears in member-held and every restart snapshot. The CLI was killed while its first main adapter stream was waiting. The cold log records turn 1 interrupted. Resolution and duplicate replay occurred inside apply, with replay accepted at +5711 ms. The Web URL appeared at +7525 ms. Following the unchanged published-plus-5s snapshot, m13-fresh was accepted at +12542 ms. In after-fresh, user messages at indices 25 and 35 carry m13-next and m13-fresh respectively. Count logical messages by ID across insertion and consumption. Acceptance alone gives no evidence of execution. Longer idle recovery, replay first attempted after startup and concurrent retries remain untested.

The header is a direct utility button. Membership is a static exact-ID simulation shared at staging time. These results establish neither permission enforcement nor dynamic invalidation. No plugin-manager installation, desktop shell or HMR test. Earlier iterations used separate ignored scratch homes, including two Chrome startup attempts without a CDP port. Creating isolated AppData/Local and Roaming directories resolved startup. Scratch profiles remain private and may contain runtime-generated secrets. Only final run logs and captures are inventoried.
