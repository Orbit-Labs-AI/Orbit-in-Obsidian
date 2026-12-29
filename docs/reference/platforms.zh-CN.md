# 各平台支持情况

[English](platforms.md) | 简体中文 | [参考索引](README.zh-CN.md)

由 `src/modules/*/features.ts` 中的 `platforms` 字段与模块契约中的双语平台说明生成。未填写 `platforms` 的功能按未声明计数，不宣称其可用。

## 各模块平台覆盖概览

| 模块 | 功能总数 | 全平台 | 有差异 | 未声明 |
| --- | ---: | ---: | ---: | ---: |
| [`access`](access.zh-CN.md) | 34 | 28 | 6 | 0 |
| [`activity`](activity.zh-CN.md) | 12 | 11 | 1 | 0 |
| [`agent`](agent.zh-CN.md) | 17 | 15 | 2 | 0 |
| [`alphaino`](alphaino.zh-CN.md) | 14 | 12 | 2 | 0 |
| [`anchor`](anchor.zh-CN.md) | 12 | 11 | 1 | 0 |
| [`auth`](auth.zh-CN.md) | 13 | 11 | 2 | 0 |
| [`board`](board.zh-CN.md) | 41 | 37 | 4 | 0 |
| [`calendar`](calendar.zh-CN.md) | 13 | 11 | 2 | 0 |
| [`card`](card.zh-CN.md) | 24 | 12 | 12 | 0 |
| [`cite`](cite.zh-CN.md) | 17 | 16 | 1 | 0 |
| [`comment`](comment.zh-CN.md) | 26 | 23 | 3 | 0 |
| [`component`](component.zh-CN.md) | 10 | 10 | 0 | 0 |
| [`compose`](compose.zh-CN.md) | 13 | 10 | 3 | 0 |
| [`config`](config.zh-CN.md) | 16 | 14 | 2 | 0 |
| [`context`](context.zh-CN.md) | 4 | 4 | 0 | 0 |
| [`decision`](decision.zh-CN.md) | 37 | 37 | 0 | 0 |
| [`delivery`](delivery.zh-CN.md) | 7 | 7 | 0 | 0 |
| [`detail`](detail.zh-CN.md) | 13 | 11 | 2 | 0 |
| [`diagram`](diagram.zh-CN.md) | 17 | 13 | 4 | 0 |
| [`docmodel`](docmodel.zh-CN.md) | 13 | 13 | 0 | 0 |
| [`document`](document.zh-CN.md) | 10 | 9 | 1 | 0 |
| [`editor`](editor.zh-CN.md) | 10 | 8 | 2 | 0 |
| [`embed`](embed.zh-CN.md) | 11 | 9 | 2 | 0 |
| `events` | 2 | 2 | 0 | 0 |
| [`export`](export.zh-CN.md) | 17 | 7 | 10 | 0 |
| [`flow`](flow.zh-CN.md) | 2 | 2 | 0 | 0 |
| [`forge`](forge.zh-CN.md) | 38 | 34 | 4 | 0 |
| [`genui`](genui.zh-CN.md) | 9 | 9 | 0 | 0 |
| [`git`](git.zh-CN.md) | 27 | 0 | 27 | 0 |
| [`graph`](graph.zh-CN.md) | 15 | 13 | 2 | 0 |
| [`guard`](guard.zh-CN.md) | 17 | 9 | 8 | 0 |
| [`history`](history.zh-CN.md) | 8 | 7 | 1 | 0 |
| `host` | 7 | 3 | 4 | 0 |
| [`identity`](identity.zh-CN.md) | 20 | 19 | 1 | 0 |
| [`inbox`](inbox.zh-CN.md) | 33 | 33 | 0 | 0 |
| `jobs` | 4 | 3 | 1 | 0 |
| [`layout`](layout.zh-CN.md) | 8 | 4 | 4 | 0 |
| [`lifecycle`](lifecycle.zh-CN.md) | 11 | 10 | 1 | 0 |
| [`lint`](lint.zh-CN.md) | 10 | 10 | 0 | 0 |
| [`logs`](logs.zh-CN.md) | 6 | 5 | 1 | 0 |
| [`memory`](memory.zh-CN.md) | 15 | 15 | 0 | 0 |
| [`mention`](mention.zh-CN.md) | 17 | 16 | 1 | 0 |
| [`message`](message.zh-CN.md) | 21 | 21 | 0 | 0 |
| [`metrics`](metrics.zh-CN.md) | 40 | 37 | 3 | 0 |
| [`model`](model.zh-CN.md) | 10 | 8 | 2 | 0 |
| [`notify`](notify.zh-CN.md) | 20 | 14 | 6 | 0 |
| [`obsidian-sync`](obsidian-sync.zh-CN.md) | 4 | 4 | 0 | 0 |
| [`ops`](ops.zh-CN.md) | 9 | 9 | 0 | 0 |
| [`project`](project.zh-CN.md) | 12 | 11 | 1 | 0 |
| [`property`](property.zh-CN.md) | 12 | 11 | 1 | 0 |
| [`review`](review.zh-CN.md) | 28 | 26 | 2 | 0 |
| [`runtime`](runtime.zh-CN.md) | 9 | 9 | 0 | 0 |
| [`search`](search.zh-CN.md) | 21 | 15 | 6 | 0 |
| [`split`](split.zh-CN.md) | 26 | 22 | 4 | 0 |
| [`store`](store.zh-CN.md) | 35 | 35 | 0 | 0 |
| [`sync`](sync.zh-CN.md) | 32 | 21 | 11 | 0 |
| [`system`](system.zh-CN.md) | 30 | 11 | 19 | 0 |
| [`task`](task.zh-CN.md) | 52 | 51 | 1 | 0 |
| [`telemetry`](telemetry.zh-CN.md) | 3 | 2 | 1 | 0 |
| [`template`](template.zh-CN.md) | 13 | 13 | 0 | 0 |
| [`tool`](tool.zh-CN.md) | 6 | 5 | 1 | 0 |
| [`transfer`](transfer.zh-CN.md) | 13 | 4 | 9 | 0 |
| [`ui`](ui.zh-CN.md) | 17 | 16 | 1 | 0 |
| 合计 | 1063 | 878 | 185 | 0 |

## 各模块平台差异

### 权限 (`access`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `access.commit-exceptions` | 允许受限笔记上符合条件的局部写入 | 平板、手机 | 不可用 | — |
| `access.commit-hold` | 同步时暂留无权修改并在获权后自动发送 | 平板、手机 | 不可用 | — |
| `access.crossings` | 向维护者列出越过编辑规则的历史提交 | 平板、手机 | 不可用 | — |
| `access.explorer-hints` | 在文件列表悬停显示文件夹所有者并检查规则 | 平板、手机 | 换一种方式 | — |
| `access.history` | 按编辑批次分页查看笔记与文件夹记录 | 平板、手机 | 换一种方式 | — |
| `access.wait-together` | 将改名与互换路径的受限修改捆绑等待 | 平板、手机 | 不可用 | — |

### 动态 (`activity`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `activity.history-catchup` | 从 Git 只读恢复近期动态并在新设备静默追平 | 平板、手机 | 换一种方式 | — |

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

### 账号 (`auth`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `auth.github-auto` | 打开 GitHub 视图时自动尝试连接 | 平板、手机 | 换一种方式 | — |
| `auth.github-connect` | 选择方式连接 GitHub 账号 | 平板、手机 | 换一种方式 | — |

### 看板 (`board`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `board.belongs` | 按项目和笔记找 | 平板、手机 | 换一种方式 | — |
| `board.keyboard` | 键盘和读屏软件 | 平板、手机 | 换一种方式 | — |
| `board.layout-table` | 表格 | 手机 | 换一种方式 | — |
| `board.swimlanes` | 泳道 | 手机 | 换一种方式 | — |

### 日历与提醒 (`calendar`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `calendar.dialog` | 我的提醒：状态栏数量和命令 | 平板、手机 | 换一种方式 | — |
| `calendar.file` | 把日程存为 .ics 文件 | 平板、手机 | 换一种方式 | — |

### 链接卡片 (`card`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `card.agent` | 允许 Agent 切换、调宽与刷新链接卡片 | 平板、手机 | 换一种方式 | — |
| `card.github` | GitHub 条目、Git 仓库与提交链接卡片 | 平板、手机 | 换一种方式 | — |
| `card.github-private` | 经 GitHub 连接显示私有 Git 仓库链接卡片 | 平板、手机 | 不可用 | — |
| `card.load-policy` | 按需请求、并发限制与超时重试 | 平板、手机 | 换一种方式 | — |
| `card.menu` | 链接卡片菜单与卡片/链接切换命令 | 平板、手机 | 换一种方式 | — |
| `card.refresh` | 重新加载当前笔记的链接卡片 | 平板、手机 | 换一种方式 | — |
| `card.safe-fetch` | 限制链接卡片仅抓取公开 HTTPS 地址 | 平板、手机 | 换一种方式 | — |
| `card.web` | 通用网页链接卡片 | 平板、手机 | 换一种方式 | — |
| `card.width` | 拖拽调整链接卡片宽度并跨设备同步 | 手机 | 换一种方式 | — |
| `card.x-article` | X 长文、社区注释与无裁切媒体排版 | 平板、手机 | 换一种方式 | — |
| `card.x-fetch` | 无需账号获取 X 帖子内容 | 平板、手机 | 换一种方式 | — |
| `card.x-post` | X 帖子链接卡片 | 平板、手机 | 换一种方式 | — |

### 文献引用 (`cite`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `cite.zotero` | 查找这台电脑上的 Zotero | 平板、手机 | 换一种方式 | — |

### 评论 (`comment`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `comment.exact-selection` | 准确选中原文 | 平板、手机 | 换一种方式 | — |
| `comment.margin` | 在页边显示评论 | 手机 | 换一种方式 | — |
| `comment.write` | 对原文、笔记或条目写评论 | 平板、手机 | 换一种方式 | — |

### 块复用 (`compose`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `compose.choose` | 选择去处 | 平板、手机 | 换一种方式 | — |
| `compose.drag` | 在两栏之间拖动块 | 手机 | 换一种方式 | — |
| `compose.drag` | 在两栏之间拖动块 | 平板 | 换一种方式 | — |
| `compose.move` | 把块移到另一篇笔记 | 平板、手机 | 换一种方式 | — |

### 设置 (`config`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `config.device-sync-choice` | 本机同步选择持久化 | 平板、手机 | 换一种方式 | — |
| `config.obsidian-shared` | 团队共享 Obsidian 应用设置与主题 | 平板、手机 | 换一种方式 | — |

### 详情 (`detail`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `detail.beside` | 并排打开两条 | 手机 | 换一种方式 | — |
| `detail.beside` | 并排打开两条 | 平板 | 换一种方式 | — |
| `detail.side` | 把详情固定在侧边 | 手机 | 换一种方式 | — |

### 示意图 (`diagram`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `diagram.buttons` | 按一下放大示意图，悬停时可复制 | 平板、手机 | 换一种方式 | — |
| `diagram.copy-any-image` | 将其他格式图片转为 PNG 后复制 | 平板、手机 | 换一种方式 | — |
| `diagram.copy-image` | 一键复制示意图为 PNG 图片 | 平板、手机 | 换一种方式 | — |
| `diagram.full-view` | 全尺寸缩放查看示意图 | 平板、手机 | 换一种方式 | — |

### 笔记与文件 (`document`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `document.pulled-renames` | 识别同步拉取带来的重命名 | 平板、手机 | 不可用 | — |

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
| `export.markdown` | 导出为 Markdown | 平板、手机 | 换一种方式 | — |
| `export.pdf-batch` | 批量导出多篇笔记为 PDF | 平板、手机 | 不可用 | — |
| `export.pdf-dialog` | 带实时预览的 PDF 导出弹窗 | 平板、手机 | 换一种方式 | — |
| `export.pdf-engine` | 按屏幕样式打印 PDF | 平板、手机 | 换一种方式 | — |
| `export.pdf-header` | PDF 页眉与页脚 | 平板、手机 | 不可用 | — |
| `export.pdf-links` | PDF 书签与内部链接 | 平板、手机 | 换一种方式 | — |
| `export.pdf-paper` | PDF 纸张、版式与分页 | 平板、手机 | 换一种方式 | — |
| `export.pdf-quick` | 沿用上次选项快速导出与脚本调用 | 平板、手机 | 换一种方式 | — |
| `export.pdf-replace` | 替换自带 PDF 导出并记住上次选项 | 平板、手机 | 换一种方式 | — |
| `export.word` | 导出为 Word 文档 | 平板、手机 | 换一种方式 | — |

### GitHub (`forge`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `forge.keyboard` | GitHub 视图键盘快捷键导航 | 平板、手机 | 换一种方式 | — |
| `forge.publish-pr` | 将笔记发布为 GitHub 拉取请求 | 平板、手机 | 换一种方式 | — |
| `forge.remote-head` | 为同步模块提供远端分支头探测提示 | 平板、手机 | 不可用 | — |
| `forge.settings` | GitHub 连接、自托管地址与文件夹绑定设置 | 平板、手机 | 换一种方式 | — |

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

### 保护 (`guard`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `guard.git-attributes` | 保护 Git 属性文件与二进制文件 | 平板、手机 | 不可用 | — |
| `guard.git-hook` | 受保护路径的 Git 提交前钩子 | 平板、手机 | 不可用 | — |
| `guard.hold-unverified-config` | 暂不采用未经核实的设置与构建 | 平板、手机 | 换一种方式 | — |
| `guard.install-personal-preflight` | 安装前校验已有个人仓库结构 | 平板、手机 | 不可用 | — |
| `guard.install-team-vault` | 防止安装程序误改受管团队仓库 | 平板、手机 | 不可用 | — |
| `guard.maintainer-signatures` | 校验维护者签名与固定密钥指纹 | 平板、手机 | 不可用 | — |
| `guard.private-sort` | 自动将忽略文件移入私有文件夹 | 平板、手机 | 不可用 | — |
| `guard.unapproved-plugins` | 阻止未经维护者同意的插件运行 | 平板、手机 | 不可用 | — |

### 历史 (`history`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `history.git-source` | 读取 Git 历史来源 | 平板、手机 | 不可用 | — |

### 宿主适配 (`host`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `host.atomic-write` | 串行且原子替换文件 | 平板、手机 | 换一种方式 | — |
| `host.atomic-write` | 串行且原子替换文件 | Windows | 换一种方式 | — |
| `host.cli-request` | 命令行发起操作请求 | 平板、手机 | 不可用 | — |
| `host.safe-fetch` | 检查公开网页的访问地址 | 平板、手机 | 换一种方式 | — |
| `host.unknown-outcome` | 写入结果未知时阻止盲目重试 | 平板、手机 | 不可用 | — |

### 身份 (`identity`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `identity.status` | 状态栏里的身份 | 平板、手机 | 换一种方式 | — |

### 调度 (`jobs`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `jobs.git-budget` | 限制 Git 并发额度 | 平板、手机 | 不可用 | — |

### 窗口布局 (`layout`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `layout.sidebar-defaults` | 右侧边栏默认标签页与去重 | 平板、手机 | 换一种方式 | — |
| `layout.status-bar` | 状态栏条目与排序 | 平板、手机 | 不可用 | — |
| `layout.team-sidebars` | 团队推荐侧边栏布局 | 平板、手机 | 不可用 | — |
| `layout.text-width` | 正文宽度调节滑块与命令 | 平板、手机 | 换一种方式 | — |

### 归档与删除 (`lifecycle`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `lifecycle.restore` | 恢复笔记及关联内容 | 平板、手机 | 换一种方式 | — |

### 日志与状态 (`logs`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `logs.report` | 复制问题报告 | 平板、手机 | 换一种方式 | — |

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

### 通知 (`notify`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `notify.banner-preview` | 默认隐藏系统提示条正文预览以保护隐私 | 平板、手机 | 换一种方式 | — |
| `notify.banner-test` | 发送测试系统通知并确认可见性与系统设置 | Linux | 换一种方式 | — |
| `notify.banner-test` | 发送测试系统通知并确认可见性与系统设置 | 平板、手机 | 不可用 | — |
| `notify.enable-native` | 在收件箱与设置中请求系统通知权限 | 平板、手机 | 不可用 | — |
| `notify.native-open-focus` | 点击系统通知后聚焦窗口并核验当前身份再跳转 | 平板、手机 | 换一种方式 | — |
| `notify.retry-native` | 解释系统通知失败原因并支持权限恢复后重试 | 平板、手机 | 不可用 | — |
| `notify.system-banners` | 将待处理更新合并为系统原生通知并保留收件箱条目 | 平板、手机 | 换一种方式 | — |

### 项目 (`project`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `project.legacy-records` | 接管旧项目和任务中的项目名称 | 平板、手机 | 换一种方式 | — |

### 属性 (`property`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `property.normalize-all` | 预览并批量整理多篇笔记属性 | 平板、手机 | 换一种方式 | — |

### 审阅 (`review`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `review.explorer-list` | 在分栏视图切换待核对笔记列表 | 手机 | 换一种方式 | — |
| `review.trajectory` | 在统一时间线查看修改、评论与结论 | 平板、手机 | 换一种方式 | — |

### 搜索 (`search`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `search.files` | 搜索附件里的文字 | 平板、手机 | 换一种方式 | — |
| `search.keep-up` | 搜索随修改更新 | 平板、手机 | 换一种方式 | — |
| `search.magnifier` | 放大镜打开 Orbit 的搜索 | 手机 | 换一种方式 | — |
| `search.meaning` | 按意思查找 | 平板、手机 | 不可用 | — |
| `search.open-place` | 在原处打开 | 平板、手机 | 换一种方式 | — |
| `search.rerank` | 让模型重新排列结果 | 平板、手机 | 不可用 | — |

### 分栏视图 (`split`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `split.drag-drop` | 跨栏拖放移动与链接修复 | 平板、手机 | 换一种方式 | — |
| `split.hidden-items` | 在分栏视图显示隐藏项 | 平板、手机 | 不可用 | — |
| `split.keyboard-resize` | 键盘调整栏高与焦点隔离 | 平板、手机 | 换一种方式 | — |
| `split.paste-and-import` | 文件列表粘贴、复制与拖入导入检查 | 手机 | 换一种方式 | — |

### 同步与备份 (`sync`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `sync.control-commands` | 立即同步、暂停与继续同步控制 | 平板、手机 | 换一种方式 | — |
| `sync.damaged-device-choice` | 本机同步设置损坏时保持停用并询问 | 平板、手机 | 换一种方式 | — |
| `sync.emptied-files` | 拦截崩溃后变空的笔记等待决定 | 平板、手机 | 换一种方式 | — |
| `sync.exact-commit` | 严格提交已核查的字节内容 | 平板、手机 | 换一种方式 | — |
| `sync.holds` | 大操作期间整批暂缓同步 | 平板、手机 | 换一种方式 | — |
| `sync.long-pause-reminder` | 同步暂停超过一天时提醒 | 平板、手机 | 换一种方式 | — |
| `sync.offline-retry` | 离线保留修改并退避重试 | 平板、手机 | 换一种方式 | — |
| `sync.second-window-lock` | 同一仓库只由一个窗口同步 | 平板、手机 | 换一种方式 | — |
| `sync.settled-check` | 重大操作前确认同步已对齐 | 平板、手机 | 换一种方式 | — |
| `sync.skipped-files` | 列出未同步的文件及原因 | 平板、手机 | 换一种方式 | — |
| `sync.wake` | 窗口回到前台或联网时立即同步 | 平板、手机 | 换一种方式 | — |

### 诊断与维护 (`system`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `system.build-rollback` | 启动失败后恢复上次可用版本 | 平板、手机 | 不可用 | — |
| `system.bundle-build` | 统一单插件构建与版本校验 | 平板、手机 | 不可用 | — |
| `system.clean-shared` | 维护者一次提交清理过期共享文件 | 平板、手机 | 不可用 | — |
| `system.health-indicator` | 状态栏问题汇总与诊断入口 | 平板、手机 | 换一种方式 | — |
| `system.install-dev` | 从本地源码目录安装构建产物 | 平板、手机 | 不可用 | — |
| `system.install-downgrade` | 降级安装前强制确认 | 平板、手机 | 不可用 | — |
| `system.install-dry-run` | 预演安装或卸载修改 | 平板、手机 | 不可用 | — |
| `system.install-integrity` | 校验安装包下载与摘要完整性 | 平板、手机 | 不可用 | — |
| `system.install-launcher` | 选择仓库并等待 Obsidian 退出后安装 | 平板、手机 | 不可用 | — |
| `system.install-legacy-single-archive` | 拒绝执行未校验单包安装脚本 | 平板、手机 | 不可用 | — |
| `system.install-mixed-guard` | 阻止混装旧版并引导单插件接管 | 平板、手机 | 不可用 | — |
| `system.install-network-opt-in` | 安装与升级保留可选联网模块选择 | 平板、手机 | 不可用 | — |
| `system.install-offline` | 从本地离线发布文件夹安装 | 平板、手机 | 不可用 | — |
| `system.install-recovery` | 安装失败或中断时自动回滚 | 平板、手机 | 不可用 | — |
| `system.install-version` | 选择正式版、指定版本或开发预发布版 | 平板、手机 | 不可用 | — |
| `system.release-packaging` | 校验发布规则并打包发布资产 | 平板、手机 | 不可用 | — |
| `system.test-runners` | 离线按模块测试与隔离宿主端到端验证 | 平板、手机 | 不可用 | — |
| `system.uninstall-retain` | 卸载程序文件并保留全部设置与数据 | 平板、手机 | 不可用 | — |
| `system.verified-build-delivery` | 校验随仓库分发的完整构建并提示待重启 | 平板、手机 | 不可用 | — |

### 任务 (`task`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `task.open-source` | 打开任务的原文 | 平板、手机 | 换一种方式 | — |

### 使用数据 (`telemetry`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `telemetry.community-build` | 社区版不含使用数据 | 平板、手机 | 不可用 | — |

### 工具 (`tool`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `tool.programs` | 让其他程序在这个仓库工作 | 平板、手机 | 不可用 | — |

### 迁移 (`transfer`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `transfer.handoff-journal` | 切换时安全替换并备份原插件列表 | 平板、手机 | 换一种方式 | — |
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
