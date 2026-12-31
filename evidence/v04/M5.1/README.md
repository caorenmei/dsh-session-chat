# M5.1 · Groups panel

| Check | Result | Scope |
|---|---|---|
| Global launcher, room, public message, owner controls and roster | PASS | [DSH Web](../M5.4/panel.png) with fixture |
| Room without a default, pending rebind warning and cancel | PASS | [Harbor](../M5.4/empty.png) and [Studio](../M5.4/rebind.png) |
| Active, paused, pending, deleted, cleanup, conflict and unknown states | PASS | Node rendering and command assertions |
| Create, add, remove, pause, resume, rebind, delete and public send | PASS | Injected commands only. Admin has no remove. Rejection hides diagnostics. |
| Private and cross-group messages excluded | PASS | Node negative controls. This room only renders public rows, even for the owner. |
| Live owner operations, authorization and storage | BLOCKED | Requires production GroupUiPort and Host integration. |

The installed ui-schedule/src/client/index.ts registers main by key and sidebar.panellist by matching id and label function. ui-sidebar/src/client/index.ts consumes the label. Groups follows those registrations, with no custom routing. The owner can inspect room and management separately from entering the default session.

[GroupUiPort](../../../src/client/port.d.ts) describes the trusted Web service. Create starts the canonical directory picker and group-mode creation. Add starts the Host owner session picker. Rebind requires a fresh group-mode administrator. These workflows belong to the adapter. UI actions confer no authority and supply no actor, filesystem facts or credentials. Missing service renders an unavailable state.

## Reproduction

Run from the repository root. See [shared run details](../M5.4/README.md) for versions, staging, limitations and regeneration. [Client log](../M5.4/client.txt) · [DOM and CLI](../M5.4/seed.ndjson) · [SHA-256](SHA256SUMS). Gate 5 awaits independent review.

```powershell
node --test tests/client/ui.test.mjs
node tests/client/inventory.mjs
# Optional isolated rerun replaces shared captures
node tests/client/browser.mjs
```
