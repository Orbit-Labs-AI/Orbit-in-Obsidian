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
| [`config`](config.zh-CN.md) | 16 | 0 | 0 | 16 |
| [`context`](context.zh-CN.md) | 4 | 0 | 0 | 4 |
| [`decision`](decision.zh-CN.md) | 37 | 0 | 0 | 37 |
| `delivery` | 7 | 0 | 0 | 7 |
| [`detail`](detail.zh-CN.md) | 13 | 0 | 0 | 13 |
| [`diagram`](diagram.zh-CN.md) | 19 | 15 | 4 | 0 |
| [`docmodel`](docmodel.zh-CN.md) | 13 | 13 | 0 | 0 |
| [`document`](document.zh-CN.md) | 10 | 0 | 0 | 10 |
| [`editor`](editor.zh-CN.md) | 10 | 8 | 2 | 0 |
| `events` | 2 | 0 | 0 | 2 |
| [`export`](export.zh-CN.md) | 20 | 7 | 13 | 0 |
| `genui` | 9 | 0 | 0 | 9 |
| [`git`](git.zh-CN.md) | 24 | 0 | 0 | 24 |
| [`graph`](graph.zh-CN.md) | 15 | 13 | 2 | 0 |
| [`guard`](guard.zh-CN.md) | 17 | 0 | 0 | 17 |
| [`history`](history.zh-CN.md) | 7 | 0 | 0 | 7 |
| `host` | 7 | 0 | 0 | 7 |
| [`identity`](identity.zh-CN.md) | 20 | 0 | 0 | 20 |
| [`inbox`](inbox.zh-CN.md) | 33 | 0 | 0 | 33 |
| `jobs` | 4 | 0 | 0 | 4 |
| [`layout`](layout.zh-CN.md) | 8 | 0 | 0 | 8 |
| [`lifecycle`](lifecycle.zh-CN.md) | 11 | 10 | 1 | 0 |
| [`mention`](mention.zh-CN.md) | 17 | 0 | 0 | 17 |
| [`message`](message.zh-CN.md) | 20 | 0 | 0 | 20 |
| [`metrics`](metrics.zh-CN.md) | 40 | 37 | 3 | 0 |
| [`model`](model.zh-CN.md) | 10 | 8 | 2 | 0 |
| [`obsidian-sync`](obsidian-sync.zh-CN.md) | 4 | 0 | 0 | 4 |
| [`ops`](ops.zh-CN.md) | 9 | 0 | 0 | 9 |
| [`project`](project.zh-CN.md) | 12 | 11 | 1 | 0 |
| [`review`](review.zh-CN.md) | 28 | 26 | 2 | 0 |
| [`runtime`](runtime.zh-CN.md) | 9 | 0 | 0 | 9 |
| [`split`](split.zh-CN.md) | 26 | 0 | 0 | 26 |
| [`store`](store.zh-CN.md) | 30 | 0 | 0 | 30 |
| [`sync`](sync.zh-CN.md) | 32 | 0 | 0 | 32 |
| [`system`](system.zh-CN.md) | 29 | 0 | 0 | 29 |
| [`task`](task.zh-CN.md) | 52 | 0 | 0 | 52 |
| [`telemetry`](telemetry.zh-CN.md) | 3 | 0 | 0 | 3 |
| [`transfer`](transfer.zh-CN.md) | 13 | 4 | 9 | 0 |
| [`ui`](ui.zh-CN.md) | 17 | 0 | 0 | 17 |
| 合计 | 826 | 229 | 48 | 549 |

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

### 关联 (`graph`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `graph.connect-by-line` | 拖线建立关联 | 手机 | 换一种方式 | — |
| `graph.map` | 依赖图 | 手机 | 换一种方式 | — |

### 归档与删除 (`lifecycle`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `lifecycle.restore` | 恢复笔记及关联内容 | 平板、手机 | 换一种方式 | — |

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
