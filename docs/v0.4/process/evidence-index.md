# v0.4 实施证据索引

本索引只记录可复现证据的入口和状态。产品功能完成与否以独立 Gate 复核为准，不以本索引中的“已写/运行”代替通过。

## M0 规格与契约

| 任务 | 状态 | 证据/产物 |
|---|---|---|
| M0.1 v0.4 规格 | 已落盘，待 Gate 0 复核 | [`../spec/v0.4-spec.md`](../spec/v0.4-spec.md) |
| M0.2 接口契约 | Codex 实现中 | `packages/contracts/`、`evidence/v04/M0.2/` |
| M0.3 Git 仓库基线 | 已完成 | 提交 `ef75368`（v0.4 规格、执行计划、历史可行性资料与探针） |

## M1 探针（待 Gate 0 后启动）

- M1.1 文件身份、签名绑定、运行时 caller、`group_self_check` 最小披露：`spikes/v04/identity/`。
- M1.2 管理员句柄、删除失败、启动屏障、Desktop/HMR/禁用、浏览器保留：`spikes/v04/lifecycle/`。
- M1.3 最小 Host+Client 包、条件入口、sidebarRight、忙回合/冷恢复：`spikes/v04/integration/`。

## 历史可行性证据（v0.3 结论，不作为 v0.4 通过证据）

- [最终可行性评估](../../feasibility/assessment.md)：有条件可行，未可投入生产。
- [Round 1](../../feasibility/round-1.md) 至 [Round 6](../../feasibility/round-6.md)：源码与隔离 DSH 运行探针结果。
- [Round 2 原始输出](../../feasibility/evidence/round-2-live-attempt.json)、[Round 3 插件自有句柄](../../feasibility/evidence/round-3-plugin-owned-handle.json)、[Round 4 重启竞态](../../feasibility/evidence/round-4-resume-race.json)、[Round 5 启动屏障](../../feasibility/evidence/round-5-startup-result.json)。

## Gate 复核（待写）

- Gate 0：`reviews/v04/G0.md`，独立 Codex 复核 M0.2 与规格一致性。
- Gate 1–6：按 [`execution-plan.md`](execution-plan.md) 逐门产出。
