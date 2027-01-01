# DSH 群组插件 v0.4.0 发布说明

**v0.4.0 已发布**：[GitHub Release v0.4.0](https://github.com/caorenmei/dsh-session-chat/releases/tag/v0.4.0)。构件 `dsh-groups-plugin-0.4.0.tgz` 含 42 个文件，采用 MIT 许可证，Copyright (c) 2026 caorenmei。未发布 npm 包。

SHA-256 为 `dfbf7852655ed9387ad928086a99a754cbb3a24a83edefef77504614ecd1e7da`。

[M7.3 真实 Desktop 隔离验收](../../../evidence/v04/M7.3/README.md)的 8 次启动全部通过，覆盖从下载的 GitHub 发布资产全新安装、群组面板、建群和公开消息、重启持久化、停用与重新启用，以及拒绝无标记存储。解包后的授权与隐私回归通过 9/9。

[公开仓库 dsh-session-chat](https://github.com/caorenmei/dsh-session-chat) 上 `9d6c65e` 的 [Release artifact 工作流](https://github.com/caorenmei/dsh-session-chat/actions/runs/52982208663)已通过。独立复核记录见 [reviews/v04](../../../reviews/v04)。

## 本候选提供

- 标准 Host + Client DSH `0.4.0-rc.2` 插件包：群聊面板、目录会话图标、确认切换、最新有效普通成员默认会话、成员右侧条件页。
- 文件驱动的签名身份、精确会话/主机/目录绑定、撤销/代际/终止记录；群、成员、管理员三类状态与待重绑生命周期。
- 单写者 SQLite 事务、幂等消息/投递/领取/结果、公开/私信范围与显式回复、受控预算、管理员原子派发与人工关联重试。
- 群/成员记忆所有权与版本冲突，所有者纠错与审计，每次尝试的记忆读取集。
- 可复现打包、SHA-256 构件清单、本地校验、GitHub Actions 工作流与隔离 DSH 离线安装加载验证。

## 安装与支持范围

- 本轮仅验收 DSH Desktop 0.4.0-rc.2。Web 测试仅用于回归。Node.js 最低版本为 22.13.0，需支持 `node:sqlite`。
- 仅支持全新安装和全新存储。首次打开 Desktop 初始化 profile 后完全退出，再用宿主 CLI 添加候选包。首次启动前 `<profile>/groups-v04` 必须不存在，需配置预算并允许首次创建密钥。
- 同版本重启会在打开 SQLite 前核对 `clean-install.json`，缺失或无效时报 `unsupported_store`。不支持升级、回滚、数据迁移、复用开发版存储或恢复历史授权。
- 仅支持同一 Host/profile 内已注册的本地工作区。文件写入沿用目标会话的 DSH 权限与沙箱策略，只读会话不能写入。插件不另设文件权限，也不支持远端主机或远端文件系统。

- 拆解派发需要宿主提供受信任的 `groupPlanner`。真实账号登录、真实模型规划和热重载（HMR）不在本轮验收范围内。

## 参考资料

- 规格与用例：[`../spec/v0.4-spec.md`](../spec/v0.4-spec.md)
- 质量门记录：[`reviews/v04/`](../../../reviews/v04)；Gate 0–4 与本地范围 Gate 5 通过记录、各轮失败/修复证据均保留。
- M6.1 端到端证据：[`evidence/v04/M6.1/README.md`](../../../evidence/v04/M6.1/README.md)
- M7.1 构件、离线安装与客户端加载：[`evidence/v04/M7.1/README.md`](../../../evidence/v04/M7.1/README.md)
- 用户手册：[`../user/guide.md`](../user/guide.md)
