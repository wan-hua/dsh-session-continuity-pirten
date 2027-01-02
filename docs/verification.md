# 验证指南

所有命令都从仓库根目录运行。先按 [README](../README.md#开发与自测) 安装开发依赖，否则自测可能跳过原生配置校验。

## 离线自测

`npm run check` 检查语法，`npm test` 运行无需安装 DSH 的离线测试。单项可直接运行，例如：

```sh
node tests/selftest.mjs                # 基础行为与交接生命周期
node tests/checkpoint-selftest.mjs     # 达限识别、负例和未知工具结果
node tests/recovery-selftest.mjs       # 回执丢失、重载、跨跳证据回查
node tests/ten-hop-selftest.mjs        # 十跳约束替换、撤销与纠正
node tests/timeline-selftest.mjs       # 离线 Timeline
node tests/timing-selftest.mjs         # 首轮事件与耗时统计
node tests/subagent-history-selftest.mjs  # 历史隔离与卸载恢复
```

## 宿主测试

`DSH_INSTALL_DIR` 指向能解析 DSH 模块的安装目录。使用 Desktop 的 `app.asar` 时还需设置 `DSH_NODE_EXECUTABLE`，指向同一安装的桌面程序。以下是 Windows PowerShell 示例，请按实际路径替换：

```powershell
$desktop = 'D:\Programs\DeepSeek Harness'
$env:DSH_INSTALL_DIR = Join-Path $desktop 'resources\app.asar\dsh'
$env:DSH_NODE_EXECUTABLE = Join-Path $desktop 'DeepSeek Harness.exe'
npm run test:host
```

`npm run test:host` 运行 `tests/host/` 中四个脚本的默认场景（含会话填充的 native 和 PTC 模式），以及 `tests/timeline-selftest.mjs --host` 的原生 Timeline 测试。脚本会为 Desktop 子进程设置 `ELECTRON_RUN_AS_NODE=1`。单独运行宿主用例时，看到 `skipped` 表示未执行，不能算通过。

以下是额外场景，不属于默认组合：

```sh
node tests/host/gateway-host-selftest.mjs --ptc     # 模拟网关、PTC 参数拒绝及补步
node tests/host/handoff-tree-selftest.mjs --late-user  # 晚到输入保留在原会话
node tests/host/handoff-tree-selftest.mjs --reload     # 等待子代理时重载插件
node tests/host/handoff-tree-selftest.mjs --two-hops   # 同一子代理连续调用模型，不是两次交接
node tests/host/async-host-selftest.mjs --fork --reload
node tests/host/async-host-selftest.mjs --fresh-subagents  # fork 改走 spawn，不继承父历史
node tests/host/async-host-selftest.mjs --output-limit --fork --reload --team-race --late-user --multi-hop --retry
node tests/host/async-host-selftest.mjs --worker-handoff
```

异步组合用离线模型返回 `max-tokens` 触发第一跳，再手动交接至第三个会话，检查任务竞争、晚到输入、重试和跨跳回传。各选项也可单独运行。详见[异步交接说明](async-handoff.md)。

`--worker-handoff` 在缺少委派策略快照和恢复 API 的宿主上验证拒绝替换并保留原任务。以下成功替换场景**仅适用于提供这组 API 的宿主**，不适用于上游 DSH `0.4.1-alpha.2`：

```sh
node tests/host/async-host-selftest.mjs --worker-handoff-command        # 子代理执行 /handoff
node tests/host/async-host-selftest.mjs --worker-handoff-retry          # 替代启动失败后重试
node tests/host/async-host-selftest.mjs --worker-handoff-reload         # 重载恢复
node tests/host/async-host-selftest.mjs --worker-handoff-root-active    # 父会话等待替代代理登记
node tests/host/async-host-selftest.mjs --worker-handoff-late-reload    # 启动期间重载，保留排队消息
node tests/host/async-host-selftest.mjs --worker-handoff-parent-offline # 直属父代理离线时挂到树根
```

## 交接耗时

`timings` 在新建结果和文档末尾记录：`startedAt`、`queuedAt` 是毫秒时间戳，`documentMs` 为正文及打断复查写盘，`snapshotMs` 为子任务采集与打断复查（扣除写盘），`createMs` 为创建和必要的预设回退，`admissionMs` 为提交至回执。它们不等于新会话开始工作。

`scripts/handoff-timing.mjs` 导出 `analyzeHandoff({ ...timings, events, handoffPath, transcriptPath, firstActionId })`。使用经授权、脱敏且从 `turn/start` 到 `turn/end` 连续的目标首轮事件。保留 `seq/time/type`、出队结构、工具名称和路径参数、配对 ID 及结果状态；PTC 还要保留 `rootCallId` 和 `subCallId`。路径脱敏前后要能一致匹配。

- 端到端计时从 `triggeredAt` 开始。旧记录缺少该值时用 `startedAt`，不含子代理等待。分别统计子代理等待、快照至投递、队列认领、模型首答和首次工具成功。
- `firstActionId` 是人工核实的首项有效任务动作的事件序号。入队、确认接手和读取交接材料不算开工。省略时只统计已结束首轮的回查量，首项任务动作耗时保持未知。
- 恢复读取包括直接和嵌套的 `session_handoff_read`，以及针对交接文档和转录的 `read`、`grep`。并行区间取并集。`aggregateTimings(rows)` 分项返回 `n/p50/p95`，未知值不按 0 计。

## 验证边界

- 宿主测试使用隔离工作区、离线模型或模拟网关，验证交接控制流和持久化行为。重载插件不等于重启宿主。测试不能代替真实桌面上的面板显示、设置保存和会话跳转检查。
- 已有上游 DSH `0.4.1-alpha.2` 隔离验证覆盖顶层交接、后台回传、Timeline、会话填充、PTC 和缺少委派策略时的安全拒绝。插件 `0.13.0` 的历史隔离另经安装版离线宿主验证。版本变化见[发布记录](releases.md)。
- 离线验证不能确定真实网关的计数方式。实测需在已授权的隔离环境中固定路由与配置。使用已有耗尽标识与短输入、新标识与等价短输入或实际断点、新标识与合成长历史作对照。只记录脱敏的请求关联信息、标识是否改变、输入项数、本地轮和步、状态码与首个经核实的有效动作。区分上下文超限、单会话累计和账户范围限制，不记录凭据、完整请求头或真实任务内容。
