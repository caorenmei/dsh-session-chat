# Gate 3 · M3 独立复核 R · 2026-12-31

**FAIL。M4.1 暂不启动，M4.2 仍依赖 M4.1。** 受审 HEAD 为 `1176e92fd21d55e82c3c97e962484699b81cacd4`。M3.1 注册表在声明的端口边界内通过。M3.2 有关闭后错误报告就绪的问题，M3.3 放行了被当前授权策略禁止的文件修改。按[执行计划 40–44、57–71、97–103](../../docs/v0.4/process/execution-plan.md)退回原实现者。现有单测 103/103，独立探针 6/9，三个失败对应以下两项。

## 阻断发现和复测

### G3-1 · 高 · M3.3 待重绑写入绕过 M2.4

[memory/index.js 87–96、128–140](../../src/host/memory/index.js) 对 pendingSelf 跳过写检查，在记录意图和提交时只取得读授权就调用 run。其间实际执行 writeAtomic。[access/index.js 35–38、122–126](../../src/host/access/index.js) 将 write_member_memory 限于 active。[lifecycle/index.js 239–244](../../src/host/lifecycle/index.js) 进入待重绑时清空 ownerPaused，故即使此前由所有者暂停，!row.ownerPaused 也不能保护这条路径。

**复现**　[R8 两个分支，探针 190–211](../../tests/review/G3-probes.mjs) 让已验证的普通成员写入 first，分别从 active 和所有者 paused 永久删除管理员，保留同一成员绑定和版本。暂停时写入被拒。待重绑后，同一身份、位置、目标和代际下 M2.4 返回 PENDING_REBIND，M3.3 接受修改，文件变为 second，审计同时出现 intent 和 committed。[输出 251–268、309–364](../../tests/review/G3-results.txt)。影响限于成员本人文件，未观察到跨成员或群记忆写入。现有测试 233 行的通过项明确期待这一例外。

**裁决**　当前必须拒绝。若要保留例外，须用户明确确认产品语义并先复核冻结契约差异。[规格 3、11、29–33、63、79–81](../../docs/v0.4/spec/v0.4-spec.md) 规定身份权限、保留群记忆和已领取结果例外。自身维护说明写入主体，未明确授权在待重绑时修改文件，也未逐字禁止这一细项。决定当前行为的是[冻结契约 33、42、58、100](../../packages/contracts/README.md)，第 100 行在讨论 paused 和 pending 后明确要求 “Defer memory mutations during suspension pending a product decision.” [G0 R6](G0-r6-review.md) 留待确认，[G2](G2-review.md) 验收 active 限制，[M3.2 接口说明 69](../../src/host/lifecycle/README.md) 同样要求非 active 延后。M3.3 README 所述请求和作者测试不足以变更基线。

**复测要求**　按现行基线应在文件修改和意图审计前拒绝两种来源的待重绑写入，字节、版本和审计均不变。保留授权读取、原授权交结果和重绑后正常写入。若获明确批准扩权，先统一契约、M2.4 写授权、M3.2 约束和测试，明确原 owner pause 的效果，再按新基线独立复测两种来源、撤销重入、越权和并发。禁止用读授权替代写裁决。

### G3-2 · 中 · M3.2 关闭后启动屏障仍返回成功

[lifecycle/index.js 73–84、445–456](../../src/host/lifecycle/index.js) 缓存首次 starting，close 清除 ready 并释放注册表，后续 start 直接返回旧成功承诺，绕开注册表对关闭状态的检查。[R5 143–151](../../tests/review/G3-probes.mjs) 启动、创建有效管理员、等待 close、再次等待同一实例 start。[输出 250、289–307](../../tests/review/G3-results.txt) 显示 resolved、live=0、snapshot=NOT_READY。调用方按 [README 7–18](../../src/host/lifecycle/README.md) 等待成功即可发布入口，此时得到错误的就绪信号。实际受保护操作仍拒绝，未证明越权或真实 HMR 故障。

**复测要求**　关闭中及关闭后旧实例不得报告新启动成功。验证重复启动共享有效屏障、启动与关闭交错、释放异常可重试、替换实例重新持柄后才能就绪。此项在模块 API 可直接复现，无需等 Desktop 验收。

## 规格映射与边界

| 范围 | 独立复核结论 |
| --- | --- |
| M3.1 · UC-02/12–14/16 | [runtime/index.js 63–160、189–277](../../src/host/runtime/index.js) 串行启动和删除、复核对象引用和 ID、只释放取得的能力。R1 在后一个恢复阻塞时替换前一个同 ID 对象，未就绪时拒删，最终启动失败，原能力各释放一次，外持存活。单测覆盖错误配对、消失、重复删、丢应答、释放失败和关闭重试。missing 仅是头部观察。冷重试依赖外层确认不可复用的会话代际。[dsh.js](../../src/host/runtime/dsh.js) 仅接标准 preset 和指定错误格式，无自动提升或控制器抢占。 |
| M3.2 · UC-02/07/12/13/15 | [生命周期 119–154、210–274、377–442](../../src/host/lifecycle/index.js) 对照独立永久缺席事实、头部缺失、无 live、有效规范签名。R2 同 ID 外持得到 HANDLE_BUSY，未调永久删除，随后显式删群也保留外持。R3 调用拒绝和返回正确 ID 但事实未知均保留 active，失柄拒绝工作，重启有独立缺席证明才 pending。归档与所有者暂停分开，成员失效限原绑定。重绑只接受所有者群模式、原位置及新 UUID，保留旧 ID。错误目录、并发竞争、逐文件失败与重开补偿见 R3–4 和单测。失败可能留下普通孤立会话，冲突意图阻止接受，禁止自动采纳。另见 G3-2。 |
| M3.2 · UC-09/10/13 | [work.js 5–55](../../src/host/lifecycle/work.js) 和单测输出 203–215 覆盖暂停和待重绑拒绝新发、回复、派发、唤醒、重试和首次领取，原绑定及授权可恢复和交结果，followOn 为 false。R4 两个同代删除只有一次运行时副作用，迟到事件忽略，成员和队列哨兵保留。实际消息历史、投递、预算和后续动作仍由 M4 验证。 |
| M3.2–3 · UC-14/15 | [publication.js 54–106](../../src/host/lifecycle/publication.js) 与生命周期 172–191、339–365 先签名，Host 终止与权限失效同事务可见，再释放与清理。旧文件、冲突、离线、迟到回调和重开不能复活。R2、R7 验证保留会话、清理失败保持 deleted、重开后拒读、重试只删群记忆并保留成员字节。 |
| M3.3 · UC-06/11–15 | [memory/index.js 55–149](../../src/host/memory/index.js)、[files.js 6–54](../../src/host/memory/files.js) 由可信调用者导出自身目标。active 下管理员维护规范群文件并享有自身成员权，普通成员只读群文件，各自不能访问他人成员文件，所有者显式纠错留痕。移除保留文件，重入旧文件需所有者纠错。暂停只读，待重绑见 G3-1。无私信扫描或正文自动入库。 |
| M3.3 · 文件与快照 | 位置和 profile 校验，ID 按 UTF-8 十六进制编码。R6 在成员目录放 Windows junction，读取、新建和纠错均拒绝，目标未改。防重定向由测试 FileScope 实施。R7 和单测区分缺失 null、空文件有版本、未知抛错，覆盖硬链接、越界大小、UTF-8、外部编辑、哈希 CAS、冻结读版本及丢失确认。审计意图与文件发布跨存储，未配对意图需核对。M4 仍须持久化每次尝试的实际读集并保持旧快照。 |

## 证据、范围与放行顺序

从仓库根执行 `node tests/review/G3-run.mjs`。[入口](../../tests/review/G3-run.mjs) 继承独立失败退出码 1。[完整记录](../../tests/review/G3-results.txt) 1–74 为范围和检查，76–156 为 store 13、identity 15、access/tools 17，158–247 为 runtime 17、lifecycle 30、memory 11，249–末尾为独立结果。Windows Node 25.9.0，SQLite 3.51.3。R1–5 使用自建端口，R2–5 接真实 SQLite 与临时签名密钥，R6–8 复用作者文件夹具并独立构造操作与断言。未安装、联网、使用真实凭据或当前 profile。仅使用测试临时目录，未写作者证据或执行 --write。

相对 708c497，35a6975、7f14c21、1176e92 分别新增 11、9、9 文件，限各自 Host、对应 tests/host 单测和任务证据。沿用 G2 对模块单测职责的解释。无根文件、旧探针、契约、前序模块或评审改动。六份清单逐份去重核查，HEAD blob 与 LF 归一化工作树 SHA-256 均匹配，连同清单覆盖全部 29 项。M2.2–2.4 分别 8、12、21 项。六个只读检查及契约生成检查均退出 0。摘要证明快照一致性，不能证明历史进程。

| 清单 | 条目 | SHA-256（HEAD） |
| --- | ---: | --- |
| M3.1 | 10 | `a8187a82d7c48e844a5555bf7dbd31c191effbf3bfc7e5767f3b74931e413152` |
| M3.2 | 20 | `7fc515a9e555dc188415d909cd0a3a4b4ab7752200aaca82f637e953094321ca` |
| M3.3 | 23 | `d0719310a3ea7a6b4b69a2230614aab17c4fc92644aa14ee426045c56722fc9b` |

探针 LF 摘要见输出 47。结果原文件 SHA-256 为 `589adf467cc54d9967acfde29f9b7652eb5db2e76de71a14d39b4cb74a58b187`。

[G1 复审](G1-rereview.md) 与[作者 M3.1 Web 日志](../../evidence/v04/M3.1/smoke.txt) 支持隔离 DSH 0.4.0-rc.2 上的有限操作，本轮未启动 DSH。真实永久缺席来源、跨服务 fence、远程原子 FileScope、系统级链接竞态、断电、bootstrap 装配与打包、Desktop/HMR 和浏览器均未验收。端口不能提供保证时应拒绝操作。

两项修复后由独立 R 重跑失败场景、相邻回归与新清单。G3 通过才启动 M4.1，落实 HostChain、全收件人鉴权、队列、唯一领取、原授权结果、读集、预算和幂等。M4.2 等待 M4.1，再验原子派发和执行重试。当前未放行任何 M4 实现。
