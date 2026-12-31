# Gate 1 独立复审 R2 · 2026-12-31

**PASS，可启动 M2.1。** [首审](G1-review.md) 的 G1-1（高）与 G1-2（中）在本次受审快照中关闭。依据[规格 §§2–6 与验收映射](../../docs/v0.4/spec/v0.4-spec.md)、[执行计划 §§2、4–7](../../docs/v0.4/process/execution-plan.md)和[冻结契约](../../packages/contracts/README.md)。结论限 M1 可行性，不授予生产安全、真实远程或后续 Gate 通过结论。

**快照边界**　复审时 HEAD 为 cd7c7da，M1.1 补件尚未提交。单独检出该提交无法复现本次 PASS。以工作树 [files.txt](../../evidence/v04/M1.1/files.txt) 的 LF SHA-256 `a6309bb0b42f0925337eef7595c53225cb0f5aaf3134cf8ffa842b889634fc92` 及其全部输入为准。集成时须带齐下列补件，按提交 blob 复核清单。若内容改变，重验受影响部分。

## 复测及范围

从仓库根运行 `node tests/review/G1-rereview-check.mjs`。见[独立检查](../../tests/review/G1-rereview-check.mjs)和[原始输出](../../tests/review/G1-rereview-results.txt)。Windows Node 25.9.0。原树仅运行只读校验。为遵守写范围，在 tests/review/G1-rereview-copy-* 下复制输入，再执行原版 --lf-copy、原版测试和副本清单再生成，结束后移除该临时目录。未执行任何 run.mjs，未启动 DSH、浏览器或联网，未安装、访问 profile、使用凭据、暂存或提交。历史运行依据源码与保存的事件投影，无法独立认证历史进程或完整会话内容。

自 3a784f9 起，除本次复核输出外的完整差异如下。

- cd7c7da 修改 evidence/v04/M1.2/SHA256SUMS 三条摘要，新增 reviews/v04/G1-review.md、tests/review/G1-check.mjs、tests/review/G1-results.txt。M1.2 验证和运行指令、代码、原日志均未改。
- 工作树修改 evidence/v04/M1.1/{README.md,files.txt}，新增该目录 runtime.ndjson、spikes/v04/identity/inventory.mjs，以及 spikes/v04/identity/runtime/ 下 cordis.patch.yml、index.js、local.cjs、package.json、run.mjs、scope.js、verify.mjs。均在 M1.1 授权路径内。packages/contracts 相对冻结提交 619ff19 无差异。

## G1-1 · 已关闭

[运行说明](../../evidence/v04/M1.1/README.md)与[日志](../../evidence/v04/M1.1/runtime.ndjson)吻合。[工具注册与调度](../../spikes/v04/identity/runtime/index.js)在 DSH 0.4.0-rc.2 Web、Electron Node 24.22.3 下创建三个标准会话。同一个工具由 tools.register 注册。controller.prompt 触发本地 LlmAdapter 产生 tool-call-delta，DSH 调用 execute，sessionQuery.readSession 返回调用、结果和结束事件。原版 verify 在工作树和 LF 副本均通过。逐轮核对 13 个独立调用 ID、参数、回调会话、渲染结果、会话内回合顺序及结束原因。匿名 GET 为 401，CLI 退出。缺上下文是单独直调，返回 CALLER_UNAVAILABLE，不算第 14 个模型回合。

[定位实现](../../spikes/v04/identity/runtime/scope.js)从 exec.agent.session.id 取 caller，校验 ctx.agents 对象同一性、Web profile 目录与 ctx.baseUrl、resolveBySession 的工作区、归档状态和独立标准会话头的 ID、原 cwd。对可读结果同时复核管理员，快照后重查 Agent、主机和 cwd。原会话头仅作交叉核对。workingDirectory.host 明确返回该版本本地标记 undefined 且 exec.host 未指定才可走本地分支。服务缺失或查询异常没有本机兜底。workingDirectory.get、ctx.fs.resolve/stat/processPath 和原生真实路径、设备及文件 ID 确定位置。独立重算日志内 profile URL 与目录元组摘要，核对管理员和调用者位置。固定根下经 contains、路径检查和 readBytes 取快照，再交签名验证器判定。

| 场景 | R2 观察 |
|---|---|
| 同目录三个会话与切回 | admin、member、none/no_binding，回到成员第 2 回合仍为 member。切换指控制器换目标，未测冷恢复或 UI 切换后的工具执行。 |
| 非成员分别自报管理员 ID、角色、cwd | 三次 INVALID_INPUT，均未进入 owner 查询或快照。 |
| 移走成员绑定 | unknown/unverified，原因 unreadable。 |
| 同 cwd 选 offline-probe、目录消失 | 均 UNVERIFIED，无 scope 或快照。改到其他目录也拒绝。 |
| Windows junction、同路径换目录 | 别名解析回原目录可验证。替换后文件 ID 从 1125899906876843 变为 2533274790430214，UNVERIFIED。 |

原始身份套件在干净 LF 副本 **20/20**，包括签名、复制与回放、撤销重入、未知、最小披露及只读检查。README 明示本地模型只生成调用，单群初始化、签名密钥、绑定及 Host 修订由夹具提供，离线远端只经真实服务选中替身。profile 摘要限同进程命名空间。以上足以证明本地调用来源与拒绝路径。真实远程、跨重启身份、并发替换安全和生产写权限仍未证实。未将源码中的对象或 profile 比对当作已注入全部反例。

## G1-2 · 已关闭

按 .gitattributes 的 text=auto eol=lf 独立枚举、查重并验 SHA-256，清单自身不计入。所有 NDJSON 和九张 PNG 均按原字节保留。

| 清单 | 结果 |
|---|---|
| M1.1 | 16/16，正常与 --lf-copy 后复验均通过。6 项已有相同 HEAD blob，包括 results.txt 归一化后与 schema.js。另 10 项为 README 更新和 9 个新输入。连同清单逐项用 git hash-object --path 核实拟入库字节，未写 Git 对象。 |
| [M1.2](../../evidence/v04/M1.2/SHA256SUMS) | 15/15 与 HEAD blob 相同。当前树和干净 LF 副本均通过。副本再生成与提交清单逐字节一致，修正项为 schema.js、lifecycle/index.js、lifecycle/run.mjs。 |
| [M1.3](../../evidence/v04/M1.3/SHA256SUMS) | 23/23 与 HEAD 一致，离线 verify 通过。 |

M1.2 inventory 仍按本地原字节处理，与[现有说明](../../spikes/v04/lifecycle/README.md)一致。生成和验证须使用仓库规定的 LF 检出。手动转换为 CRLF 后不具可移植性，不能在混合换行目录直接刷新清单。

## 放行顺序和保留条件

1. **现在仅启动 M2.1**，做插件骨架、构建、preset、Host/Client 装卸，预留就绪屏障。公告 URL 不能证明已独占句柄。
2. **M2.1 完成后可并行 M2.2、M2.3**。前者做事务、迁移、约束、恢复与审计，分开持久化业务回执、投递、通知尝试、领取及结果。后者做文件发现、签名、精确绑定、撤销代际、unknown 和缓存失效。验证目标服务权限、持久主机与目录标识、密钥丢失、替换竞态及重启。无法解析时拒绝，保留未知。
3. **M2.3 完成后可做 M2.4**，实现所有者、管理员、成员授权与只读自查。每次重取事实、写事务内复核，禁止模型自报、缓存授权或泄露无关信息。G2 独立验上述行为、存储崩溃与迁移。不得直接照搬夹具。

[M1.2 重启](../../evidence/v04/M1.2/restart.ndjson)中控制器先持有时 resume 和 delete 均为 SessionAlreadyOwnedError，前后均 refuse_external，[第三进程](../../evidence/v04/M1.2/verify.ndjson)仅见两名预期存活者。另一已删除目标的描述缺失、篡改均 unknown，恢复有效描述才 pending_rebind。预期拒绝不阻塞 M2。M3.1 须先恢复并核实自持句柄，外持或删除失败保留状态并提示重启。G3 继续测丢事件、归档、群组模式重绑与终止。Desktop、HMR、管理器禁用再启用、浏览器保留及初始化期认证访问仍待验。

[M1.3](../../evidence/v04/M1.3/README.md) 的登录门、成员入口与返回、非成员和未知隐藏通过保存的 DOM 复验。静态 ID 无法证明动态撤销或授权，真实账户仍 blocked。暖队列一次排空。[冷重启](../../evidence/v04/M1.3/restart.ndjson)重复请求 +5711 ms 获 accepted，至 +12530 ms（公告后 5005 ms）仍无第二轮。+12542 ms 新请求后第 25、35 项依次消费旧、新消息。窗口内自启失败仍成立，不推断永久停滞。M4 须按目标串行恢复未领取投递，验证受支持的恢复方式或同 deliveryId 的新通知，限次退避并复核状态、绑定及预算。不可重复创建业务或领取授权，暂停和待重绑不唤醒，未知结果不自动重跑。G4 再验。上述限制不阻塞 M2 设计，也未计为通过。
