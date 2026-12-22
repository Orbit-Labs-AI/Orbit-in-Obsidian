# Orbit Notify

[English](README.md) | 简体中文 · [功能全景手册](../../docs/human/zh-CN/orbit-collab/features.md) · [协作工作流指南](../../docs/human/zh-CN/orbit-collab/collaboration-workflows.md) · [协议规范（英文）](../orbit-collab-core/CONTRACT.md) · [更新日志](CHANGELOG.zh-CN.md)

**Orbit in Obsidian 团队协作版**（`0.1.0-dev.20`）的右侧通知收件箱、系统原生横幅、全屏团队动态面板与六维十二组件团队活跃度统计仪表盘。

## 核心能力

- **与看板 1:1 对齐的分区收件箱（`OC-37 B`、`OC-38 B`）**：**任务**、**决策**、**审阅**、**提及**、**讨论** 与 **通知** 六大核心分区与 Orbit Board 严格对齐，同时保留置顶的 **冲突与升级** 与独立的 **修改** 分区（点击直达 **ChangesView**）。
- **重新发送本页提及**：有权限的成员可以用一条页面评论再次提醒正文里提到的人，不改动笔记或属性。
- **直达详情路由与跨设备状态（`OC-39`）**：点击任务或决策直接定位至 Orbit Board 内嵌详情面板；已读水位、推迟、归档与动态浏览进度经 `AccountState` 无冲突跨设备同步；已读标记保留 30 天，更早的条目一律算作已读，读过的动态不会再作为新动态出现。启动时若文件被占用，Notify 会等到读出原有记录，不会把收件箱当成第一次使用。无论哪台设备的文件暂时读不到，收件箱都会保留已显示的列表，稍后自动重试。退出 Obsidian 时也会保存刚改过的标记。
- **可控系统横幅与团队公告**：支持带正文隐私开关的桌面端原生横幅、多发送者与 Agent 定向寻址通知，以及维护者发布的版本升级提示。
- **团队动态与六维统计仪表盘**：智能去重本地 Git 活动生成全屏团队动态时间线，并基于受 `.gitignore` 保护的本机增量缓存（`stats-cache/days-v1.json`）绘制六维活跃度十二类纯 SVG 统计组件。
- **本机文件被占用**：如果本机的收件箱或读取进度文件重试后仍被占用，Notify 会暂停投递，保留原有记录。请在文件解除占用后重启 Obsidian。
- **完整的页面审阅标题**：审阅列表完整显示笔记标题，并随侧栏宽度自动换行。
- **在收件箱里回复**：草稿按讨论串暂存在内存中。按 **Esc** 收起草稿，点**取消**才会丢弃。点**发送**后如果失败，草稿还在，焦点仍在按钮上。
- **复制讨论通知**：在讨论通知上点「复制评论」，可复制整条评论的 Markdown，包括预览未显示的文字。
- **与 Orbit 看板共用一个标签页**：团队动态和 Orbit 看板共用一个标签页，工具栏最左侧的两个图标用于切换；打开其中任何一个都会复用这个标签页。把**团队动态**标签页拖到另一个窗口，或重新加载 Orbit Notify，都不会把动态标为已看。

入门导览会指向功能区的铃铛。如果还不能关闭任务通知，可以在**设置**里查看哪些成员尚需更新。

## 构建与安装

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-notify/install.sh "/path/to/your vault"
```

完整说明见 [任务看板、页边批注、决策与通知](../../docs/human/zh-CN/orbit-collab/collaboration-workflows.md) 与 [CONTRACT.md](../orbit-collab-core/CONTRACT.md)。
