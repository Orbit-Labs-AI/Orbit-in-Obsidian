# Orbit in Obsidian 隐私与数据说明

[English](privacy.md) | 简体中文

Orbit 把你的笔记保持为仓库里的普通 Markdown 文件，并默认关闭网络请求和外部进程（`host.offline-default`）。在你主动启用需要联网的功能（例如 AlphainO、链接卡片、Obsidian Sync、Git 同步或备份、GitHub）之前，不会有数据离开这台设备。默认社区构建不含任何使用数据代码；可选的 `--usage` 直发构建会先在首页说明可关闭开关（且目前尚未开放公共接收服务器）。

## 数据存放在哪里

| 数据 | 位置 | 是否随仓库同步 |
| --- | --- | --- |
| 笔记与附件 | 仓库里的普通 Markdown 和资源文件 | 仅在开启同步服务时同步 |
| 共享 Orbit 记录（任务、评论、决策、审阅、设置） | 仓库内的 `Orbit/log/`（`Orbit/README.md` 说明其用途） | 通过 Git（团队空间必选）同步，或在个人仓库开启“同步其他所有类型”（`Sync all other types`）的 Obsidian Sync 时同步 |
| 私密 Orbit 记录 | 仓库内的 `Orbit/private/log/`（分目录存放不等于加密） | 排除在团队 Git 同步之外；在个人仓库使用 Obsidian Sync 时会同步到你自己的其他设备 |
| 插件文件 | `<vault>/.obsidian/plugins/orbit/`（`main.js`、`manifest.json`、`styles.css`） | 仅在开启插件同步时同步 |
| 这台设备的本地状态（设备编号、同步选择、恢复记录） | Obsidian WebView 的 `localStorage` 与 `IndexedDB`（包括改写笔记前写入的 `private/pages-recovery/<id>.json`） | 否 |
| 模型 API 密钥 | Obsidian `secretStorage` / 操作系统钥匙串 | 否 |

删除测试仓库会一并删掉笔记和 `Orbit/` 记录；Obsidian 可能在这台设备上保留一小份该仓库的 WebView 本地数据。删除仓库前，请先移除已连接的模型账号，以便把密钥从钥匙串删掉。

## 使用数据

Orbit 将社区构建与可选的直发使用数据构建严格分开：

- 社区构建（`npm run build`，默认）：不含任何使用数据代码、设置项（`telemetry.send`、`telemetry.sent`）或上传地址。`Obsidian/orbit/scripts/distribution.ts` 会自动校验产物，一旦出现相关标记即失败。
- 直发使用数据构建（`--usage`）：包含按天汇总的发送模块（`Obsidian/orbit/src/modules/telemetry/`）。但接收程序（`Obsidian/orbit/server/telemetry/pulse.ts`）目前只监听 `127.0.0.1`，且尚未对外开放（截至 2026-12-29）。在接收服务器正式开放之前，不会发送任何使用数据。

### 使用数据包含哪些字段

在接收服务器开放且使用 `--usage` 构建时，每天发往 `/v1/days` 的汇总消息严格遵循 `Obsidian/orbit/src/shared/usage.ts`（格式 `v: 1`，最大 65,536 字节；未发出的汇总最多重试保留 14 天，服务端接收 15 天内的日期）：

| 字段 | 含义 |
| --- | --- |
| `id` | 每条消息新生成的 128 位随机编号，不用于跨天关联 |
| `day`、`version`、`app` | UTC 日期、Orbit 版本、Obsidian 主次版本（如 `1.16`） |
| `system`、`workspace`、`carrier` | 系统类别（`mac`、`windows`、`linux`、`ios`、`android`、`other`）、`solo` 或 `team`、同步方式（`none`、`git`、`obsidian-sync`） |
| `notes` | 仅笔记数量分档（下限 `0`、`100`、`1,000`、`10,000`、`100,000`） |
| `first` | 标记这台设备在当天、本周或本月是否为首次上报 |
| `uses` | 操作名称、发起方（`person`、`agent`、`itself`）、耗时分档（`<0.1s`、`<1s`、`<10s`、`>=10s`）、次数分档（`0`、`1`、`2`、`6`、`21`、`101`）、最多 4 个拒绝代码以及 `fresh` 标记 |
| `errors` | 所属模块或操作名（或 `orbit`）、错误类型（如 `TypeError`）、`main.js` 中最多 8 个行与列位置（`line:column`）、次数分档以及 `fresh` 标记 |

使用数据绝不包含笔记正文、标题、文件路径、提问内容、评论内容或 API 密钥。

### 如何查看或停用使用数据

在带有 `--usage` 的构建中，打开设置 → Orbit in Obsidian → 维护：

- 查看发送过的使用数据（`telemetry.sent`）：原文展示过去 30 天内已发出的每条消息、等待发送的消息以及今天的计数。
- 自动发送使用数据（`telemetry.send`）：关闭后立即停止发送，并清空尚未发出的队列。

## AlphainO 与模型服务商

AlphainO 按个人本地运行，只会使用你自己的 API 密钥向你连接的服务商发送请求（当前版本暂未开放订阅登录；后续通过 Pi Durable 及受支持的 Pi 登录集成支持多账号配置时，凭据同样严格保存在仓库之外）。密钥与登录凭据绝不进入仓库、提示词、日志或同步，已有私密对话、上下文和私密附件也绝不会追溯公开给团队。

| 服务商 | 接口域名 | 密钥保存位置 | 计费方 |
| --- | --- | --- | --- |
| Anthropic | `api.anthropic.com` | 系统钥匙串（`secretStorage`） | 你的 Anthropic API 账号 |
| OpenAI | `api.openai.com` | 系统钥匙串（`secretStorage`） | 你的 OpenAI API 账号 |
| Google | `generativelanguage.googleapis.com` | 系统钥匙串（`secretStorage`） | 你的 Google API 账号 |

同一仓库里的其他插件也能读取 Obsidian 钥匙串（`secretStorage`），因此 Orbit 不保证只有 Orbit 自己能读取已保存的密钥。

### 哪些数据会发往服务商

- 你的提问，以及 AlphainO 为回答而读到的笔记和图片。
- 只有你在告知弹窗（`model.disclosure`）中明确同意后才会发送；弹窗会写明服务商、域名、账号名称以及估算的 Token 价格。
- 对于 Google 密钥，弹窗会提示使用免费额度时 Google 可能用内容改进产品；Orbit 无法判断你的密钥属于免费还是付费档。
- 服务商、地址、密钥、模型、价格或告知文字发生变化时，需要重新同意。Agent 可以撤回许可，不能代替你重新授予。
- 每月费用限额（估算）：默认每台设备 20 美元（`model.month-limit`，范围 `0` 至 `10,000`，填 `0` 表示不限制）。Orbit 按公开价格估算，发出后停止的请求或缺少完整用量的回答会按最高估算计入，实际账单可能与估算不同；若 Orbit 不知道某模型的价格，该限额不会生效。
- 移除账号：打开设置 → Orbit in Obsidian → Agent 移除账号。Orbit 会立即从这台设备的钥匙串删除密钥；服务商侧的密钥仍有效，需在服务商后台手动吊销。

> 测试版提示（测试包 `b845c33c1`，版本见 `Obsidian/orbit/manifest.json`）：随包记录显示 AlphainO 尚未用真实服务商接口实测，请先用不重要的内容测试。

## 其他可选联网功能

- 公开网页链接卡片（`web` 服务）：只接受 443 端口的 HTTPS 请求，不附带调用方标头、Cookie 或登录凭据。读取上限为 HTML 头部 512 KiB、页面 2 MiB、图片 8 MiB；最多同时 6 个请求（每台主机 2 个），总时限 15 秒（连接 8 秒，最多 5 次跳转）。手机端每次读取都需要明确点按，并使用 Obsidian 的 `requestUrl`，无法核实 DNS 结果和自动跳转过程。
- Obsidian Sync（仅限个人仓库）：数据传输由 Obsidian 官方同步服务按你的账号直接处理。团队空间要求使用 Git，不使用 Obsidian Sync。
- Git 同步/备份与 GitHub（仅桌面端）：团队空间必选、个人仓库可选，未配置时不启用；手机和平板不支持运行 Git。

## 相关页面

- [安装 Orbit in Obsidian](install.zh-CN.md) — 断开账号与卸载步骤。
- [故障排查](troubleshooting.zh-CN.md) — AlphainO 同意、密钥和错误提示排查。
- [常见问题](faq.zh-CN.md) — 离线模式、版本合一与订阅登录说明。
