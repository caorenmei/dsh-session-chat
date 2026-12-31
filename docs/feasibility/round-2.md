# DSH 群组插件实现可行性验证报告（Round 2）

**验证对象**：本机 DSH `0.4.0-rc.2`。  
**环境**：工作区 `.tmp/dsh-home` 下的独立 `DSH_HOME` 和独立 `web` profile，独立随机端口，无用户真实 profile，无真实用户会话参与。  
**原型**：[`spikes/dsh-probe`](../../spikes/dsh-probe/) 是一个只用于测试的 Host bundle：启动后在隔离 profile 中创建会话、调用会话提示服务并删除会话。它用本地 pnpm 装入隔离 profile，手工把包名加入隔离 profile 的 bundle 列表；这不是标准插件安装验证。  
**原始输出**：[`round-2-live-attempt.json`](evidence/round-2-live-attempt.json)、[`round-2-cold-delete.json`](evidence/round-2-cold-delete.json)。

> **Round 3 后续**：插件持有 `AgentHandle` 的实验表明，先释放插件自己的句柄再调用永久删除可一次成功（见 [`round-3.md`](round-3.md)）。因此“无法删除”针对的是 SessionController 所有权路径，不是 DSH 永久删除本身完全不可用；启动竞态、禁用路径和浏览器保留仍未验证。

## 1. 真实运行时结果

| 实验 | 实际操作 | 观察到的结果 |
|---|---|---|
| 用预生成 ID 创建标准会话 | `sessionController.create({sessionId, cwd})` | 返回相同 `sessionId` 和 `agentPreset: "standard"`，说明“先登记操作与 ID、再创建会话”的创建 saga 有真实 API 支撑 |
| queue 模式重复提交 | 同一个 `requestId`、`mode: "queue"` 连续调用两次 `sessionController.prompt` | 两次都返回 `{accepted:true}`；会话日志只有一次 `agent/inbox/spliced`（`target: "next-turn"`，`inserted` 一项），其 `rpcId` 是该请求号；随后只有一条相同消息 id 的 `user/message`。第二次调用没有再次入列 |
| 删除已经加载的会话 | 会话仍由 API SessionController 持有写句柄时调用 `workspaceRegistry.deleteSession` | 五次重试均为 `SessionAlreadyOwnedError: session ... is already owned by an active write handle`，删除失败 |
| 删除已归档但仍加载的会话 | 删除失败后调用 `workspaceRegistry.archiveSession(sessionId, {stopActivity:true})`，再删除 | 归档成功；删除仍为 `SessionAlreadyOwnedError`。归档后会话不在 `listSessions()` 结果中，但这不能当作已永久删除 |
| 重启后删除冷会话 | 关闭隔离 DSH 进程，重新启动；由探针直接删除上一进程留下的已归档会话 | `deleteSession` 成功返回该会话 id，并收到一次 `workspace/session-deleted` 通告 |

## 2. 结论与影响

### 2.1 创建和队列幂等有真实证据

- 预生成 Session ID 再创建标准会话的恢复流程可行。
- `prompt(mode:'queue', requestId)` 的重复请求没有重复入列，请求号确实从已持久化的收件箱/消息记录查重。队列插入目标是 `next-turn`，支持将其作为“只发领取提示”的机制。
- 尚未实测“目标正忙时第二个提示是否确实等当前回合结束”“冷会话被队列唤醒”“进程在提交与请求之间崩溃”三件事；这些应在下一轮用长回合或测试模型适配器覆盖。

### 2.2 立即删除已加载会话在当前版本被阻断

这是必须写回规格的实现约束，不是可以通过捕获报错忽略的问题：

- `workspaceRegistry.deleteSession` 需要等到会话写句柄被释放。Web 的 `sessionController.create/prompt` 会发布并保持一个 Agent；它只把 `AgentHandle.agent` 返回，句柄本身在控制器内部丢弃，没有找到 `sessionController` 的公开“卸载单个 Agent”方法。
- `AgentRegistry` 的公开约定是**只有创建句柄的持有者能 `dispose()`**；`ctx.agents.get(id)` 只返回裸 Agent。`ctx.agents` 服务目录没有按会话 id 卸载的方法。因此作为普通插件，无法用已核实的公开 API 强制释放一个由 SessionController 加载的会话。
- 归档和取消当前回合只停止运行/隐藏列表项，不会释放写句柄；重启进程后会话变冷，永久删除才成功。
- 当前 DSH 客户端没有原生永久删除按钮，所以“普通会话菜单删前提示”问题尚未出现；但“群组删除时删除管理员会话”会遇到这个更直接的写句柄限制。

对 v0.3 契约的影响：

1. “确认后立刻删除管理员会话，再移除群”的现有实现假设不成立。需要先解决释放句柄，不能把失败显示成已删除。
2. 可行的候选路径（均需进一步验证，不能直接承诺）：
   - **DSH 提供卸载/删除前释放能力**：会话控制器响应 `workspace/session-stop` 释放自己的 Agent，或提供受支持的按 ID 卸载接口；这是最符合标准会话语义的修复方向。
   - **由插件持有管理员 AgentHandle**：用公开的 Agent 创建/恢复 API 取得句柄并在删除时释放。风险是必须复现标准会话的预设、模型选择和工具挂载，且与 UI SessionController 的加载/保留并存关系未验证；不应在无原型证明前采用。
   - **延迟物理删除**：确认后立刻停止群、撤销访问和未领取任务，但管理员会话要等下一次 DSH 重启后才能永久删除。这改变了“删除管理员会话与群同步物理消失”的产品承诺，必须由您裁决，不能静默采用。
3. 当前版本不应把“源文件存在 `deleteSession`”当作删除门槛已通过；Round 1 报告中的“当前版本可行”结论据此降级为“存在运行时阻断，待解决”。

## 3. 下一步

1. 查清是否存在标准支持的卸载/释放路径；若没有，形成给 DSH 宿主的最小修复需求（删除时释放 API SessionController 的句柄），并保留延迟删除作为待裁决备选。
2. 用隔离 profile 验证真正长时间运行的会话：queue 提示不插当前回合、重复请求不重复入列、提示只含投递 ID、领取后响应丢失恢复。
3. 建最小 Host + Client 测试包，验证成员条件入口和右侧栏打开/关闭；当前仍是源码级可行结论。
4. 做一次真正的 GitHub 源安装，验证构建产物与插件启用，而不只是在隔离 profile 手工编辑 bundle 列表。
