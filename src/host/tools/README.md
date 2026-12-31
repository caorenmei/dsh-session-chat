# Read-only group_self_check · M2.4

```js
import { sessionPorts, selfCheck, registerSelfCheck } from './index.js'

const ports = sessionPorts(identityPorts)
const check = selfCheck(ports)
const result = await check({ groupId }, exec)
registerSelfCheck(ctx.tools, defineTool, ports)
```

The optional registration adapter accepts an injected factory and registry, returns the registry result and follows the M1.1 independent tool convention. execute(args, exec) returns JSON text. The direct handler returns SelfCheckOutput. The caller supplies strictly decoded plain JSON. Only optional groupId is accepted. The actual tool execution context is separate. No SDK, bootstrap or UI registration happens at import.

Use the same [M2.3 capabilities](../identity/README.md) including dshCaller and the Host resolver for live profile, host and cwd validation. exec.agent.session.id alone cannot authenticate a session. Missing or contradictory caller yields CALLER_UNAVAILABLE. Failed location resolution or discovery yields UNVERIFIED. Only successful discovery can yield an empty list. Explicit filters outside discovery return FORBIDDEN without probing the record.

M2.3 discover unions Host associations and local folder names. Its query assumes an associated ID and can verify a canonical tombstone independently of caller location. The adapter checks store.associated again for each candidate. Supply the complete trusted index of exact session and directory associations, including retained history where appropriate. For folder-only hints the adapter evaluates through a second M2.3 instance with no Host records, preventing arbitrary folder names from probing unrelated records. These candidates can only produce uncertainty. No direct file access or repair occurs in the adapter.

Results contain only groupId and validated Identity per association. The frozen shape preserves role unknown, bounded reasons, file_only and lifecycle overlays. No capability list, caller details, paths or content. Use [access](../access/README.md) afresh for every operation. Tests can inject caller(exec) returning SessionCaller and identity with discover and query in place of sessionPorts.
