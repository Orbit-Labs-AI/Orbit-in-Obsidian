# Orbit Sync

[English](README.md) | 简体中文 · [功能全景手册](../../docs/human/zh-CN/orbit-collab/features.md) · [身份与同步指南](../../docs/human/zh-CN/orbit-collab/identity-and-sync.md) · [协议规范（英文）](../orbit-collab-core/CONTRACT.md) · [更新日志](CHANGELOG.zh-CN.md)

**Orbit in Obsidian 团队协作版**（`0.1.0-dev.20`）的本地优先 Git 自动同步引擎，提供三路词级与结构化合并、不破坏撤销栈的编辑器热更新、团队配置下发与安全护栏。可在任意 Git 知识库独立运行，配合 Orbit Identity 时自动启用团队保护机制。

Orbit Sync 使用当前库的 Git 仓库，支持 reftable 格式，也能向空仓库推送第一次提交。如果在库中另行克隆了一个仓库，其文件夹会列在**未同步的文件**中，需要单独同步。

## 核心能力

- **静默自动同步循环**：接管后台 Git 提交、拉取、合并与推送，状态栏芯片实时展示健康度并弹出操作浮层（**立即同步**、**暂停/恢复同步**与近期同步活动）。
- **按格式精准三路合并**：先对齐 Markdown 正文中的行，再在同一行内按词合并。分不清哪行对应哪行时，保留你的文字，并用冲突卡片显示对方的版本。成员任务页按任务、按字段合并，规范 YAML 属性与 JSON/JSONL 记录按结构合并，绝不在笔记正文留下裸 `<<<<<<<` 冲突标记。Git 改动文件时与 Obsidian 自己的写入排队进行，拉取时正好在改的内容不会把旧正文写回去。
- **可视化冲突卡片与保撤销热更新**：文本与二进制冲突均提供清晰对比卡片（保留我的 / 采用对方 / 保留双方）；远端更新通过非历史 CodeMirror 6 事务补丁入已打开编辑器，保留 `Cmd/Ctrl+Z` 撤销历史并保护 Windows CRLF/BOM。相邻两段都有冲突时，可以按任意顺序处理。如果选择已保存但卡片没能关闭，再选一次即可，不会重复插入段落。
- **页面权限**：开启强制编辑规则后，Orbit Sync 会核对已提交的页面及其共享记录。页面可能受限又读不出属性时，你的改动会留在本机。
- **共享记录保护**：即使有人把协作库拖到了别的文件夹，同步也会拦下可疑的批量删除。团队设置和存储布局标记即使只少一个也会受到保护。一次处理多张冲突卡片或恢复多条讨论与投票，无需确认批量删除。
- **团队配置与维护者受控路径**：自动分发维护者管理的插件设置（`Tools/obsidian/sync.json`）、侧栏默认布局（`layout.json`）、受保护路径（`protection.json`）、目录权限（`access.json`）及仓库 `.gitattributes`（`OC-34 B` 维护者专属，成员本机改动安全备份至 `.git/orbit-sync/kept/`）。
- **多重安全防线**：自动隔离 `私有/` 与插件运行缓存不进 Git，拦截超阈值批量误删，遇大小写或 Unicode 路径冲突立即暂停拉取待维护者处理（`OC-33 A`），并在启用强制权限时本机暂留越权改动不丢心血。即使未设置 `*.tmp` 忽略规则，Orbit Sync 也不会提交协作数据目录里的临时文件。

Orbit Projects 可以查询本机指定的 Git 程序。入门指南可以查询是否有插件更新在等待加载。

启动时如果读不到 `device.json`，同步会保持关闭。请检查这个文件后再重新加载 Orbit Sync。修改最初被暂存的时间在重启后仍保留；放弃修改时若有新保存，操作会停止。**申请编辑**失败时会提示原因。可选的 Git 提交钩子同时保护文件夹本名和其中的文件，并指出无法可靠比较的路径。

## 构建与安装

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-sync/install.sh "/path/to/your vault"
```

**应用更新**：团队设置不会覆盖本机专用的设置，即使你刚刚保存了更改。所有窗口都停下输入、没有未保存的草稿后，插件才会重载。点**立即应用团队设置**可以重新尝试开启插件。未通过审核的新插件文件保留在插件目录外的 `.git/orbit-sync/kept/`。

完整说明见 [身份归属与自动同步指南](../../docs/human/zh-CN/orbit-collab/identity-and-sync.md) 与 [CONTRACT.md](../orbit-collab-core/CONTRACT.md)。
