# DSH 群组插件

面向 DeepSeek Harness Desktop `0.4.0-rc.2` 的群组协作插件，版本 **v0.4.0**。仅验收 Desktop；Web 测试只用于回归。源码与验证证据位于 [github.com/caorenmei/dsh-session-chat](https://github.com/caorenmei/dsh-session-chat)，发布包与校验和见仓库 Releases。

仓库名为 `dsh-session-chat`。采用 MIT 许可证，Copyright (c) 2026 caorenmei。完整条款见随包提供的 `LICENSE`。

## 从源码构建

使用 Node.js ≥ 22.13 和 npm，在仓库根目录运行：

```sh
npm ci
npm run check
```

`npm run check` 会编译 TypeScript，校验契约声明和入口，运行离线回归，并验证压缩包的文件清单、哈希和解包加载。仅检查类型用 `npm run typecheck`；仅构建用 `npm run build`。构建后可运行 `node tools/release/pack.mjs` 生成本地包与校验和。当前分支的构建与历史 v0.4.0 发布资产不同。

Host、Web 和契约实现以 TypeScript 为源文件。编译出的 JavaScript 位于原有入口路径，不纳入 Git；请勿直接修改。仓库改名不改变插件 ID `@dsh-groups/plugin`、存储路径或数据格式。

## 使用前须知

- 仅支持全新安装和全新存储。首次运行前 `<profile>/groups-v04` 必须不存在，空目录也不行。不支持升级、回滚、迁移、复用开发版数据或恢复旧授权。
- 仅支持同一 Host/profile 内已注册的本地工作区，可跨工作区组群。不支持远端主机或远端文件系统。文件写入沿用目标会话现有的 DSH 沙箱与权限策略，只读会话不能写入，插件不另设文件权限。
- 群管理员会话只能由群组模式创建；管理员会话永久删除后，只要群身份文件仍有效，群保留为“待重绑管理员”，不自动提升同目录会话。
- 工作目录中的签名身份文件决定群的发现线索，具体会话必须经 Host 验证精确绑定后才点亮为成员；同目录存在文件不等于成员。
- 会话图标点亮表示已验证成员，未点亮表示只发现群文件；点击只切换查看并先确认，不改变成员关系。进入群组默认打开规范目录最新创建的有效普通成员会话，不含管理员。
- 成员只能通过只读工具 `group_self_check` 查询自己的群身份；授权、私信、领取、结果和派发由 Host 再验证。
- 部署需要 profile 内受管数据目录/密钥和 `groups-host.json` 预算策略；缺少策略或密钥配置时 fail-closed。拆解派发另需受信任 `groupPlanner` 服务，未配置时拒绝派发。

## 操作摘要

1. 打开一次 Desktop 初始化 profile，然后完全退出。用宿主 CLI 为该 profile 执行 `plugin --profile <Desktop 配置名> add <tgz 绝对路径> --offline --ignore-scripts`，使用已核对校验和的候选包。
2. 在 profile 写入 `groups-host.json` 后启动 Desktop。以下预算仅作配置示例，请按需调整。首次成功后将 `provision` 设为 `false`，重启会沿用原密钥和账本。

   ```json
   {
     "provision": true,
     "policy": {
       "hops": 6, "deliveries": 20, "rate": 30, "quota": 100,
       "windowDurationMs": 60000, "quotaUnit": "owner-unit",
       "costs": { "wake": 1, "claim": 2, "reply": 3, "retry": 2, "dispatch": 5 }
     }
   }
   ```

3. 在全局 Groups 入口新建群（只需选工作区），添加成员，使用公开/私信与 `@` 通信；成员通过显式回复工具回复。
4. 所有者可在界面查看任务进度/取消/确认重试、群/成员记忆与审计纠错；管理员维护群记忆，成员只维护自己的记忆。
5. 管理员会话永久删除后由所有者“恢复管理员”，在原目录用群组模式创建新管理员；“删除群组”是独立操作，默认不删除会话。

启动报 `unsupported_store` 时，已有目录未通过 `clean-install.json` 检查。不要手工补写标记。使用新 profile，或完全退出 Desktop 并确认可丢弃失败安装的数据后移除整个失败目录，再全新安装。请将 profile 放在工作区之外。
