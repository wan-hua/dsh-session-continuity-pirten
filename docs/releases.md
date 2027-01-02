# 发布记录

> 从 README 拆出的历史发布/索引/官方目录记录。

当前发布：`dsh-session-continuity-pirten@0.13.0`（2027-01-02 05:16 UTC）

## 0.13.0

- 新增「阻止子代理继承父会话历史」设置，默认关闭。开启后，继承型本地子代理请求改走 `spawn`，继承型外部 provider 在调用边界被拒绝；普通 Session fork 不在插件拦截范围内。
- 插件卸载后，即使其他插件保留了 `subagents.startActivation` 的旧引用，历史隔离策略也不再生效。若宿主不允许包装此方法，插件会记录警告。
- 自动交接现在能识别带 `GPT` 前缀的会话上限错误。无法确定模型时，在预留目标会话前停止交接；旧版宿主恢复交接时也会核对源会话与目标会话的工作区。
- 内容脱敏现在能识别工具参数和文本中以驼峰命名的凭据字段。

## 0.12.1（2027-01-02 01:59 UTC）

- 将 `engines.dsh` 扩展到上游 DSH `0.4.1-alpha.2`，并将 0.5.0 预发布版排除在兼容范围之外。
- 最新上游 Host 的顶层交接、后台回传、会话填充和 PTC 路径通过隔离离线集成测试。由于该 Host 没有委派策略快照与恢复 API，替换在途子代理仍会安全拒绝，原子代理保持运行。
- DSH `ctx.plugin()` 返回可等待的 Fiber。Host 自测改为先保存 Fiber 再等待，使重载测试能在最新版 DSH 中正确释放插件。

## 0.12.0

当前项目以 **DSH Session Continuity** 名称维护在 [wan-hua/dsh-session-continuity-pirten](https://github.com/wan-hua/dsh-session-continuity-pirten)，npm 包名和 DSH 插件 ID 均为 `dsh-session-continuity-pirten`。来源声明见[项目来源与沿革](project-origin.md)。

- 新 npm 包的版本 `0.12.0` 是本项目首次发布，包含更名后的 package name、DSH bundle name 与客户端 ID。旧 npm 包 `dsh-handoff-session` 的既有版本没有被更改。

- 新增服务端明确轮次耗尽的紧急接管。仅匹配可信的 400 / `INVALID_REQUEST` / `invalid_request_error` 与“达到 N turns、请新开会话”的窄错误消息，跳过旧会话重试和模型收尾。
- 新增可恢复断点、预分配目标 ID、稳定请求 ID、目标首轮启动确认和失败重查。新会话必须是无继承历史的普通会话，成功取得首个有效文本答复或工具结果后才允许归档旧会话。
- 新增按 `Session#seq` 限定范围的证据回查、未知工具副作用保护、子代理等待记录、插件重载恢复和模拟网关宿主自测。真实端点是否按会话 ID、步数或历史累计仍需在获授权环境验证。
- 本地轮数、步数、上下文与 Token 计数只作诊断。自动交接仅在单次输出达限截断，或服务端因轮次或上下文限制明确要求新开会话时触发。
- 「现在交接」直接执行 `/handoff`，可选模式和模型。移除面板提示词编辑器及模板设置，不再读取旧模板。手写命令仍可传入额外指令。
- 接续时保留原生 Timeline。自动达限默认等待原树结算；可选 `limitWorkerMode: background` 让新会话先接手，只读显示原会话的子代理及任务，收到后台结果后再尝试归档。修复异步工作区统计影响自动归档的问题。
- 「收尾时补齐步数」统一控制主会话和本地子代理，各自计步。修复补步后父会话收到空通知、空闲唤醒时新输入可能滞留的问题。
- 会话填充改为只读项目文档片段，无可读片段时提前停止。摘录会进入会话历史，可能随请求发送给模型。

`0.11.0` 本地版本：

- 新增可选的「会话填充」（默认关闭，目标 20 步，可设 1–100）。会话自然收尾且累计步数不足时，引导模型调用空操作工具补足步数。本地子代理可另行开启，独立计算自有步骤。每步都是真实请求，会增加等待时间、历史记录和模型用量。
- 新增「隐私保护 → 内容脱敏」（默认关闭）。仅在 pi-ai 发送消息文本前遮盖匹配的凭据和个人信息，不改本地历史、交接文件或请求认证头。
- 移除开发版的会话 ID 复用、上游 ID 改写和借用状态流。旧复用开关不会自动开启会话填充。
- 将自动交接改为单阈值门禁：轮数 30、步数 900、上下文占比 0.85、上下文 Token 160000。状态仅为 `normal` / `required`；达到任一启用阈值后最多请求一次收尾，必要时由 Host 兜底交接。运行中调用交接工具会立即返回 `pending`，旧 Agent `idle` 后才创建新会话并排队续接提示；失败时保持可恢复的 `required`，可用 `/handoff` 重试。成功后 Host park 旧会话，在 Host 正常运行时阻止其处理新工作；这是门禁，不是物理销毁，已启动的非协作副作用不可撤销。显式输入留在旧 Inbox，不自动转发到新会话，也不自动归档旧会话。`/handoff` 同样写入成功投影，并在开启 `autoOpenNewSession` 时自动切换到新会话。保留三项阈值开关及 `autoHandoff: false` 手动交接模式，移除 `concludeTurn`。

已发布：

- 最新：`dsh-handoff-session@0.10.1`（2026-12-21，补 #9：`autoHandoff: false` 可关闭自动交接，只保留 `/handoff` 与面板手动触发）
- `dsh-handoff-session@0.10.0`（2026-12-21，长会话健康交接：新增 `/handoff` 命令一键切换；token 自适应阈值，冷缓存降档；面板显示上下文用量环；「现在交接」切到新会话前可选或继承模型与模式；子智能体随任务迁移；交接转录可按需 grep；界面示意图与 `screenshots.json` 上架）。
- npm：`dsh-handoff-session@0.6.0`（2026-11-03 13:51）、`@0.6.1`（14:29，带 `repository` 字段，npm 页面上已关联 GitHub 仓库）、`@0.7.0`（2026-11-05 14:44，新增「会话交接」左侧 6px 压力状态点，颜色顺序绿→蓝→琥珀→红）、`@0.7.1`（2026-11-05，修掉 watch 档把 `--dsw-alias-brand-primary` 当蓝色用、结果渲染成近黑的问题，改用 `--dsw-static-blue-500`；文字颜色一律跟随等级色；描述文案补上「颜色随压力逐级变化」）、`@0.8.0`（2026-11-10，子智能体随交接迁移：快照、打断仍在运行的、未完成任务写进续接提示）和 `@0.9.0`（2026-11-12，「现在交接」的提示词可在面板里直接编辑，也可用 `handoffPrompt` 配置；删掉面板里的「为什么要交接」说明框）和 `@0.9.1`（2026-11-26，兼容性加固：声明 `engines.dsh`、可选服务缺失时逐项降级、只保留 tools/systemPrompt 为硬依赖；修掉 preset 在当前 profile 失效时「交接失败、开不了新会话」的问题，改为去掉 preset 重试一次）和 `@0.9.2`（2026-11-26，修掉会话跑在工作区子目录里时「文档写成功、新会话却挂不上工作区、看起来就是交接失败」的问题：新会话仍按原 `cwd` 创建，工作区挂载被拒只记一行说明，不再把整次交接判为失败）和 `@0.9.3`（2026-11-27，修掉客户端读取可选服务（`locale`/`uiWorkspace`/`sessions`）在 0.9.1 把 `inject` 收缩为 `['slots']` 后直接抛错、`apply` 在注册 `composer.dock` 槽之前就中断，导致输入框上方「会话交接」条整条不渲染的问题：可选服务统一经 `ctx.get`（`serviceOf`）解析）和 `@0.9.4`（2026-12-05，两处工作区定位修复：① 交接时按**最长前缀**挑工作区，父工作区不再遮蔽同名嵌套工作区（`F:\project` 与 `F:\project\notes` 同时注册时，过去一律命中父级、新会话被拒挂载并报 `its cwd resolves to`）；② 复用判断加**工作区成员校验**，只有「日志存在**且**某个工作区的 `sessionIds` 确实列出该会话」才算可复用，挂载被拒留下的孤儿会话不再被当成已完成交接（过去会一直 `status: "reused"` 指向一个侧边栏打不开的会话，只能靠 `forceNew` 绕过））和 `@0.9.5`（2026-12-15，适配 DSH 0.3.0-rc.2：投影注册改为 `await` 后通过返回的 handle 读取状态，不再调用已弃用的 registry 级 `stateOf(session, key)`；`sessionProjections` 改为硬依赖并等待注册完成；子智能体打断的 user 权限参数改为 `{ kind: 'user' }`；`engines.dsh` 改为 `^0.3.0-rc.2`，`engines.node` 对齐 DSH 的 `^24.22.3 || >=26.13.1`）和 `@0.9.6`（2026-12-15，恢复 DSH 0.2.x 兼容：`engines.dsh` 放宽为 `>=0.2.0-rc.2 <0.4.0-0`、`engines.node` 恢复为 `>=20`；投影状态优先通过 0.2.2+/0.3 的 await handle 读取，0.2.0/0.2.1 回退到 registry 级 `stateOf(session, key)`，并补充旧 API 自测）和 `@0.9.7`（2026-12-21，修掉交接后左侧会话标题总是显示「你正在接手一个已经交接的会话」：新建会话后显式继承旧标题并加「（续）」；旧标题缺失或本身是通用接手提示时改用交接目标/摘要/下一步提示生成标题；0.3 使用 `sessionController.rename`，0.2.x 回退到 `sessions.get` + `sessionTitle.rename`）和 `@0.9.8`（2026-12-21，交接标题带递增编号「（续 1）」「（续 2）」，通过 `sessionQuery.readTitleSnapshots` 扫描现有会话标题避免重名，旧编号会先规范化再递增）：`https://www.npmjs.com/package/dsh-handoff-session`，`npm i dsh-handoff-session` 与 `dsh plugin add dsh-handoff-session` 都验证可用。
- 自托管索引：**`https://raw.githubusercontent.com/BlueOcean3214/dsh-handoff-session/main/market/index.json`**（`Cache-Control: max-age=300`，内容就是仓库里的 `market/index.json`，`marketInstallTarget` = `dsh-handoff-session@0.9.8`）。
  - 也试过 `https://cdn.jsdelivr.net/npm/dsh-handoff-session/market/index.json`：能用，但 npm 包里的文件不可变，发版后 `publishTimestamp` 只能写预估值；而且 jsDelivr 对 `/npm/<pkg>/` 这种不固定版本的路径缓存 12 小时（回源节点之间还会不一致，`purge.jsdelivr.net` 也不保证立刻全清）。所以索引改由 Git 托管。
- 包名定为 `dsh-handoff-session`（`dsh-handoff` 已被 `zhijiangtang/dsh-handoff` 占用，而且对方也是会话交接类插件；`dsh-session-handoff`、`dsh-handoff-kit`、`dsh-continuity`、`dsh-session-continuity` 同样被占）。
- `package.json`：去掉 `private`，补 `license: MIT`、`keywords`、`publishConfig.access: public`；`cordis.patch.yml` 的 `insert.name` 与 `client.js` 的模块 `id` 已同步改名，`client-selftest.mjs` 里的断言也一起改了。
- 仓库素材：`LICENSE`（MIT）、`.gitignore`（挡住 `.dsh/` 里的对话记录）、`.gitattributes`（统一 LF）、`assets/icon-180.png`（180×180 市场卡片图标）。
- 公开仓库：**https://github.com/BlueOcean3214/dsh-handoff-session**（2026-11-03 14:20 建仓并推送 `main`，`dsh-plugin` topic 已加，`package.json` 的 `repository` / `homepage` / `bugs` 已指向它；`assets/icon-180.png` 经 raw.githubusercontent 验证返回 200 `image/png`；`v0.6.1` 标签已推）。
- 索引生成：`node market/regen-index.mjs`（读 `package.json` 的 name/version，标题描述沿用现有索引，默认调官方校验器；PowerShell 直接传中文参数会被 GBK 拆坏，所以走这个小脚本）。

仍缺：

- 官方目录 PR：**#11897 已于 2026-11-04 00:56（+08:00）合并**，条目 `data/plugins/BlueOcean3214__dsh-handoff-session.yml` 已进 `awesome-dsh-plugin`；官方「发现」页与 `dsh-market` 面板（`https://awesome-dsh-plugin.com/plugins.json`）都能搜到，详情页 `https://awesome-dsh-plugin.com/p/BlueOcean3214/dsh-handoff-session/`。后续改标题/分类直接给该 YAML 提小 PR 即可，不用重发 npm。
- `screenshots.json`：已在仓库根声明 `assets/screenshots/panel.png` 与 `assets/screenshots/subagents.png`，官方目录下次 nightly 构建自动收录。
- `engines`（0.9.6 至 0.10.1）：`engines.dsh` 为 `>=0.2.0-rc.2 <0.4.0-0`，`engines.node` 为 `>=20`。该阶段真机验证版本是 DSH 桌面版 `0.3.0-rc.2`，0.2.0/0.2.1 的同步投影 API 由 `selftest.mjs` 模拟覆盖。0.10.2 的本地兼容性验证见[验证记录](verification.md)。
- 交接时新会话的 preset：取 `agentPreset` 参数，没给就沿用旧会话的 preset。若该 preset 在当前 profile 已不存在（升级 DSH 或改过预设名），会**自动去掉 preset 重试一次**，用 profile 默认预设开新会话，并在返回消息里写明；这正是 0.9.0 及更早版本「交接失败、开不了新会话」的主因。

> 发布细节：`npm publish` 首次上传返回 `202` + “being processed”，registry 里先出现一个 `0.0.0-stage` 占位版本，这次约 1 分钟后 `dist-tags.latest` 才变成 `0.6.1`——这是 npm 的暂存机制，不是失败。账号开了 2FA 时用带 bypass-2FA 的 granular token 发布。从 0.9.0 那次起，用户要求把这颗 token 常驻在 `C:\Users\Santuo\.npmrc`（`//registry.npmjs.org/:_authToken=npm_…`），所以以后发版直接 `npm publish` 即可；注意旧 token 会静默变成 `401 Unauthorized`（响应体为空），先 `npm whoami` 确认再发。
>
> 注意：npm 包内那份 `market/index.json` 的 `publishTimestamp` 是发布前生成时估的（`1793687327`，差 66 秒），仓库里的那份才是 registry 的真实时间（`1793687393`）。索引现在从 Git 托管，所以以后不用再为此重发版本。
