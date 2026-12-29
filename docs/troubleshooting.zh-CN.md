# 故障排查

[English](troubleshooting.md) | 简体中文

下面按你在界面中看到的现象组织，先给检查点再给处理方式。查找设置问题时，也可以在命令面板（macOS 按 <kbd>Cmd</kbd>+<kbd>P</kbd>，Windows 和 Linux 按 <kbd>Ctrl</kbd>+<kbd>P</kbd>）打开在设置中查找，用自己的话描述问题（`config.complaints`）。

## 第三方插件列表里找不到 Orbit in Obsidian

- 检查目录层级：确认 `<vault>/.obsidian/plugins/orbit/manifest.json` 直接位于 `orbit/` 下，没有多套一层 `orbit/orbit/`。
- 确认 `orbit` 文件夹中有 `main.js`、`manifest.json` 和 `styles.css`，并逐一核对文件的 SHA-256 校验值。请使用与下载包对应的校验值，详见[安装 Orbit in Obsidian](install.zh-CN.md#环境要求)。
- 显示隐藏目录：macOS 访达按 <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd>；Windows 文件资源管理器开启查看 → 显示 → 隐藏的项目；Linux 按 <kbd>Ctrl</kbd>+<kbd>H</kbd>。
- 重新加载列表：在设置 → 第三方插件点击已安装插件旁的环形箭头，并确认已退出受限模式。

## Orbit 保持停用或命令面板里没有命令

- 启用了旧版插件：只要 `.obsidian/community-plugins.json` 中仍启用着旧版插件（如 `orbit-board`、`orbit-sync` 或 `orbit-personal`），新版 `orbit` 会主动保持休眠，不启动视图、命令或写入器。详见[更新与迁移](update.zh-CN.md#从旧版多插件迁移)。
- Obsidian 版本过低：Orbit 需要 Obsidian `1.15.0` 或更新版本。

## 新建任务时弹出“是否复用之前的设备”

- 如果测试仓库是复制或移动过来的，Orbit 会先询问是否复用之前的设备（Use previous device），暂时挡住新建任务窗口。
- 在电脑测试仓库里按提示回答一次后即不再出现；在移动端测试时遇到该提示，请先停止并不要确认复用。

## 向 `@AlphainO` 提问失败或提示不够清楚

- 测试版有时无法准确说明服务商报错的原因。“可以稍后再问”可能表示余额不足；“Agent 无法继续工作”可能是密钥失效或模型不可用。
- 打开设置 → Orbit in Obsidian → Agent，点击再检查一次（“Check again”）。它可以区分断网、密钥失效和权限问题，但暂时看不出账户余额。
- 逐项确认以下四件事：已连接 API 密钥（不支持订阅账号登录）、已选择模型、已选择付费账号，并且已完成同意发送（“Agree to send”）授权。
- 检查每月费用限额（默认 `20` 美元）；预计会超出限额的请求会在发送前被拦截。

## 用 AlphainO 回答替换原文时提示先核对

- 如果原文在你提问之后发生过修改，Orbit 会拒绝静默覆盖。
- 点击核对后替换（“Compare and replace”），查看“将删去的文字”和“将写入的文字”，确认无误后再点替换现在的文字（“Replace current text”）。已经写入的回答可以撤销，不会删掉你的原问题。
- 当前测试版已验证在问题下方插入回答的操作，尚未验证原位替换。

## 导出 PDF 默认成“美国信纸”而不是 A4

- 系统语言为英文时，测试版默认使用美国信纸（US Letter）。导出前，请在弹窗中将纸张改为 A4。`next` 分支已修复这一问题。
- Windows 和 Linux 下导出 PDF、Word 的中文字体选择尚未完成核对。

## 笔记同步了，但任务或评论没有出现在另一台设备

- Obsidian Sync（仅限个人仓库）：在两台设备的设置 → 同步里都开启同步其他所有类型（Sync all other types），否则 `Orbit-Ob/` 内的记录不会同步。
- 文件过大：在设置 → Orbit in Obsidian → 同步里查看是否列出了超大或被阻塞的记录文件。
- 存在冲突：检查 Orbit 中的冲突卡片，以及图片、PDF 或白板文件旁边保留的冲突副本。
- Git 同步：团队空间要求在桌面端使用 Git，Git 备份也仅支持桌面端；手机和平板不支持 Git，个人仓库需依赖 Obsidian Sync。

## 右下角提示叠在一起挡住窗口标题

- 在测试版中，连续快速操作可能使右下角的提示叠在一起，挡住弹窗标题。请关闭提示或等待提示消失。`next` 分支已修复这一问题。

## 手机或平板上弹窗或按钮被遮挡

- 在 Android 模拟器上（真机尚未测试，Android 开发与测试当前暂缓），状态栏和 Obsidian 悬浮栏可能遮挡弹窗顶部或底部；从右侧边栏打开的任务弹窗可能落在边栏后面。
- 在手机上打开任务前先收起右侧边栏，并留意 iPhone 与 iPad 真机验证尚未完成。

## 评论发出后不能修改

- 测试版暂不支持修改已发出的评论。请删除原评论后重新发送。

## 请勿在测试版中批量整理笔记

- 批量整理笔记时，如果在写入过程中强行退出 Obsidian，可能会丢失笔记。请勿批量整理重要笔记。

## 维护页提示存储健康或容量警告

- 打开设置 → Orbit in Obsidian → 维护查看 `store.state` 诊断：暂时无法读取并单独保留的记录（`aside`）、等待补齐的缺失记录（`missing`）、被同步方式阻塞的文件（`held`）以及活跃日志占用。
- 活跃日志达到默认 5 MiB 限额的 75% 时会发出预警，期间仍可正常结束决策和处理讨论。
- 请不要手动编辑或删除 `Orbit-Ob/` 文件夹里的文件。

## 提交问题反馈

反馈时请说明操作系统、Obsidian 版本、Orbit 版本（见已安装插件目录下的 `manifest.json`）、测试压缩包文件名、复现步骤，以及使用的是个人仓库还是团队仓库。切勿附上 API 密钥、密码或私人笔记。详情见 [CONTRIBUTING.zh-CN.md](../CONTRIBUTING.zh-CN.md)。
