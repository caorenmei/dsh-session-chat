# DSH 群组插件实现可行性验证报告（Round 3）

**验证对象**：隔离 `DSH_HOME` 下的 DSH `0.4.0-rc.2` web profile，无真实用户会话。  
**新增实验**：管理员会话不再先由 `sessionController.create` 创建，而由测试插件通过公开的 `ctx.agents.create` 创建并**持有 AgentHandle**；按标准 `agentPresets` 挂载和模型选择设置，调用同一 `sessionController.prompt`，验证后先释放句柄，再永久删除。  
**原始输出**：[`round-3-plugin-owned-handle.json`](evidence/round-3-plugin-owned-handle.json)。

> **Round 4 后续**：重启探针已验证插件先 `resume` 并持有句柄时，释放后删除仍能成功；若普通会话服务先加载同一会话，插件无法取得句柄、删除报 `SessionAlreadyOwnedError`。见 [`round-4.md`](round-4.md)。

## 1. 实验结果

| 步骤 | 操作 | 观察 |
|---|---|---|
| 创建由插件拥有的管理员会话 | `ctx.agents.create({sessionId, meta:{cwd, agentPreset}, setup})`，setup 安装模型选择并调用公开的 `agentPresets.mount(agentCtx, "standard")` | 创建成功，返回 `AgentHandle`，`agentPreset` 为 `standard`；`ctx.agents.get(id)` 可见 |
| 用现有会话服务交互 | 对该会话调用两次同 `requestId` 的 `sessionController.prompt(mode:'queue')` | 两次返回接受；请求号只对应 1 个不同消息 id，没有二次入列。`sessionController` 会复用插件拥有的活 Agent |
| 释放句柄 | 在同一个插件进程内 `await handle.dispose()` | 句柄释放后 `ctx.agents.get(id)` 为 undefined，会话仍在持久化存储中 |
| 立即永久删除 | 释放句柄后调用 `workspaceRegistry.deleteSession(id)` | 一次成功返回该 id，不再报 `SessionAlreadyOwnedError`；随后收到 `workspace/session-deleted` 通告 |

对照 Round 2：由 `sessionController.create` 创建的活会话没有句柄可释放，归档后再删除仍失败。改为插件持有 AgentHandle 后可以正常冷化并删除，说明**“无释放 API”不等于“删除无解”**；但方案仍有下面这些宿主生命周期前提。

## 2. 可采用的路线与限制

### 2.1 可行的技术路线

管理员会话必须由插件通过 `ctx.agents.create/resume` 创建或恢复，并由插件持有每个管理员会话的 `AgentHandle`。只有在删除群时先释放句柄、再调用 DSH 永久删除，才能解决活会话写句柄阻塞。对已经冷存的管理员会话，直接调用永久删除即可。

这要求插件承担两项标准会话初始化责任：

1. 按 DSH 的 Agent preset 解析挂载设置；本实验使用公开 `agentPresets.resolve(undefined)` + `agentPresets.mount`，并调用公开导出的 `installModelSelection`。
2. 把创建/恢复与持久 pending 操作结合：重启后插件要先恢复所有有效群的管理员会话并持有句柄，不能等 UI 先加载；创建失败时释放已持有的句柄；删除前先释放。释放后必须调用 DSH 永久删除，否则会话只是卸载而非删除。

插件所用的 `installModelSelection` 是从 DSH 的 `@deepseek-ai/dsh-agent` 公共导出获取的（探针用安装路径导入）；产品插件必须通过 DSH 支持的包解析/兼容声明获得它，不能内嵌或绕过安装目录。

### 2.2 尚未关闭的生命周期风险

- **启动竞态**：若用户在插件恢复管理员句柄前从普通 DSH 会话入口打开管理员会话，`sessionController` 会创建一个它自己的句柄。插件不能夺回；删除可能再次被活动写句柄阻断。插件需要在 UI 可操作前完成恢复，并确保插件禁用期间管理员会话不被 UI 另行加载。当前加载顺序与注册时点尚未实测。
- **插件禁用/重启用**：禁用会释放插件持有的句柄，管理员会话变为冷会话；重新启用后恢复可以重新持有。若用户在禁用期间从普通会话打开管理员，重启用后可能拿不到句柄。需要明确阻止该路径或给出状态/重启提示。
- **浏览器保留**：探针没有挂载真实浏览器客户端。删除时若右栏或会话视图仍保留管理员会话，是否还有额外的 Host 保留会阻止删除、以及发布 `session-stop` 后 UI 是否及时释放，尚未验证。
- **标准会话兼容性**：探针确认了预设、模型选择、会话读取和 `sessionController.prompt` 可用，但尚未通过浏览器打开会话验证标题、工具、权限、侧栏和恢复与普通会话一致。插件直接创建 Agent 时还必须补齐 workspace 归属/列表可见性，不能只验证内部对象成功。
- **计划中的“标准会话”不改变**：产品仍要求管理员是普通 DSH 会话；由插件持有进程内句柄是生命周期实现细节，不能变成自定义不可恢复的会话类型。

### 2.3 对“删除群”的结论

- 已证明“插件持句柄 → 删除前 dispose → DSH 永久删除”可行，可作为首选实现路线，不再只有延迟删除或等宿主大改。
- 还不能宣布删除门槛完全关闭，直到启动竞态、禁用重启用路径、真实浏览器保留和 UI 检查全部通过。否则仍可能出现 `SessionAlreadyOwnedError`。
- 若坚持由官方 `sessionController.create` 作为唯一创建路径，需要宿主在删除停止流程中释放它自己的 AgentHandle；当前版本没有这个公开动作。

## 3. 下一步

1. 在隔离 profile 中做“死亡重启恢复”探针：把群管理员会话 ID 存到测试记录里，重启时由测试插件在 UI 之前恢复并持有句柄，再通过真实 web/browser 打开管理员会话，检查其普通会话 UI 和删除可用性。
2. 测试管理员会话被普通会话入口先加载的情况，决定是否必须由宿主提供删除前释放或启动顺序保证。
3. 建立同时含 Host 和 Client 的最小包，验证成员头部条件入口与右侧栏页；这是仍未做 UI 运行验证的门槛。
