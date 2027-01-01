# @dsh-groups/contracts 0.4.0

M0.2 review candidate for [v0.4](../../docs/v0.4/spec/v0.4-spec.md). This package contains data contracts only. No storage, signing, authorization service, transport or UI implementation. ESM with no runtime dependencies. First run `npm ci` and `npm run build` from the repository root to compile the TypeScript validators. Then run from this folder with Node 22.18+.

```sh
node generate.js
node generate.js --check
node --test
```

```ts
import { is, tools, canonicalBytes } from '@dsh-groups/contracts'
import type { ToolInput, SignatureInput } from '@dsh-groups/contracts'

const check: ToolInput<'group_self_check'> = { groupId: 'g1' }
if (!is(tools.group_self_check[0], check)) throw Error('INVALID_INPUT')
function bytes(input: SignatureInput) { return canonicalBytes(input) }
```

Consumers can also import a relative path to index.js. `names` lists guards. `is(name, value)` checks a **decoded plain JSON value** and narrows its TS type. Decode strictly first, rejecting duplicate keys, lossy integers and invalid UTF-8. Do not pass live objects, accessors or proxies. Objects are closed. String fields are nonblank Unicode scalar sequences. Identifiers are opaque, case-sensitive, whitespace/control-free strings, never paths or credentials. Numbers are nonnegative safe integers. Only keys marked optional may be absent. TS aliases describe shapes, guards also check refinements. After editing validator.ts or schema.ts, rebuild and regenerate index.d.ts. Tests detect drift. Contract changes require a reviewed diff before consumption. Pin the package for internal records and tools. Signed payloads additionally require exact wire version "0.4". Reject unsupported versions without mutation.

## Identity and files · UC-02/03/06/15

Identifier rejects Unicode control characters U+0000–001F, U+007F and U+0080–009F, plus ECMAScript whitespace. Separators and dot segments can still occur in opaque IDs. Encode each as a safe path component and check containment in the target sandbox.

- Locator is the pair of Host-resolved executionHostId and canonical directoryId within the same Host/profile. Compare both exactly after authoritative resolution. Clients cannot supply normalized identity. Never fold case, guess mappings, compare raw path prefixes or merge aliases locally. An unresolved mapping is unknown. A verified mismatch blocks use. Scope every atomic file operation to the corresponding session file service. Encode IDs safely before any filesystem use.
- Each document is one SignatureEnvelope. Canonical group.json carries GroupDescriptor. Keep Roster and exact SessionBinding documents there, plus DiscoveryCopy and the relevant exact SessionBinding at each bound location. The original canonical locator stays fixed. Treat the roster/admin as signed claims, including the historic admin during pending rebind. Compare group, revision, canonical, current session, role, bindingId, location and admin consistently across documents, observed placement and Host records. A fresh binding ID is mandatory on rejoin. Host persists accepted revisions, revocations, ownership, pause and deletion independently. Reject stale or inconsistent generations. A Tombstone supersedes old files forever.
- Sign only canonicalBytes(envelope.input). UTF-8 without BOM, recursively sort object keys by UTF-16 code unit, preserve arrays and Unicode exactly, JSON.stringify scalar encoding, no whitespace. algorithm and keyId are protected. Signature is separate. Host pins permitted algorithm/key independently. Keys stay outside workspaces. Recompute bytes after strict decoding. Validation checks shape only, never proves a signature, placement, freshness or caller. No chat, memory, secrets or transaction data in identity documents.
- LifecycleState persists. GroupState adds unknown/unverified/conflict overlays. Identity combines current effective role, group state and evidence. A usable member requires file_and_host_verified and a currently valid exact session. Archived/deleted/removed members are ineligible. The Host must positively establish no binding before reporting none for discovery alone. file_only cannot grant access. Missing keys/records, unreadable files, uncertain session existence and unresolved conflicts yield role unknown with bounded reason. Never revoke, delete or infer absence from uncertainty. Re-evaluate on recovery. A committed deletion remains terminal even if cleanup is unreachable.

## Authorization and tools · UC-06/07/08/11

RuntimeCaller, ToolInvocation.caller, LifecycleCommand.actor and all factual witnesses are trusted Host context. Never deserialize them from model arguments. Only the input named by tools is model-facing. Reauthorize against live facts on every read and inside each write transaction. Resolve group, recipients, original thread, binding, claim, budget and target from trusted context and stored references. Deny missing or contradictory context. AuthorizationRequest is an internal lookup, AuthorizationResult is a single decision with no reusable authority. Failure codes carry no arbitrary diagnostic text. Avoid existence disclosure for unrelated IDs.

| Surface | Required scope |
| --- | --- |
| group_self_check | Read-only, optional groupId, only associated groups, own identity/evidence/reason. No list of people, content, paths, joins, repairs or cached grant. If association itself cannot be resolved return UNVERIFIED, never infer none from an empty result. |
| OwnerSend / SendInput → SendOutput | Local owner initiates a human chain. Public mentions are concrete session IDs only, no wildcard. Validate every target before creating anything. Empty mentions route only to current admin. Otherwise only mentioned effective members execute. Exactly one private recipient. |
| group_reply | Effective member, including admin, explicit parent. Derive visibility and chain from parent. Private replies only on human-initiated threads addressed to caller, no mentions or retargeting. Never scan final answers. |
| group_claim / group_result | Exact effective recipient and original grant, checked again on access. Opaque claimId alone grants nothing. Preserve visibility on recovery and result processing. |
| group_dispatch | Current verified admin only, human-rooted instruction, no model-supplied plan or budget. Ordinary members cannot recursively dispatch. |
| Management and memory | Owner controls membership and lifecycle. Never remove current admin as ordinary member. Repeated add has no side effects. Admin maintains canonical group.md, effective members read it. Only self maintains members/&lt;sessionId&gt;.md in bound directory. Owner may view and audit corrections. Compare expectedRevision (null for absent), reject conflicts, enforce target sandbox and record memory versions with work. |

PublicRoomEntry is a filtered projection for valid readers. Private content is restricted to owner and endpoints, excluding unrelated admin. Never include it in public context, audit or automatic memory. Internal tool calls stay out of the room. Host IDs and user-facing names must come from approved sources. Closed shapes cannot prevent secrets smuggled inside allowed strings.

Session-authored entries in Message and PublicRoomEntry require a distinct parent. Owner roots omit it. Project only stored public messages, preserving sender, parent and mentions. Host checks parent existence, order, group and public visibility before projection.

For authorization lookups, deny non-owner management, cancellation and manual retries. An ordinary member may leave only as itself. Only the current admin can dispatch. Use the same minimal FORBIDDEN for unrelated and nonexistent IDs, reserving detailed errors for authorized contexts. A valid lookup or an allowed flag alone proves no permissions.

MemoryVersions records the actual read set per attempt. Omit an unused scope. Record null for a verified absent file and a nonblank revision for every existing file including zero bytes. Thus {} means neither scope consulted. Compare with Host read records before commit, reject omitted reads and never convert unreadable to absent. Keep old snapshots immutable on retry. A later read must capture its own versions.

## Lifecycle · UC-02/07/12–16

LifecycleCommand expresses intent. LifecycleEvent validates committed transitions, LifecycleObservation records facts without changing group state. Serialize against current revision. Deduplicate repeats and reject stale callbacks. No writes to absent session objects.

- Create and rebind require owner group-mode creation of a **new** standard session, original canonical location, verified signed binding and atomic publication. No conversion, fork, child, promotion, side chat or partial success. Failed rebind preserves pending and historical admin ID.
- Startup barrier reacquires valid admin handles before ordinary loading. Release owned handle before permanent deletion. External ownership or failed delete gives an observation and actionable failure, never proof of absence. Archive pauses. Resume requires no remaining pause cause. Only confirmed permanent absence plus valid canonical file enters pending. Keep group ID, membership, history, memory and queued work. Ordinary member loss affects that member only.
- WorkPrecondition encodes necessary state checks. Paused/pending block new sends, automated messages, dispatch and wakes. Keep unclaimed work queued. Already claimed results may be recorded without follow-on activity. Pending retains self-check. Unknown/conflict confers no privileges.
- Explicit owner group deletion writes signed termination and durable Host tombstone **before** revocation and cleanup. Remove identity and group memory, preserve sessions and member files. Remaining admin becomes ordinary. Cleanup failure stays deleted/pending cleanup, retry cleanup only. UI must distinguish consequences of deleting the admin session and deleting the group.

## Transaction boundaries · UC-07–10/13

All checks below run on trusted current data under the same transaction. The Host must enforce the following combinations. Commit alone checks row relationships and sender/target direction. It has no stored parent or live roster. UniqueRows alone checks a snapshot and cannot establish authority or the order of writes.

**HostChain is mandatory before committing a reply, dispatch or retry, waking a target, granting a claim, returning a first or recovered read or accepting a result.** Reject missing or inconsistent provenance. The nested guards alone cannot authorize these operations. In particular ClaimAccess has no message author, and AutomaticCommit cannot prove a session parent's ancestry. These checks also apply to public replies with no mentions.

Load `humanRootMessageId` independently from the immutable chain record keyed by group and chain. Load `path` from storage in order, beginning with that owner message and including every parent link through the operation's source. Never derive these fields from the proposed charge or model arguments. Keep the path internal. The Host must authenticate the rows, enforce grant and original routing history (including the admin for empty mentions), and check the actual triggering context for dispatch.

| HostChain branch | Required join |
| --- | --- |
| `automatic` | Embed AutomaticCommit. End the path at the exact reply parent or the stored dispatch trigger. Only public chains can have intermediate session messages. A private reply uses the single owner root. |
| `retry` | Embed RetryCommit. Load the complete prior snapshot including the unique source receipt. End at the source message or batch trigger. Include the stored TaskBatch as `batch` for tasks. Verify the recorded author and request, independently of the owner requesting retry. |
| `read` or `wake` | Embed ClaimRead or the active queued wake and AutomationCheck. Supply the same source path and task batch rules, plus the original delivery as `original` (the item itself for an initial delivery). Verify retry ancestry in UniqueRows. Recovery needs the stored root and grant but no policy or charge. |
| `result` | Embed ClaimAccess for submit_result, original, before and the stored batch for task work. Match the exact outstanding grant and claimed item before recording the terminal outcome. |

Pass the related UniqueRows snapshot as `retry.before` for retries and top-level `before` for results. Automatic commits, wakes and reads also accept top-level `before`. Supply it when checking stored rows. For wakes and reads it must include the item and original. Without the snapshot these branches check only their supplied path, plan and delivery witnesses. The Host must establish completeness and verify any omitted history independently.

R5-1 requires any supplied original delivery to match its complete stored inbox row when a snapshot is present. This includes delivery ID, source, group, chain, session, binding, memory and status. UniqueRows ties status and recipient to claims and results. A private reply needs the original even though it adds no inbox row. A cancelled delivery cannot support a reply. Public replies omit the original and use the path checks below. Retry derives the original from its own snapshot.

R5-2 requires recovery and result submission to match the stored grant for the claimed message or task delivery. The grant ID, existingClaimId and any returned claimId must agree. A first claim uses a queued item and a fresh claim ID. Recovery remains uncharged in active, paused and pending_rebind states and cannot reopen a terminal delivery.

R4-1 applies at each public hop. Empty mentions require exactly one original execution endpoint at creation. Reject a second original in any supplied history, even after both failed. Successors retain that endpoint. Explicit mentions may route to multiple sessions. The Host verifies the historical admin identity. Missing ancestor deliveries cannot be inferred from a partial history.

R4-2 applies within each TaskBatch. The dispatcher and tasks share one binding per session and one session per binding. Multiple tasks may share an endpoint. Check every supplied batch delivery against the plan by batch ID and task ID, exact recipient, group and chain. Each original must use its reserved delivery ID, which no other source or successor can occupy. UniqueRows checks successor ancestry. Siblings may finish independently and separate batches can retain different binding generations. BatchProgress reports status only and confers no result authority.

Dispatch receipts require a session, retry receipts require the owner and each committed object has one receipt. Batch and task IDs identify work, never evidence of a human message. The path and matching group and chain establish the relationship to the owner message.

For dispatch and every task wake, first claim, recovery or retry, check the final trigger against the admin recorded on the batch. A private trigger must be an owner message to that session. A public trigger must mention that session or have no mentions. Earlier public hops can address other members. Verify the live admin binding at creation and preserve the original dispatcher on reuse. The trigger stays internal. Task recipients receive only their authorized task ID and instruction.

On retry, join every snapshot delivery whose source message ID occurs in the path, including intermediate messages and the batch trigger. Each such row must match the path group, chain and message scope. For a trigger delivered to the dispatcher, check the exact batch admin binding. Empty mentions on the trigger route exclusively to that admin. Other mentioned endpoints may have their own rows. Unrelated chains may coexist in the snapshot. The Host remains responsible for loading complete records and verifying original grants.

| Operation | Required checks in addition to live authorization and durable uniqueness |
| --- | --- |
| Human root | OwnerCommit joins OwnerSend to Commit. Only the owner may start a chain. Pin the message as human root. Private goes to one effective session, never to owner. Resolve current admin and ordinary members from live exact bindings. |
| Reply or dispatch | AutomaticCommit joins Commit, active state, current routes, bound caller and AutomationCheck. For reply load the actual parent and compare group, chain, visibility and submitted arguments. For private use the addressed human message as parent and load its original inbox row. Require the same caller binding, derive owner from sender, prohibit even empty mentions, produce no inbox or wake. Reject public conversion in either direction. For dispatch validate the original instruction and admin authority before decomposition. |
| Manual retry | RetryCommit validates trusted warning display, owner acknowledgment, live exact recipient, active state, policy charge, fresh queued attempt, pending notification and receipt against the complete before snapshot and resulting UniqueRows. Serialize and insert together with a fresh outbox ID. Only failed or unknown can advance. One successor per attempt, one owner receipt per successor. Keep group, source, session, binding, chain and human root. Rejoin never revives old work. New authorization requires a separate human root and cannot be expressed as a retry. Warn that external effects may repeat. |
| Wake or first claim | Require WorkPrecondition with matching operation and AutomationCheck. Join wake to a still queued, authorized delivery and stored chain. For a first claim also require ClaimAccess and serialize the new unique grant. Repeated wakes confer no grant. |
| Recovery and results | Require WorkPrecondition and ClaimAccess on the same existing, outstanding grant. For both first and recovered reads require ClaimRead before exposing content. Load work from the immutable source including exact batch/task, instruction, original routing and private endpoint. A lost response returns the original grant, without new execution or charge. After a terminal result return only the authorized persisted outcome on replay. |

Serialize pause, permanent absence, removal, claim and result writes against the same live group and binding generation. If pause or pending wins, retain the queue and block new claims. If claim wins, the still-authorized claimant can recover and submit in either state, without follow-on sends, dispatch or wakes. If removal wins, refuse new grants. Removal after grant preserves history and prevents further access under that binding. Pending product confirmation, deny new submissions by revoked callers, preserve uncertain outcomes and never infer success or automatically retry. Self-check and authorized history reads remain available while paused/pending. Defer memory mutations during suspension pending a product decision.

Track owner pause and admin archive independently. Clearing one while the other remains leaves the group paused. Recheck both before resuming. Failed rebind remains an observation. Once the Host tombstone exists, ignore delayed lifecycle, work and binding callbacks even after restart. Only accept CleanupUpdate against the exact current tombstone group and revision. Pending may repeat or complete. Complete is absorbing. Deduplicate callbacks and never replay deletion against another generation.

1. Serialize RequestKey by sender and requestId across operations. Bind contentDigest to the complete logical request including operation, group, scope/targets, parent and body or instruction. Compare immutable content as well. Reuse matching receipts before repeating decomposition or side effects. Different content conflicts. Concurrent duplicates must serialize before decomposition. Persist outcome for response loss.
2. Recheck lifecycle, authorization, exact recipients and budget in the transaction. Commit receipt, one logical message or complete constrained task batch, inbox rows and outbox together. Commit validates row correspondence, not live eligibility. Reject any bad target or budget with no partial writes or wake. A private reply to the human has no agent delivery. Notify only after commit. Serialize each target queue without preemption. Wake contains only delivery ID and claim hint. Notification may repeat, never implies execution.
3. Enforce unique sender/key, original source/recipient, delivery ID, grant per delivery and result per claim as durable constraints. UniqueRows checks a complete related snapshot. Race claim against removal in the same transaction. Revalidate exact binding including revocation generation. Only original claimant can recover the same grant and reread. First terminal result wins. Replays return persisted status. Unknown never auto-runs. Manual retry requires warning and acknowledgment, fresh request and delivery linked to prior attempt. Cancellation only before start. BatchProgress preserves partial outcomes. No rollback of completed effects or exactly-once external execution promise.
4. Human root and chain persist across automatic replies, dispatch and retries. Counter enforces used ≤ limit. BudgetCharge checks same-window inheritance only. Never allow an agent to reset or mint a chain.

RequestReplay requires the stored and incoming RequestContent. Compare the entire decoded operation and arguments using recursively sorted object keys, preserving array order, field presence, Unicode and string whitespace. Equal digest alone cannot justify reuse. Missing originals block replay. Recompute digests from trusted content and resolve the existing receipt and its referenced work in storage. Recheck current access before returning it.

BudgetPolicy is mandatory Host configuration. Without it reject automatic work before decomposition, enqueue, notification or grant. No default limits, duration, quota unit or operation prices. Pin the policy and verified human root to the stored chain. AutomationCheck counts reply/dispatch edges as hops, newly enqueued rows as deliveries, and each charged operation as one rate event. Charge Host-priced quota per operation, including each manual retry, notification attempt and first grant. A retry consumes one delivery on the same chain. Use Host time in the half-open fixed millisecond window. Host serializes rollover, advancing the window and resetting only rate. Persist shared counters and compare before to durable state, reserving capacity atomically before effects. Reuse and recovery spend nothing. If policy, root, chain, timing or remaining capacity cannot be established, block the operation. These accounting conventions are proposed for freeze and require Host confirmation.

## UI · UC-01/03–05/16

GroupPanel is owner navigation. DirectoryIcon aggregates distinct associations. Any effective membership lights it, otherwise uncertainty takes precedence over unlit. Only render discovery badges for discovered groups or unresolved associated entries. SwitchConfirmation requires target name, selected group and all membership outcomes. Explain unlit grants no rights. Confirm only changes view, cancel stays put. Neither joins, sends nor grants. MemberPane lists effective groups for this session only. Invalidate immediately, close and explain on loss. No admin form for ordinary sessions.

DefaultSelection is Host-side validation over the complete current group candidate set. Use DSH creation time, exact canonical locator and verified ordinary members only. Send only DefaultView to the panel. No eligible member leaves the room and management accessible, no auto-create or fallback admin. Keep unknown visible.

DefaultSelection rejects differing definite states anywhere in one group snapshot, including ineligible candidates. Revalidate on contradiction. A single unknown stays visible and ineligible. Paused and pending retain valid ordinary members for viewing. Selection grants no execution authority.

## Contract risks for independent review

- M1 must establish trusted caller/profile and canonical locator resolution across aliases, remounts and remote hosts, supported handle and queue semantics, conditional UI entry and startup ordering. No fallback to client assertions.
- Signature suite, signature encoding, key custody/rotation/recovery, digest algorithm, file layout beyond named files, and crash-safe cross-file/Host publication including offline tombstones remain open. No cryptographic interoperability claim.
- Confirm DSH time precision and equal timestamp policy. Millisecond DTO accepts any tied latest candidate without imposing a tie break. Tool names other than self-check and wire labels are package choices.
- UC-01/16 installation, real DSH/browser behavior, crash races and isolation require later gates. Unit tests supply contract evidence only.
