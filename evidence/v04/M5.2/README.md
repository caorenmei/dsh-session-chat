# M5.2 · Directory sessions

| Check | Result | Scope |
|---|---|---|
| Lit, unlit, unknown, multiple associations | PASS | [Switcher](../M5.4/panel.png), [idle row](../M5.4/leading.png), Node admin case |
| Target name, all outcomes, warning, group choice and navigation | PASS | [Dialog](../M5.4/confirm.png), [nonmember](../M5.4/nonmember.png), [unknown](../M5.4/unknown.png). Log shows Harbor then Atlas. |
| Cancel and Escape | PASS | DOM remained in panel. Leading-row cancel preserved member. Three total navigations including default. |
| Ordinary default and room empty state | PASS | [Atlas](../M5.4/member.png), [Harbor](../M5.4/empty.png). Contract test excludes older, admin, none, unknown, removed and wrong directory. |
| Unchanged DTOs, no command on confirm, invalidation of stale handlers | PASS | Node fake service |
| Production discovery, DSH time and canonical resolution | BLOCKED | Fixture supplies SwitchConfirmation and DefaultView. Host integration required. |

Installed ui-workspace/src/client/rows/Rows.tsx passes sessionId to sidebar.session.row.leading on idle, nonblank, unarchived top-level rows. DSH reserves that cell for status otherwise. The panel switcher lists every supplied target independently. The client uses the aggregate and selected group from Host. It checks the ordinary default against a matching effective pane, never sorts candidates or substitutes another session. The fixture maps navigate to uiWorkspace.openSession.

## Reproduction

Run from the repository root. See [shared run details](../M5.4/README.md) for versions, staging, limitations and regeneration. [Client log](../M5.4/client.txt) · [DOM and CLI](../M5.4/seed.ndjson) · [SHA-256](SHA256SUMS). Gate 5 awaits independent review.

```powershell
node --test tests/client/ui.test.mjs
node tests/client/inventory.mjs
# Optional isolated rerun replaces shared captures
node tests/client/browser.mjs
```
