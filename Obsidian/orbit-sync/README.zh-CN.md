# Orbit 同步

[English](README.md) | 简体中文

面向共享 Orbit 库的 Git 同步。Orbit 同步在一个安全的周期里提交你的修改、拉取并推送，合并成员同时进行的编辑，并让团队的 Obsidian 设置在每台设备上保持一致。在电脑上，它接管 Obsidian Git 的自动同步。**0.0.1，未发布。** 规则见 [CONTRACT.md](../orbit-collab-core/CONTRACT.md)。

## 行为与要求

- **Obsidian 电脑版 1.5.0+**，macOS 或 Windows；库是 Git 仓库的根目录，当前分支有上游分支（TeamHub 中为 `collab` → `origin/collab`）。移动设备继续使用 Obsidian Git。
- **Git** 依次取自设置项 **Git 程序**、系统路径中的 `git`、常见安装位置（Windows 上的 `C:\Program Files\Git\cmd\git.exe`；macOS 上的 Homebrew 和 `/usr/bin`）。登录使用你现有的凭据助手。Orbit 同步从不弹出登录提示；GitHub 拒绝凭据时，状态显示 **请重新登录 GitHub**。
- **一次只运行一个周期。** 停止编辑 3 秒后开始（持续编辑时最多 15 秒），每 10 秒检查一次远程更新，窗口获得焦点、启动时以及 **立即同步** 时也会开始。周期会保存打开的编辑器，把所有修改提交为 `docs(sync): YYYY-MM-DD HH:mm:ss Z · n files`（沿用 Obsidian Git 的标题），然后拉取、合并、推送。如果其他成员先推送了（“rejected”“fetch first”“cannot lock ref”），它稍等片刻后重新拉取、合并、推送，最多 6 次。它从不强制推送、重置或变基共享历史。离线时依次在 10 秒、30 秒、1 分钟后重试，之后每 5 分钟一次。
- **合并不留冲突标记。** 历史分叉时在 Git 对象库中合并（`git merge-tree`，Git 2.38+），只有完成的合并提交通过快进到达你的文件，所以笔记中永远不会出现冲突标记。较旧的 Git 在工作区合并，并在提交前处理完每个文件。双方改了同一处时保留你的内容：
  - Markdown 和文本：先按行合并，重叠的行再按词合并（每个汉字算一个词），所以同一段落中不同词语的修改都会保留。双方在同一位置新增的行都保留，你的在前。
  - 文档属性按键合并：`updated` 一类的日期取较晚的值；`tags`、`aliases`、`cssclasses`、`orbit_reviewers`、`orbit_assignees` 按列表合并（双方新增都保留，删除也生效）。
  - JSON 和 Canvas：按键合并，节点和连线按 `id` 合并，保持文件原有的排版。
  - 一方删除、另一方修改：保留修改后的文件。图片、其他二进制文件和 Excalidraw 绘图双方都改了：保留你的，对方的另存为 `<名称> (conflict <login> <YYYY-MM-DD HHmm>).<扩展名>`。
  - 代码文件：按行合并；重叠的修改保留你的。
- **冲突记录。** 双方改了同样的词或值时，笔记保留你的内容，`Agent/collaboration/conflicts/<id>.json` 中的记录保存另一个版本。记录随合并同步给双方。Orbit 通知把它们作为待办显示给双方；状态栏显示数量。处理窗口并排渲染两个版本并标出不同的词，提供 **保留当前内容**、**使用 <名字> 的版本**、**两者都保留**（对方的版本作为单独段落放在你的下面）和 **打开笔记**。处理后记录被删除，这个删除像普通修改一样同步。如果笔记之后又有修改，会按内容重新找到这段文字。
- **同步时继续输入。** Obsidian 1.14 会把磁盘上变化的文件合并进有未保存内容的编辑器，并重新载入没有未保存内容的编辑器（已在隔离环境中验证），所以周期进行中输入的内容不会丢失，下一个周期会提交它们。
- **不同步的文件。** Windows 无法创建的文件名（`<>:"\|?*`、控制字符、以句点或空格结尾、`CON`、`PRN`、`AUX`、`NUL`、`COM1`–`COM9`、`LPT1`–`LPT9`）、与已有文件只有大小写不同的新文件名，以及超过 50 MB 的文件不会提交，并在状态面板中按名称列出。
- **遇到问题就停下，不去猜。** 正在进行的 rebase、cherry-pick、revert、bisect 或他人发起的合并、分离的 HEAD、没有上游的分支都会让周期停下，并在状态中用一行说明。Orbit 同步发起、但被关闭 Obsidian 打断的合并会在下次启动时完成。遇到另一个 Git 进程（`index.lock`）时会等待。
- **接管 Obsidian Git（仅这台设备）。** 第一次同步成功后，Orbit 同步把 Obsidian Git 的 `autoSaveInterval`、`autoPullInterval`、`autoPushInterval` 设为 0，`autoPullOnBoot`、`autoBackupAfterFileChange` 设为 false，并即时重启它的定时器；Obsidian Git 保持启用，以便使用它的视图。原来的值保存在 `device.json` 中。**让 Obsidian Git 同步这台设备** 会恢复这些值并停止 Orbit 同步。
- **暂停。** **暂停同步**（直到恢复）、**恢复同步**、状态面板中的 **暂停 1 小时**，或者文件 `.git/orbit-sync.pause`（存在即暂停；JSON `{ "until": <毫秒> }` 在该时间结束暂停；空文件则一直暂停到被删除）。Agent 和手动 Git 操作可以使用这个文件或下面的 Agent 请求。
- **状态栏。** 一个安静的条目：上次同步的时间、正在同步、离线及待推送的提交数、已暂停、保留的冲突、未同步的文件，或停下的原因。点击查看详情：最近的错误（可选中复制）、未同步的文件、团队设置、未处理的冲突、**立即同步** 和 **暂停 1 小时** / **恢复**。不会弹出错误窗口。
- **团队设置。** 设置同步（主题、CSS 片段、启用的插件、插件构建和插件设置中共享的部分）在设置页的单独部分和 [CONTRACT.md](../orbit-collab-core/CONTRACT.md) 中说明。

仅在本设备保存：`device.json`（本设置页的设置和保存的 Obsidian Git 原值）以及设置同步在插件文件夹中的文件。本设备的数据都不会被提交。

## API 与 Agent 请求

`app.plugins.plugins["orbit-sync"].api`，版本 1：`status()`、`syncNow()`、`pause(ms)`（0 表示直到恢复）、`resume()`、`conflicts()` → `[{ id, path, line, from, to, quote, logins, at, kind, copyPath }]`、`openConflict(id)`、`resolveConflict(id, "keep" | "theirs" | "both")`、`request(input)`。状态或冲突变化时，在 `app.workspace` 上触发 `orbit-sync:changed`。

通过 `node orbit-collab-core/agent.mjs` 发送的 Agent 请求（`sync.*` 交给 Orbit 同步）：`sync.status`、`sync.pause` `{ "minutes": 60 }`（0 表示直到恢复）、`sync.resume`、`sync.now`。

## 构建与安装

在 `Obsidian/` 中：`node orbit-collab-core/build.mjs` 构建所有插件；`bash orbit-sync/install.sh /库的/绝对路径` 复制 `main.js`、`manifest.json` 和 `styles.css`。先启用 Orbit Identity，再启用 Orbit 同步。
