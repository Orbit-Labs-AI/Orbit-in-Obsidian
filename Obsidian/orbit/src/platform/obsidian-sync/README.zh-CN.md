# Obsidian Sync 适配器

[English](README.md) | 简体中文

`src/platform/obsidian-sync/` 是 Orbit 中唯一直接读取 Obsidian 内置 Sync 插件的模块。它同时运行于桌面端与手机端、不含任何 Node 导入、完全由事件驱动而不轮询（静默一小时零唤醒）、不移动或合并文件，也不会在未经用户明确操作的情况下修改任何 Obsidian Sync 设置。

## 各项返回值对用户的含义

### 同步状态（`state.phase`）

| 状态 | 对用户的含义 |
| --- | --- |
| `not-set-up` | Obsidian Sync 未启用或尚未连接远程库。若没有其他同步方式，Orbit 的数据只会留在这台设备上。 |
| `settled` | Obsidian Sync 报告 `synced`，首次下载已完成，且没有等待上传、下载或重试的文件。 |
| `working` | 首次下载仍在进行，或仍有文件等待上传、下载或重试（`state.waiting`）。 |
| `offline` | 当前设备离线。修改会安全保存在本机，联网后继续同步。 |
| `paused` | 本机上的 Obsidian Sync 已暂停（由用户手动暂停，或处于 Orbit 的崩溃安全暂缓期）。 |
| `stopped` | 适配器已停止监听（插件停用或关闭）。 |
| `failed` | Obsidian Sync 报告了错误或订阅已过期，修改可能尚未到达其他设备。 |

### 文件承载判断（`carries(path, bytes)`）

| 返回值 | 对用户的含义 |
| --- | --- |
| `yes: true` | 在当前设备的开关与套餐单文件大小上限下，Obsidian Sync 会同步该文件。 |
| `type-off` | 本机关闭了该文件类型的同步开关。未开启“同步所有其他文件类型”时，任何 `.json` 与 `.jsonl` Orbit 记录都不会传到其他设备；未开启“社区插件”时，插件文件不会同步。 |
| `too-large` | 文件超过套餐的单文件上限（Standard 为 5 MB，连接后以 `server.perFileMax` 为准）。Standard 套餐会静默跳过超大文件。 |
| `hidden` | 路径中含有以点开头的目录或文件（`.obsidian` 除外），或是 Obsidian Sync 永不同步的工作区布局文件（`workspace.json`、`workspace-mobile.json`）。 |
| `excluded` | 文件位于 Obsidian Sync 已排除的文件夹中。 |
| `name` | 路径为空、包含空字符或 `..`，或单段文件名超过 255 个字符。 |

### 送达证明（`arrived(piece)`）

| 返回值 | 含义 |
| --- | --- |
| `yes` | `serverFiles[path]` 记录了该未删除文件，且 SHA-256 哈希前缀与字节数完全一致。 |
| `not-yet` | Obsidian Sync 会同步此路径，但服务器列表尚未出现该精确哈希与大小。 |
| `never` | Obsidian Sync 未连接、不承载该文件，或当前版本的 Obsidian 缺少 `serverFiles`。收到 `never` 时 Orbit 绝不清理本地日志文件。 |

### 首次启动等待（`waitForFirstDownload`）

在新设备首次启动时，Orbit 通过 `status-change` 事件（零轮询）最多等待 60 秒，直至首次下载完成（`!initial && ready && newServerFiles.length === 0`）。若 Obsidian Sync 未设置、已暂停、离线或出错，会立即返回。若 60 秒后仍在下载，则返回 `reason: "timeout"`，避免调用方在未下完时新建第二份存储。

### 崩溃安全暂缓（`hold(why, signal)`）

在大规模复合变更前需要暂停 Obsidian Sync 时，Orbit 先将暂缓标记写入库外的设备本地存储，再调用 `setPause(true)`。暂缓会在 `signal` 取消时结束，最长不超过两分钟。若进程在暂缓期间崩溃，下次启动时 Orbit 会读取残留标记，并仅在确实由 Orbit 暂停的情况下恢复同步，绝不覆盖用户主动设置的暂停。

## 借用的 Obsidian 未公开内部成员

Obsidian 未向插件公开 Sync 接口。所有借用成员集中列于 `borrowed.ts`，仅在启动时检查一次，运行时若抛错会自动停用该项。缺少任意一项只会损失对应能力，绝不影响插件运行。测试 `test/platform/obsidian-sync/installed-app.test.ts` 会以只读方式逐项核对 `/Applications/Obsidian.app`（1.16.2）中的实际代码。

| 标识 | 路径 | 观察版本 | 验证程度 | 缺失时的降级表现 |
| --- | --- | --- | --- | --- |
| `syncPlugin` | `app.internalPlugins.plugins.sync.{enabled,instance}` | 1.16.2 | 已在无账号的真实 Obsidian 中运行 | 报告 `not-set-up`；`arrived` 返回 `never`。 |
| `syncVault` | `sync.instance.{initialized,vaultId,vaultName,deviceName,userId,getRemoteVaultId,getRemoteVaultName}` | 1.16.2 | 已在无账号的真实 Obsidian 中运行 | 报告 `not-set-up` 且 `vaultId: null`。 |
| `syncStatus` | `sync.instance.{getStatus,syncStatus,pause,syncing,error,ready,initial,version}` | 1.16.2 | 已在无账号的真实 Obsidian 中运行 | 依据其余信号推算连接状态；库版本号返回 `0`。 |
| `syncEvents` | `sync.instance.{on,offref}("status-change" \| "new-log")` | 1.16.2 | 已在无账号的真实 Obsidian 中运行 | 无事件推送，但主动调用 `inspect()` 仍可用。 |
| `syncFiles` | `sync.instance.{localFiles,serverFiles,newServerFiles,fileRetry,skippedFiles}` | 1.16.2 | 代码中已观察，无账号实例中存在空表 | `arrived` 返回 `never`；`pageVersion` 返回 `null`。 |
| `syncServer` | `sync.instance.server.{perFileMax,isConnected}` | 1.16.2 | 代码中已观察，待真实账号验证（无账号时为 `null`） | 回退为 Standard 套餐 5 MB（5,242,880 字节）上限。 |
| `syncFilter` | `sync.instance.filter.{allowTypes,allowSpecialFiles,ignoreFolders,allowSyncFile}` | 1.16.2 | 已在无账号的真实 Obsidian 中运行 | 非 Markdown 文件返回 `type-off` 并给出设置入口。 |
| `syncPause` | `sync.instance.{setPause,getPause}` | 1.16.2 | 代码中已观察，无账号实例中存在 | `hold()` 安全退化为空操作且不报错。 |
| `syncRequest` | `sync.instance.requestSync` | 1.16.2 | 代码中已观察，无账号实例中存在 | `nudge()` 安全退化为空操作且不报错。 |
| `syncTypeToggle` | `sync.instance.setSyncType` | 1.16.2 | 代码中已观察，无账号实例中存在 | 设置行改为显示“打开 Obsidian Sync 设置”而非一键开启。 |
| `syncConflictAction` | `sync.instance.conflictAction` | 1.16.2 | 已在无账号的真实 Obsidian 中运行 | `conflictMode()` 返回 `"unknown"`。 |
| `syncLog` | `sync.instance.syncLog` | 1.16.2 | 已在无账号的真实 Obsidian 中运行 | 冲突日志为空；无法从日志判断订阅过期。 |
| `syncHistory` | `sync.instance.{getHistory,getContentForVersion,restoreVersion}` | 1.16.2 | 代码中已观察，待真实账号验证 | `versions()` 与 `readVersion()` 返回 `reason: "unsupported"` 及双语说明。 |
| `syncUsernames` | `sync.instance.getUsernames` | 1.16.2 | 代码中已观察，待真实账号验证 | `usernames()` 返回 `null`。 |
| `syncOpenSettings` | `sync.instance.openSettings` / `app.setting.{open,openTabById}` | 1.16.2 | 已在无账号的真实 Obsidian 中运行 | 操作说明如何手动前往设置 → Sync。 |

## 拥有 Obsidian Sync 账号后的双设备验证清单

切勿打开、读取、写入或连接真实个人库或团队库。请使用两个隔离的 Obsidian 配置目录（设备 A 与设备 B），连接到专门新建的临时远程库并放入合成笔记，测试完成后删除临时远程库、本地库、配置目录及账号中的设备记录。

1. 首次连接与缺失开关提醒：将设备 A 连接到新的临时远程库，保持 Obsidian Sync 默认开关（“同步所有其他文件类型”处于关闭状态）。打开 Orbit 设置 → “同步与备份”，确认界面如实提醒 Orbit 记录尚未同步，并提供“开启“同步所有其他文件类型””按钮。
2. 用户明确确认后开启：在设备 A 上点击“开启“同步所有其他文件类型””。确认 Obsidian Sync 原生开关随之开启，Orbit 设置行无需重启即实时更新为“保持同步”，且 `carries("Orbit/log/dev/test.jsonl", 128)` 返回 `yes: true`。
3. 第二台设备首次下载：在设备 A 创建合成任务与评论，等待 `state.phase === "settled"`，确认对应 `.jsonl` 日志文件的 `arrived(piece) === "yes"`。连接设备 B（同样开启“同步所有其他文件类型”），确认 `waitForFirstDownload()` 等待至 `initial === false && ready === true` 并完整接收设备 A 的记录，不会创建第二份存储。
4. 单文件到达与改名：在设备 A 修改两篇笔记并重命名一篇笔记。确认设备 B 的 `CarrierPort.brought` 以 `whole: false` 报告到达文件，并将改名表现为旧路径 `gone: true` 与新路径新建两条记录。
5. 大小上限与排除文件夹：在 Standard 套餐下放入 6 MB 合成文件并排除 `Archive` 文件夹。确认 `carries()` 返回 `too-large` 与 `excluded`，与 Obsidian Sync 实际的 `skippedFiles` 及 `server.perFileMax` 一致。
6. 跨改名的版本历史：在设备 B 调用 `versions(renamedPath)`，确认其沿 `relatedpath` 追溯到改名前的历史版本，且 `readVersion(uid)` 返回的 UTF-8 文本一致。
7. 冲突处理模式与冲突副本：在设备 A 与 B 上将 Obsidian Sync 切换为生成冲突副本模式，两台设备离线修改同一篇笔记后再联网，确认 `conflictMode() === "conflict"` 且 `conflicts()` 同时识别 `merge` 日志与 `(Conflicted copy ...)` 文件路径。
8. 崩溃安全暂缓：在设备 A 调用 `hold("test", signal)`，确认本地暂缓标记在 `pause === true` 之前落盘；在暂缓期间强制结束 Obsidian 进程并重启，确认 Orbit 自动恢复同步并清除标记。随后由用户手动暂停同步并重启，确认 Orbit 保持暂停状态。
9. 静默一小时：两台设备保持连接并静默 60 分钟，确认 Orbit 的 Obsidian Sync 适配器触发的定时器与唤醒次数为零。
