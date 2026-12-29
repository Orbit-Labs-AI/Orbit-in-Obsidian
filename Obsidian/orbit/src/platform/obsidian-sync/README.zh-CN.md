# Obsidian Sync 在本机报告的状态

[English](README.md) | 简体中文

> [!CAUTION]
> 本开发指南由智能体编写，尚待人工审核。

在**同步与备份**中，“已连接，当前没有同步任务”表示本机报告连接正常、首次下载已完成、接收队列为空，且没有待处理的任务或错误。这不能说明另一台设备已经收到记录。当 Sync 报告暂停、出错、排除 `Orbit/log` 中的文件夹、记录过大或未开启某类文件的同步时，Orbit 会说明原因。无法核实时也会明确告知。

**打开 Obsidian Sync 设置**会打开原生设置页。**开启“同步所有其他文件类型”**需要本人点击，Orbit 会核实开关是否已开启。Orbit 从不更改暂停开关。内部接口缺失或变更时，相应的按钮可能无法使用。

## 首次下载和记录核验

如果本机还没有保存设备身份，[启动流程](../host/start.ts)会先等待，再打开记录库。只有 Sync 明确关闭、尚未配置，或本机确认已完成下载且没有待处理的任务，才会继续。一分钟后可以选择**重新检查**，原生设置可用时还能选择**打开 Obsidian Sync 设置**。超时不会创建记录库。

[宿主](../host/records.ts)为记录路径加上 `Orbit/` 前缀。只有原生筛选器和当前文件大小上限都允许，记录才符合同步条件。符合条件不代表已送达。`arrived` 的返回值如下：

- `yes`：同一远程仓库的当前记录是未删除的文件，版本有效，路径和字节数相符，完整 SHA-256 摘要与记录库提供的前 20 位十六进制字符或所请求的完整摘要一致。只要还有排队的变更（包括删除），就不能确认。
- `never`：当前设置明确排除了该路径、未开启该文件类型的同步，或文件超过大小限制。
- `not-yet`：其他情况，包括证据不足。只有 `yes` 才能允许移除原始记录。

## 内部接口的使用范围

[读取器](borrowed.ts)在使用时检查下列 Obsidian 1.16.2 内部成员。[已安装应用测试](../../../test/platform/obsidian-sync/installed-app.test.ts)记录了在该版本中观察到的全部 15 组成员，其中 6 组 Orbit 已不再调用。

| 来源 | Orbit 读取或调用的成员 |
| --- | --- |
| 插件和仓库 | `internalPlugins.plugins.sync.{enabled,instance}`、`initialized`、`vaultId`、`getRemoteVaultId` |
| 状态和事件 | `getStatus`、`syncStatus`、`pause`、`error`、`syncing`、`ready`、`initial`、`version`，以及监听和取消监听 `status-change` 和 `new-log` 的 `on`、`offref` |
| 文件和连接 | `localFiles`、`serverFiles`、`newServerFiles`、`skippedFiles`、`fileRetry`、`server.{isConnected,perFileMax}` |
| 筛选器和操作 | `filter.{allowTypes,ignoreFolders,allowSyncFile}`、`setSyncType`、`openSettings` |

## 使用账号验证

隔离的桌面端和手机模拟检查均未使用账号。连接后的行为依据已安装应用的代码和测试替身推断。获得许可后，可以这样验证：

1. 用两个隔离的配置文件连接一个临时远程仓库，只使用虚构笔记。
2. 在第一台设备开启其他文件类型的同步，然后排除 `Orbit/log`。每次修改后检查提示。取消排除，再试一条超出大小限制的记录。
3. 写入一条小记录。核实送达后，让替换或删除操作进入队列，确认旧的送达证明随即失效。
4. 在第二台设备首次下载期间启动 Orbit。断网一分钟，确认没有创建记录库。重新联网后选择**重新检查**，确认第一条记录只出现一次。
5. 删除临时远程仓库、设备注册信息、配置文件和本地仓库。
