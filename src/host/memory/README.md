# Host memory · M3.3

Host-only ESM for UC-11, UC-12–15. One profile, one exclusive M2.2 store, one M3.2 coordinator. The service takes explicit text only. It never reads messages or extracts private conversations.

## Wiring

```js
import { createMemory, createMemoryCleanup } from './index.js'

const lifecycle = createLifecycle({ ...ports, cleanGroupMemory: createMemoryCleanup(ports) })
await lifecycle.start()
const memory = createMemory({ ...ports, lifecycle })
const slot = { groupId, kind: 'member' }
const before = await memory.read(exec, lifecycleRevision, slot)
const after = await memory.write(exec, lifecycleRevision, {
  ...slot, expectedRevision: before.revision, body,
})
```

Supply the same [lifecycle ports](../lifecycle/README.md), including store, profileId, key, resolve, files and authenticated caller. Use the current Host snapshot's row.revision for lifecycleRevision. Use the separate file revision for expectedRevision. Call outside coordinator callbacks. withGroup serializes the full operation, checks canonical identity and provides fenced synchronous store CAS. The work gate covers messaging operations only.

- read(exec, lifecycleRevision, { groupId, kind }, ownerTarget?) accepts group or member. A session always addresses itself for member. Only authenticated owner calls for member require the separate trusted target session ID.
- write(exec, lifecycleRevision, { groupId, kind, expectedRevision, body }) is session-only. The service builds and validates MemoryWrite with a derived target.
- correct(ownerExec, lifecycleRevision, writeInput, ownerTarget?) is the explicit owner correction channel. Authenticate each action separately. The same target rules and file permissions apply. No implicit owner fallback.
- Pass strictly decoded plain JSON. Keep exec, lifecycle revision, owner target, errors, audit and metadata inside the Host. Do not expose these methods directly as RPCs. Restrict discovery and map unrelated IDs to a uniform denial before returning bounded errors to clients. Adapter exceptions propagate internally, including sandbox and transport failures.

## Ownership

| Effective actor | Group | Own member file | Other member file |
| --- | --- | --- | --- |
| Current admin | Read and write | Read and write | Denied |
| Member | Read | Read and write | Denied |
| Owner | Read and explicit correction | N/A | Read and explicit correction for a live current binding |
| Unverified, removed or archived session | Denied | Denied | Denied |

The table applies while active. Both `paused` and `pending_rebind` preserve authorized reads and deny all writes and owner corrections, including member self-writes. Pending rebind has no current admin. M2.4 must authorize the mutation before memory file access and again for the intent and commit transactions. A suspension denial leaves bytes, heads and audit unchanged. After rebind the new admin can continue the canonical file and the owner can resume explicit corrections. Use the new lifecycle revision and the current file revision.

Removal leaves bytes untouched. Rejoining with the same session ID needs a new binding. An existing file from a prior or unknown binding stays blocked for that session until the owner explicitly corrects it for the new binding. A verified missing file allows fresh creation. Deleted groups reject all access. Lifecycle alone calls cleanup after terminal publication under its fence. The adapter reads the M3.2 lifecycle.groups ledger, verifies the matching signed terminal generation, and conditionally removes only group.md. Confirmed absence succeeds. A failure returns false and M3.2 keeps cleanup pending for explicit retry. No member files or sessions are deleted.

## File and version semantics

The [M2.3 FileScope](../identity/README.md) root is the bound cwd's .dsh/groups. Paths are g-<hex group ID>/group.md at the canonical locator and g-<hex group ID>/members/<hex session ID>.md at the member locator. Hex is lowercase UTF-8. No input path is accepted.

For memory, files(location, policy) receives groupId, operation, state and the exact target binding. Apply the target session's permissions even for owner corrections. A null binding requires independently authorized canonical access for pending reads or terminal cleanup. Identity verification uses the standard one-argument port. Reject unsupported hosts, redirects, symlinks, reparse points, hard links, changed roots and ambiguous permissions. Enforce containment and atomic conditional publication at the target, including directory creation, durable flush and removeAtomic. Return null only for certain absence, false for a lost CAS, and throw on denied or uncertain operations. No local fallback or escalation. Workspace processes with independent filesystem rights can still see or change files.

maxBytes defaults to 262144 and accepts 1 through 4194304 within the M2.3 read limit. Preserve UTF-8 bytes including CRLF and BOM. Reject invalid UTF-8, oversized content and non-scalar input. MemoryWrite requires nonblank text. External zero-byte files are readable as empty strings. Unreadable files throw. Cleanup hashes raw bytes and needs no text decoding.

Successful calls return body, revision, contentHash, bindingId (member slot), author, observedAt and frozen versions. Verified absence has null body, hash and revision. Each existing file gets an opaque revision and lowercase SHA-256. The memory.heads bucket persists the latest observation. A changed hash creates a fresh revision with unknown author. Every acknowledged write advances revision even for identical text. Changes undone between observations can be invisible. Compare expectedRevision first and pass the observed hash or null into writeAtomic, then verify readback. Never retry blindly.

For each attempt start with {} and merge only the versions of actual reads, e.g. Object.freeze({ ...groupRead.versions, ...memberRead.versions }). Each read supplies exactly groupRevision or memberRevision including explicit null. Keep the original immutable snapshot on retry. M4 owns per-attempt read tracking, consistency across reads, validation and persistence. No task or message tables here.

Audit intent precedes publication. A second transaction records committed and the head after verification. Both carry target, lifecycle generation, author role and session binding where applicable, expected and new revisions, digest and timestamp. Neither stores text. SQLite and external files cannot share a commit. On lost acknowledgment inspect audit by revision and reread under authorization. An unmatched intent is ambiguous. Unattributed bytes remain unknown, with no automatic rollback or replay.

Real transport, profile fence, production sandbox enforcement, bootstrap, packaging and UI projection remain integration work. Run `node --test tests/host/memory` from the repository root.
