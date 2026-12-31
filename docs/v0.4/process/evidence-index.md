# v0.4 实施证据索引

本索引只记录可复现证据的入口和状态。产品功能完成与否以独立 Gate 复核为准，不以本索引中的“已写/运行”代替通过。

## M0 规格与契约

| 任务 | 状态 | 证据/产物 |
|---|---|---|
| M0.1 v0.4 规格 | 完成，Gate 0 通过 | [`../spec/v0.4-spec.md`](../spec/v0.4-spec.md) |
| M0.2 接口契约 | 完成，独立 Gate 0 R6 通过，冻结为 M1 基线 | `packages/contracts/`、`evidence/v04/M0.2/`、[`G0-r6-review.md`](../../reviews/v04/G0-r6-review.md) |
| M0.3 Git 仓库基线 | 已完成 | 提交 `ef75368`（v0.4 规格、执行计划、历史可行性资料与探针） |

## M1 探针（Gate 1 PASS，2026-12-31）

- M1.1 文件身份、签名绑定、真实 DSH 运行时 caller/规范位置、`group_self_check` 最小披露：`spikes/v04/identity/`、[`M1.1 报告`](../../evidence/v04/M1.1/README.md)。20/20 身份测试、13 轮真实 DSH 工具调用、16/16 LF 清单通过。
- M1.2 管理员句柄、删除失败、启动屏障：`spikes/v04/lifecycle/`、[`M1.2 报告`](../../evidence/v04/M1.2/README.md)。控制器先占拒绝与 Desktop/HMR/禁用/浏览器保留为已记录边界。
- M1.3 最小 Host+Client 包、条件入口、sidebarRight、忙回合/冷恢复：`spikes/v04/integration/`、[`M1.3 报告`](../../evidence/v04/M1.3/README.md)。冷队列重复回放不自行唤醒，需新 requestId 提示/恢复，属已记录恢复要求。

## 历史可行性证据（v0.3 结论，不作为 v0.4 通过证据）

- [最终可行性评估](../../feasibility/assessment.md)：有条件可行，未可投入生产。
- [Round 1](../../feasibility/round-1.md) 至 [Round 6](../../feasibility/round-6.md)：源码与隔离 DSH 运行探针结果。
- [Round 2 原始输出](../../feasibility/evidence/round-2-live-attempt.json)、[Round 3 插件自有句柄](../../feasibility/evidence/round-3-plugin-owned-handle.json)、[Round 4 重启竞态](../../feasibility/evidence/round-4-resume-race.json)、[Round 5 启动屏障](../../feasibility/evidence/round-5-startup-result.json)。

## Gate 复核

- Gate 0：**PASS**，[最终裁决 `G0-r6-review.md`](../../reviews/v04/G0-r6-review.md)。此前五轮 FAIL 与修复证据保留：[初审](../../reviews/v04/G0.md)、[复审](../../reviews/v04/G0-rereview.md)、[R3](../../reviews/v04/G0-final-review.md)、[R4](../../reviews/v04/G0-r4-review.md)、[R5](../../reviews/v04/G0-r5-review.md)。M1 运行时、签名、UI、安装仍未验证。
- Gate 1：**PASS**（工作树快照），[复审 `G1-rereview.md`](../../reviews/v04/G1-rereview.md)。首次 FAIL 见 [`G1-review.md`](../../reviews/v04/G1-review.md)；G1-1 真实运行时调用链和 G1-2 LF 清单均已关闭。M2.1 可启动；M2.2/M2.3 依赖 M2.1，M2.4 依赖 M2.3。
- Gate 2：**PASS**，[独立复核报告](../../reviews/v04/G2-review.md)。52 项测试、独立崩溃恢复和组合探针通过；冻结契约未变；M3.1 可启动，M4 等待 Gate 3。
- Gate 3：**PASS**，[最终复审 `G3-r3-review.md`](../../reviews/v04/G3-r3-review.md)（提交 `3c33baf`）。此前 FAIL 及修复证据保留：[初审](../../reviews/v04/G3-review.md)、[R2](../../reviews/v04/G3-rereview.md)。186/186 测试、原 G3/R2 与 R3 探针通过；M4.1 可启动，M4.2 依赖 M4.1。
- Gate 4–6：按 [`execution-plan.md`](execution-plan.md) 逐门产出。

## M3 实现（Gate 3 PASS，提交 `35a6975` / `7f14c21` / `1176e92` / `3c33baf`）

- M3.1 管理员句柄注册表与启动屏障：隔离 DSH 冒烟、24/24 运行时测试；[证据](../../evidence/v04/M3.1/README.md)。
- M3.2 生命周期状态机与清理协调：34/34 测试；[证据](../../evidence/v04/M3.2/README.md)。
- M3.3 群/成员记忆所有权与清理：12/12 测试；[证据](../../evidence/v04/M3.3/README.md)。
- 三条 Gate 3 阻断均已修复并由新独立 Codex 复核：待重绑记忆写权限一致拒绝、关闭后启动严格拒绝、同步关闭与最终句柄检查竞态不再发布 ready。`src/host/lifecycle`、`memory`、`runtime` 实际 DSH 集成与 Desktop/HMR 仍属后续门条件。

## M2 实现（Gate 2 PASS，2026-12-31，提交 `99c29fd` / 复核 `7b7ed0b`）

- M2.1 标准 Host+Client 骨架：`src/bootstrap/`、`src/client/`、根清单；7/7 测试、隔离 DSH 加载/卸载通过；[证据](../../evidence/v04/M2.1/README.md)。
- M2.2 SQLite 事务存储、迁移与崩溃恢复：Node 25 与 DSH Node 24 各 13/13 测试，真实子进程崩溃恢复通过；[证据](../../evidence/v04/M2.2/README.md)。
- M2.3 Ed25519 文件身份：15/15 测试、LF 清单通过；[证据](../../evidence/v04/M2.3/README.md)。
- M2.4 27 项操作授权与可信只读 `group_self_check`：17/17 测试、LF 清单通过；[证据](../../evidence/v04/M2.4/README.md)。
- Gate 2：**PASS**，[独立复核报告](../../reviews/v04/G2-review.md)，独立结果 `tests/review/G2-results.txt`。52 项单元测试、崩溃恢复与组合探针通过；生产 DSH 集成、跨服务并发、Desktop/HMR 与浏览器保留仍为后续门条件。**M3.1 可启动；M3.2/M3.3 依赖顺序；M4 等待 Gate 3。**
