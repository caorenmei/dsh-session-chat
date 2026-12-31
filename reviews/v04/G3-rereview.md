# Gate 3 · M3 独立复审 R2 · 2026-12-31

**FAIL，M4.1 暂缓。** 受审版本 `f3d8c575e4e6d928a344d14dfe964d49a5e5f3d7`。[首审](G3-review.md) G3-1、G3-2 均已关闭。新增一项中等严重度阻断问题。M3.1 独立启动屏障在最终检查中收到关闭通知后仍可报告就绪。M3.2 对同一通知正确拒绝。未发现越权、重复删除或句柄泄漏。

## G3-R2-1 · M3.1 关闭中仍发布 ready · UC-16

从仓库根执行 `node --test --test-reporter=spec --test-name-pattern="final live check" tests/review/G3-rereview-probes.mjs`。[探针 116–149](../../tests/review/G3-rereview-probes.mjs#L116) 只恢复一个标准管理员。端口在取得句柄后第二次读取 live 时同步触发 AbortController，监听器按 [M3.1 卸载示例](../../src/host/runtime/README.md) 调用 close，不等待它。live 正常返回同一 agent。调用 close 前 phase 仍是 starting，返回时已是 closing。

[实测 397 行起](../../tests/review/G3-rereview-results.txt#L397) 出现 `starting → closing → ready → closed`。等待 start 得到成功、held 为 true，随后恰好释放一次，再次启动拒绝。预期原屏障也拒绝且不再出现 ready。[注册表 102–116](../../src/host/runtime/index.js#L102) 仅在进入最终循环前检查关闭状态。同步调用 live 期间 [close 262–275](../../src/host/runtime/index.js#L262) 已置 closing 并排队释放，循环返回后仍写入 ready。

触发条件限同步重入。端口契约要求 live 同步返回注册对象或 undefined，本例满足该约定。未证明真实 DSH 的 agents.get 会触发卸载。[对照探针 151 行起](../../tests/review/G3-rereview-probes.mjs#L151) 使用签名记录和只读存储替身，协调器在相同位置关闭，start 返回 CLOSED，snapshot 返回 NOT_READY，释放一次。M4.1 经协调器的路径受到保护。按本轮对 **M3.1 和 M3.2 各自** 的严格要求，注册表公开屏障自身的成功信号仍阻断 Gate 3。

**复测要求**　交回 M3.1 实现者。最终外部检查返回后、发布 ready 前再次确认未关闭。关闭应进入拒绝和释放路径。复跑本例与协调器对照、正常共享启动、延迟恢复、外持替换和释放失败重试，更新任务清单后独立复核。

## 首审回归与规格映射

依据[规格 §§2–6、UC-02/06/07/09–16](../../docs/v0.4/spec/v0.4-spec.md)、[冻结契约](../../packages/contracts/README.md#L100)及[执行计划 §§2–4](../../docs/v0.4/process/execution-plan.md#L40)。

| 范围 | 核验结果 |
| --- | --- |
| G3-1 · M3.3 · UC-11–13 | [写路径](../../src/host/memory/index.js#L93) 在接触记忆文件前、意图和提交时均用实际写操作调用 [M2.4](../../src/host/access/index.js#L35)。原 R8 从 active 和所有者暂停进入 pending 均返回 PENDING_REBIND，原字节保留、无新增审计。作者测试覆盖所有者暂停。R2 另测归档暂停、已有文件与首次创建、待重绑重开。拒绝时禁止读取 md，逐项比较文件存在性和字节、完整 heads、生命周期行与审计。成员和所有者仍能读。原绑定保留，重绑后旧管理员被拒，新管理员与成员可写，两类所有者纠错各有 intent 和 committed。 |
| G3-2 · M3.2 · UC-16 | 原 R5 关闭后启动拒绝，live 为零。[协调器](../../src/host/lifecycle/index.js#L94) 在外层 fence 返回后才置 ready，关闭立即撤销就绪。启动前、首轮排队、恢复中、退出 fence 时及成功后关闭均有覆盖。迟到句柄释放，失败可重试，替换实例重新持柄。R2 三管理员计划在第二次恢复中关闭，前两个原能力各释放一次，第三个未获取。 |
| M3.1–2 · UC-02/07/12/13 | 原 R1–4 及模块测试覆盖同 ID 外持、错误配对、拒删、应答丢失、未知事实、并发删除、迟到事件和异地重绑。外持未被接管，重复请求仅一次删除，缺失头部不足以转 pending。归档和所有者暂停独立。只有永久缺席、无 live、规范签名有效才转待重绑。原位置群组模式新建，保留历史 ID，无自动提升。 |
| M3.2–3 · UC-09/10/13–15 | [工作边界](../../src/host/lifecycle/work.js) 阻止暂停期间新发送、派发、唤醒及首次领取，原授权可恢复和交结果，无后续发送。R4 保留队列哨兵。R2、R6–7 和单测覆盖签名终止先于清理、保留会话和成员文件、冲突及重开重试、旧文件不复活、链接拒绝、外部编辑和版本冲突。未见给已删除会话写状态。 |

## 可复核证据与范围

运行 `node tests/review/G3-rereview-run.mjs`。[入口](../../tests/review/G3-rereview-run.mjs) 与[完整输出](../../tests/review/G3-rereview-results.txt) 保留各进程退出码。Windows Node 25.9.0、SQLite 3.51.3。总退出码 1，仅上述新增用例失败。

- 输出 1–117 行核对 35a6975、7f14c21、1176e92 和修复提交。相对 708c497，三个 M3 清单覆盖 29 个任务文件。另有首审报告、探针、运行器、结果四项。原运行器假定全部差异均属任务清单，故本轮单列这四项，直接执行未改动的原探针。原探针 LF 摘要与首审日志一致。无根文件、前序模块或契约修改。
- M1.1–M3.3 十份清单逐项去重并核对 HEAD 与工作树，文本归一 LF，PNG 用原字节。十个只读检查和契约生成检查均成功。契约自 619ff19 无差异。[G0](G0-r6-review.md)、[G1](G1-rereview.md)、[G2](G2-review.md) 在原验收范围内未见回归。
- 输出 118–357 行，契约 51/51，store 13/13、identity 15/15、access/tools 17/17、runtime 17/17、lifecycle 34/34、memory 12/12。358 行起原探针 9/9。397 行起 R2 探针 5/6。使用隔离测试夹具和临时密钥。未安装、联网、使用真实凭据或当前 profile。未改作者材料。

## 依赖与非阻断项

Gate 3 通过后才可启动 M4.1 的群聊和私信、收件人鉴权、HostChain、幂等、队列、唯一领取、原授权结果、实际记忆读集和预算。M4.2 等 M4.1，原子派发和执行重试归 Gate 4。M5.1–3 按各自依赖独立排期。跨模块集成等待 M3–M5，发布另经验收。

[M3.1 Web 记录](../../evidence/v04/M3.1/smoke.txt) 限 DSH 0.4.0-rc.2，本轮未启动 DSH。真实传输、永久删除证明、跨服务隔离、远程条件文件操作、掉电恢复、Host 装配与打包、Desktop/HMR、禁用重启和浏览器保留仍待验证。沿用 [M3.2](../../evidence/v04/M3.2/README.md) 与 [M3.3](../../evidence/v04/M3.3/README.md) 的端口假设。这些事项不构成本次阻断原因。
