# 各平台支持情况

[English](platforms.md) | 简体中文 | [参考索引](README.zh-CN.md)

由 `src/modules/*/features.ts` 中的 `platforms` 字段与模块契约中的双语平台说明生成。未填写 `platforms` 的功能按未声明计数，不宣称其可用。

## 各模块平台覆盖概览

| 模块 | 功能总数 | 全平台 | 有差异 | 未声明 |
| --- | ---: | ---: | ---: | ---: |
| [`access`](access.zh-CN.md) | 32 | 0 | 0 | 32 |
| [`agent`](agent.zh-CN.md) | 17 | 15 | 2 | 0 |
| [`alphaino`](alphaino.zh-CN.md) | 14 | 12 | 2 | 0 |
| [`anchor`](anchor.zh-CN.md) | 12 | 11 | 1 | 0 |
| [`auth`](auth.zh-CN.md) | 4 | 4 | 0 | 0 |
| [`board`](board.zh-CN.md) | 41 | 0 | 0 | 41 |
| [`calendar`](calendar.zh-CN.md) | 13 | 11 | 2 | 0 |
| [`comment`](comment.zh-CN.md) | 26 | 24 | 2 | 0 |
| `component` | 10 | 0 | 0 | 10 |
| [`compose`](compose.zh-CN.md) | 13 | 10 | 3 | 0 |
| [`config`](config.zh-CN.md) | 16 | 0 | 0 | 16 |
| [`context`](context.zh-CN.md) | 4 | 0 | 0 | 4 |
| [`decision`](decision.zh-CN.md) | 37 | 0 | 0 | 37 |
| `delivery` | 7 | 0 | 0 | 7 |
| [`detail`](detail.zh-CN.md) | 13 | 0 | 0 | 13 |
| [`diagram`](diagram.zh-CN.md) | 19 | 15 | 4 | 0 |
| [`docmodel`](docmodel.zh-CN.md) | 13 | 13 | 0 | 0 |
| [`document`](document.zh-CN.md) | 10 | 0 | 0 | 10 |
| [`editor`](editor.zh-CN.md) | 10 | 8 | 2 | 0 |
| [`embed`](embed.zh-CN.md) | 11 | 9 | 2 | 0 |
| `events` | 2 | 2 | 0 | 0 |
| [`export`](export.zh-CN.md) | 20 | 7 | 13 | 0 |
| `genui` | 9 | 0 | 0 | 9 |
| [`git`](git.zh-CN.md) | 27 | 0 | 27 | 0 |
| [`graph`](graph.zh-CN.md) | 15 | 13 | 2 | 0 |
| [`guard`](guard.zh-CN.md) | 17 | 0 | 0 | 17 |
| [`history`](history.zh-CN.md) | 7 | 0 | 0 | 7 |
| `host` | 7 | 4 | 3 | 0 |
| [`identity`](identity.zh-CN.md) | 20 | 0 | 0 | 20 |
| [`inbox`](inbox.zh-CN.md) | 33 | 0 | 0 | 33 |
| `jobs` | 4 | 3 | 1 | 0 |
| [`layout`](layout.zh-CN.md) | 8 | 0 | 0 | 8 |
| [`lifecycle`](lifecycle.zh-CN.md) | 11 | 10 | 1 | 0 |
| [`logs`](logs.zh-CN.md) | 6 | 0 | 0 | 6 |
| [`mention`](mention.zh-CN.md) | 17 | 16 | 1 | 0 |
| [`message`](message.zh-CN.md) | 20 | 0 | 0 | 20 |
| [`metrics`](metrics.zh-CN.md) | 40 | 37 | 3 | 0 |
| [`model`](model.zh-CN.md) | 10 | 8 | 2 | 0 |
| [`obsidian-sync`](obsidian-sync.zh-CN.md) | 4 | 0 | 0 | 4 |
| [`ops`](ops.zh-CN.md) | 9 | 9 | 0 | 0 |
| [`project`](project.zh-CN.md) | 12 | 11 | 1 | 0 |
| [`property`](property.zh-CN.md) | 12 | 0 | 0 | 12 |
| [`review`](review.zh-CN.md) | 28 | 26 | 2 | 0 |
| [`runtime`](runtime.zh-CN.md) | 9 | 9 | 0 | 0 |
| [`split`](split.zh-CN.md) | 26 | 0 | 0 | 26 |
| [`store`](store.zh-CN.md) | 30 | 30 | 0 | 0 |
| [`sync`](sync.zh-CN.md) | 32 | 0 | 0 | 32 |
| [`system`](system.zh-CN.md) | 29 | 0 | 0 | 29 |
| [`task`](task.zh-CN.md) | 52 | 0 | 0 | 52 |
| [`telemetry`](telemetry.zh-CN.md) | 3 | 0 | 0 | 3 |
| [`transfer`](transfer.zh-CN.md) | 13 | 4 | 9 | 0 |
| [`ui`](ui.zh-CN.md) | 17 | 16 | 1 | 0 |
| 合计 | 871 | 337 | 86 | 448 |

## 各模块平台差异

### Agent (`agent`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `agent.programs` | 让其他 Agent 程序在 Orbit 里工作 | 平板、手机 | 换一种方式 | — |
| `agent.swarm` | 让几个 Agent 分头做 | 平板、手机 | 换一种方式 | — |

### AlphainO (`alphaino`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `alphaino.attach` | 把文件、图片或段落交给对话 | 手机 | 换一种方式 | — |
| `alphaino.kept-passage` | 所问的原文保持标记 | 手机 | 换一种方式 | — |

### 锚点 (`anchor`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `anchor.follow-versions` | 沿修改记录找到原文 | 平板、手机 | 换一种方式 | — |

### 日历与提醒 (`calendar`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `calendar.dialog` | 我的提醒：状态栏数量和弹窗 | 平板、手机 | 换一种方式 | — |
| `calendar.file` | 把日程存为 .ics 文件 | 平板、手机 | 换一种方式 | — |

### 评论 (`comment`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `comment.margin` | 在页边显示评论 | 手机 | 换一种方式 | — |
| `comment.write` | 对原文、笔记或条目写评论 | 平板、手机 | 换一种方式 | — |

### 块复用 (`compose`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `compose.choose` | 选择去处 | 平板、手机 | 换一种方式 | — |
| `compose.drag` | 在两栏之间拖动块 | 手机 | 换一种方式 | — |
| `compose.drag` | 在两栏之间拖动块 | 平板 | 换一种方式 | — |
| `compose.move` | 把块移到另一篇笔记 | 平板、手机 | 换一种方式 | — |

### 示意图 (`diagram`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `diagram.buttons` | 示意图悬停按钮、重绘命令与图片复制菜单 | 平板、手机 | 换一种方式 | — |
| `diagram.copy-any-image` | 将其他格式图片转为 PNG 后复制 | 平板、手机 | 换一种方式 | — |
| `diagram.copy-image` | 一键复制示意图为 PNG 图片 | 平板、手机 | 换一种方式 | — |
| `diagram.full-view` | 全尺寸缩放查看示意图 | 平板、手机 | 换一种方式 | — |

### 编辑器 (`editor`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `editor.paste-in-field` | 在输入框中粘贴图片与网页 | 平板、手机 | 换一种方式 | — |
| `editor.submit-keys` | 发送与离开的按键 | 平板、手机 | 换一种方式 | — |

### 嵌入条目 (`embed`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `embed.act` | 在正文里处理条目 | 平板、手机 | 换一种方式 | — |
| `embed.form` | 改变条目的显示 | 平板、手机 | 换一种方式 | — |

### 导出 (`export`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `export.pdf-batch` | 批量导出多篇笔记为 PDF | 平板、手机 | 不可用 | — |
| `export.pdf-css` | 导出文件的附加 CSS 样式 | 平板、手机 | 不可用 | — |
| `export.pdf-dialog` | 带实时预览的 PDF 导出弹窗 | 平板、手机 | 不可用 | — |
| `export.pdf-engine` | 按屏幕样式打印 PDF | 平板、手机 | 不可用 | — |
| `export.pdf-fonts` | 保留中日韩可选中文字与字体 | 平板、手机 | 不可用 | — |
| `export.pdf-header` | PDF 页眉与页脚 | 平板、手机 | 不可用 | — |
| `export.pdf-links` | PDF 书签与内部链接 | 平板、手机 | 不可用 | — |
| `export.pdf-paper` | PDF 纸张、版式与分页 | 平板、手机 | 不可用 | — |
| `export.pdf-properties` | 在 PDF 中输出笔记属性 | 平板、手机 | 不可用 | — |
| `export.pdf-quick` | 沿用上次选项快速导出与脚本调用 | 平板、手机 | 不可用 | — |
| `export.pdf-replace` | 替换自带 PDF 导出并记住上次选项 | 平板、手机 | 不可用 | — |
| `export.pdf-standalone` | 其他模块都关闭时仍可导出 | 平板、手机 | 换一种方式 | — |
| `export.word` | 导出为 Word 文档 | 平板、手机 | 换一种方式 | — |

### Git (`git`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `git.ask-github` | 检查前先询问 GitHub 远端提示 | 平板、手机 | 不可用 | — |
| `git.auto-cycle` | Git 自动提交、拉取与推送 | 平板、手机 | 换一种方式 | — |
| `git.busy-files` | 被占用的拉取文件稍后写入 | 平板、手机 | 不可用 | — |
| `git.check-interval` | 动态调整与自定义 Git 检查间隔 | 平板、手机 | 不可用 | — |
| `git.commit-message` | 生成易读的 Git 提交标题 | 平板、手机 | 换一种方式 | — |
| `git.fast-records` | 协作记录秒级优先推送 | 平板、手机 | 不可用 | — |
| `git.first-push` | 安全初始化新 Git 仓库首次推送 | 平板、手机 | 不可用 | — |
| `git.fixed-branch` | 锁定同步分支与上游 | 平板、手机 | 不可用 | — |
| `git.gitignore-block` | 维护受管 .gitignore 块 | 平板、手机 | 不可用 | — |
| `git.half-moves` | 新名称不可同步时保留旧路径 | 平板、手机 | 不可用 | — |
| `git.idle-cost` | 空闲检查避免额外启动 Git 扫描 | 平板、手机 | 不可用 | — |
| `git.interrupted-pull` | 补完因中断停下的 Git 拉取 | 平板、手机 | 不可用 | — |
| `git.letter-case-rename` | 跨平台传播仅改大小写的重命名 | 平板、手机 | 不可用 | — |
| `git.linked-folder` | 保持符号链接文件夹原样 | 平板、手机 | 不可用 | — |
| `git.live-backup` | Git 实时备份 | 平板、手机 | 换一种方式 | — |
| `git.name-clash` | 拦截大小写冲突的同名文件 | 平板、手机 | 不可用 | — |
| `git.obsidian-git-handover` | 接管与恢复 Obsidian Git 自动定时器 | 平板、手机 | 不可用 | — |
| `git.own-repository` | 隔离终端环境变量并清理 Git 进程 | 平板、手机 | 不可用 | — |
| `git.program` | 定位本机 Git 程序路径 | 平板、手机 | 不可用 | — |
| `git.quiet-state` | 低优先级内部文件攒批提交 | 平板、手机 | 不可用 | — |
| `git.renames-known` | 先单独提交已知重命名再提交编辑 | 平板、手机 | 不可用 | — |
| `git.repository-forms` | 支持工作树、reftable 与空 Git 仓库 | 平板、手机 | 不可用 | — |
| `git.safe-stops` | Git 仓库处于异常时安全停机提示 | 平板、手机 | 不可用 | — |
| `git.saved-states` | 查看 Git 备份版本 | 平板、手机 | 换一种方式 | — |
| `git.set-aside-copies` | 拉取遇阻时为本机未跟踪文件保存保护副本 | 平板、手机 | 不可用 | — |
| `git.stale-lock` | 清理残留的 Git 锁文件 | 平板、手机 | 不可用 | — |
| `git.worktrees` | 查看 Git 工作树 | 平板、手机 | 不可用 | — |

### 关联 (`graph`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `graph.connect-by-line` | 拖线建立关联 | 手机 | 换一种方式 | — |
| `graph.map` | 依赖图 | 手机 | 换一种方式 | — |

### 宿主适配 (`host`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `host.atomic-write` | 串行且原子替换文件 | 平板、手机 | 换一种方式 | — |
| `host.atomic-write` | 串行且原子替换文件 | Windows | 换一种方式 | — |
| `host.cli-request` | 命令行发起操作请求 | 平板、手机 | 不可用 | — |
| `host.safe-fetch` | 检查公开网页的访问地址 | 平板、手机 | 换一种方式 | — |

### 调度 (`jobs`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `jobs.git-budget` | 限制 Git 并发额度 | 平板、手机 | 不可用 | — |

### 归档与删除 (`lifecycle`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `lifecycle.restore` | 恢复笔记及关联内容 | 平板、手机 | 换一种方式 | — |

### 提及 (`mention`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `mention.ask-here` | 在笔记里提问 | 平板、手机 | 换一种方式 | — |

### 统计 (`metrics`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `metrics.commits` | 统计笔记提交次数与活跃天数 | 平板、手机 | 换一种方式 | — |
| `metrics.git-word-delta` | 从 Git 历史统计可见正文修改字数 | 平板、手机 | 换一种方式 | — |
| `metrics.incremental` | 统计缓存增量重算与口径失效检查 | 平板、手机 | 换一种方式 | — |

### 模型 (`model`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `model.own-server` | 使用自己的模型服务 | 平板、手机 | 不可用 | — |
| `model.search-models` | 选择搜索用的模型 | 平板、手机 | 不可用 | — |

### 项目 (`project`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `project.legacy-records` | 接管旧项目和任务中的项目名称 | 平板、手机 | 换一种方式 | — |

### 审阅 (`review`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `review.explorer-list` | 在分栏视图切换待核对笔记列表 | 手机 | 换一种方式 | — |
| `review.trajectory` | 在统一时间线查看修改、评论与结论 | 平板、手机 | 换一种方式 | — |

### 迁移 (`transfer`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `transfer.handoff-journal` | 切换时保留原插件列表 | 平板、手机 | 换一种方式 | — |
| `transfer.import-records` | 接管旧版记录并核对数量 | 平板、手机 | 换一种方式 | — |
| `transfer.import-task-list` | 导入旧版任务清单 | 平板、手机 | 换一种方式 | — |
| `transfer.keep-both-tasks` | 旧版重复转换冲突时保留两个任务 | 平板、手机 | 换一种方式 | — |
| `transfer.legacy-personal-preflight` | 遇到不支持的 0.0.1 仓库时，在修改前停止升级 | 平板、手机 | 换一种方式 | — |
| `transfer.legacy-task-fields` | 读取旧任务笔记的作者与权限字段 | 平板、手机 | 换一种方式 | — |
| `transfer.plugin-takeover` | 在重启时切换 Orbit 插件 | 平板、手机 | 换一种方式 | — |
| `transfer.quarantine-unreadable-note` | 隔离损坏的旧任务笔记并指出位置 | 平板、手机 | 换一种方式 | — |
| `transfer.quarterly-task-archive` | 读取按季度归档的旧已完成任务笔记 | 平板、手机 | 换一种方式 | — |

### 界面基础 (`ui`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `ui.move-window` | 跨窗口移动标签页或切换语言时保留现场 | 平板、手机 | 不可用 | — |
