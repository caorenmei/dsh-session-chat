# M5.4 · Copy, accessibility and shared M5 Web evidence

2026-12-31 · Implementation evidence only. Gate 5 pending independent review and M6 integration.

[Panel](../M5.1/README.md) · [Directory](../M5.2/README.md) · [Pane](../M5.3/README.md) · [CLI, browser events and DOM](seed.ndjson) · [Node tests](client.txt) · [Bootstrap](regression.txt) · [SHA-256](SHA256SUMS)

| Check | Result | Evidence |
|---|---|---|
| Chinese labels, help, state, empty and rebind copy | PASS | [Panel](panel.png), [empty](empty.png), [rebind](rebind.png) |
| Native modal, cancel focus, Escape, row propagation | PASS | [Confirmation](confirm.png), [leading](leading.png), DOM checks in seed.ndjson |
| 900 × 980 collapsed members, disclosure and expanded column | PASS | [Narrow](narrow.png) and offsetWidth assertions. Initial container-only trial failed at 900 px. Added viewport rule and repeated full run. |
| English controls, loading, failures, accessibility labels and disclosure state | PASS | Node tests with React fake. No screen reader or dark mode certification. |
| Real DSH slots with isolated local provider | PASS | [Sessions](sessions.png), [member](member.png), [pane](pane.png), [loss](loss.png) |
| Product backend, direct authorization, real membership persistence | BLOCKED | Fixture scope only. No live Host group service connected. |
| Build, check, test and client suite | PASS | 7 bootstrap cases, 13 client cases, no final failures |

## Reproduce

PowerShell, repository root. Verify before regenerating. Node 25.9.0, installed DSH 0.4.0-rc.2 Web CLI via Electron Node mode, headless Chrome 159.0.8154.108. The existing root test script runs bootstrap only.

```powershell
node tests/client/inventory.mjs
npm run build
npm run check
npm run test
node --test tests/client/ui.test.mjs
# Overwrites shared browser log and screenshots
node tests/client/browser.mjs
# After inspecting new evidence and refreshing text logs
node tests/client/inventory.mjs --write
node tests/client/inventory.mjs
```

Each inventory covers its own directory excluding SHA256SUMS plus src/client and tests/client. Paths are repository-relative. Text uses LF before SHA-256, PNG bytes are unchanged. The verifier also checks the browser exit, DOM samples and exact navigation sequence. Fixture IDs, timings and scratch paths vary.

## Isolation and scope

[Browser runner](../../../tests/client/browser.mjs) stages the M1.3 local adapter, Web package metadata, local-only preload and seed runner under ignored .tmp/v04-m5-* paths. Only the staged copy uses the M5 scratch prefix and a replacement browser flow. The classic client source uses the probe loader ID and an injected fixture service in that copy. This tests DSH UI services in the probe package. Production installation, desktop, reload and real accounts were outside this run. No auth changes, external provider, current browser profile or real credentials. Only local CLI-issued URLs, token redacted. Scratch homes contain runtime state and must remain private.

Final home .tmp/v04-m5-xYp8cX. Chrome 25688 exited 0. CLI 32996 stopped and awaited. The M1.3 seed includes held model turns unrelated to Groups. DOM clicks drive the test and CDP sends Escape. The fixture provides immutable projections for three real DSH sessions and simulates a loss notification. Its owner command deliberately rejects. Production requires a trusted groupUi service to publish coherent snapshots, resolve defaults, run owner pickers and commands, and reauthorize every operation. The client does not read files or invoke agent tools.
