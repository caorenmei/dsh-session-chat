# M5.3 · Per-session member page

| Check | Result | Scope |
|---|---|---|
| Effective header utility and tab | PASS | [Member](../M5.4/member.png) → [pane](../M5.4/pane.png) |
| Negative controls | PASS | [Nonmember](../M5.4/nonmember.png), [unknown](../M5.4/unknown.png), DOM assertions |
| Live invalidation | PASS | Fixture publishes loss, [tab closes with notice](../M5.4/loss.png) |
| Admin and ordinary role/state, wrong session, inactive, file-only, no owner data | PASS | Node render assertions |
| Real Host subscription and revocation | BLOCKED | No production transport supplied |

Following M1.3, conversation.session.header.utilities receives sessionId. sidebarRightTabs.register declares the kind and sidebarRight.openTab passes sessionId in params. The keyed sidebar.right.pane.tab receives useTabInfo from the installed ui-sidebar-right/src/client/index.ts and contract/slots.ts. Its tab.actions.close targets the tab's own session. The pane projects group ID, role and state only.

## Reproduction

Run from the repository root. See [shared run details](../M5.4/README.md) for versions, staging, limitations and regeneration. [Client log](../M5.4/client.txt) · [DOM and CLI](../M5.4/seed.ndjson) · [SHA-256](SHA256SUMS). Gate 5 awaits independent review.

```powershell
node --test tests/client/ui.test.mjs
node tests/client/inventory.mjs
# Optional isolated rerun replaces shared captures
node tests/client/browser.mjs
```
