# 各平台支持情况

[English](platforms.md) | 简体中文 | [参考索引](README.zh-CN.md)

由 `src/modules/*/features.ts` 中的 `platforms` 字段与模块契约中的双语平台说明生成。未填写 `platforms` 的功能按未声明计数，不宣称其可用。

## 各模块平台覆盖概览

| 模块 | 功能总数 | 全平台 | 有差异 | 未声明 |
| --- | ---: | ---: | ---: | ---: |
| [`agent`](agent.zh-CN.md) | 17 | 0 | 0 | 17 |
| [`alphaino`](alphaino.zh-CN.md) | 13 | 0 | 0 | 13 |
| [`anchor`](anchor.zh-CN.md) | 11 | 10 | 1 | 0 |
| [`auth`](auth.zh-CN.md) | 4 | 0 | 0 | 4 |
| [`board`](board.zh-CN.md) | 41 | 0 | 0 | 41 |
| [`calendar`](calendar.zh-CN.md) | 13 | 11 | 2 | 0 |
| [`comment`](comment.zh-CN.md) | 25 | 23 | 2 | 0 |
| `component` | 10 | 0 | 0 | 10 |
| [`config`](config.zh-CN.md) | 16 | 0 | 0 | 16 |
| [`decision`](decision.zh-CN.md) | 37 | 0 | 0 | 37 |
| `delivery` | 7 | 0 | 0 | 7 |
| [`detail`](detail.zh-CN.md) | 13 | 0 | 0 | 13 |
| [`diagram`](diagram.zh-CN.md) | 19 | 0 | 0 | 19 |
| [`docmodel`](docmodel.zh-CN.md) | 13 | 0 | 0 | 13 |
| [`document`](document.zh-CN.md) | 10 | 0 | 0 | 10 |
| [`editor`](editor.zh-CN.md) | 10 | 0 | 0 | 10 |
| `events` | 2 | 0 | 0 | 2 |
| [`export`](export.zh-CN.md) | 18 | 0 | 0 | 18 |
| `genui` | 9 | 0 | 0 | 9 |
| [`git`](git.zh-CN.md) | 24 | 0 | 0 | 24 |
| [`graph`](graph.zh-CN.md) | 15 | 13 | 2 | 0 |
| [`guard`](guard.zh-CN.md) | 17 | 0 | 0 | 17 |
| [`history`](history.zh-CN.md) | 7 | 0 | 0 | 7 |
| `host` | 7 | 0 | 0 | 7 |
| [`identity`](identity.zh-CN.md) | 20 | 0 | 0 | 20 |
| [`inbox`](inbox.zh-CN.md) | 29 | 0 | 0 | 29 |
| `jobs` | 4 | 0 | 0 | 4 |
| [`layout`](layout.zh-CN.md) | 8 | 0 | 0 | 8 |
| [`lifecycle`](lifecycle.zh-CN.md) | 11 | 0 | 0 | 11 |
| [`mention`](mention.zh-CN.md) | 17 | 0 | 0 | 17 |
| [`message`](message.zh-CN.md) | 20 | 0 | 0 | 20 |
| [`metrics`](metrics.zh-CN.md) | 40 | 37 | 3 | 0 |
| [`model`](model.zh-CN.md) | 10 | 0 | 0 | 10 |
| [`obsidian-sync`](obsidian-sync.zh-CN.md) | 4 | 0 | 0 | 4 |
| [`ops`](ops.zh-CN.md) | 9 | 0 | 0 | 9 |
| [`project`](project.zh-CN.md) | 11 | 11 | 0 | 0 |
| [`review`](review.zh-CN.md) | 28 | 26 | 2 | 0 |
| [`runtime`](runtime.zh-CN.md) | 9 | 0 | 0 | 9 |
| [`split`](split.zh-CN.md) | 26 | 0 | 0 | 26 |
| [`store`](store.zh-CN.md) | 30 | 0 | 0 | 30 |
| [`sync`](sync.zh-CN.md) | 32 | 0 | 0 | 32 |
| [`system`](system.zh-CN.md) | 29 | 0 | 0 | 29 |
| [`task`](task.zh-CN.md) | 51 | 0 | 0 | 51 |
| [`telemetry`](telemetry.zh-CN.md) | 3 | 0 | 0 | 3 |
| `transfer` | 12 | 0 | 0 | 12 |
| [`ui`](ui.zh-CN.md) | 16 | 0 | 0 | 16 |
| 合计 | 777 | 131 | 12 | 634 |

## 各模块平台差异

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

### 关联 (`graph`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `graph.connect-by-line` | 拖线建立关联 | 手机 | 换一种方式 | — |
| `graph.map` | 依赖图 | 手机 | 换一种方式 | — |

### 统计 (`metrics`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `metrics.commits` | 统计笔记提交次数与活跃天数 | 平板、手机 | 换一种方式 | — |
| `metrics.git-word-delta` | 从 Git 历史统计可见正文修改字数 | 平板、手机 | 换一种方式 | — |
| `metrics.incremental` | 统计缓存增量重算与口径失效检查 | 平板、手机 | 换一种方式 | — |

### 审阅 (`review`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `review.explorer-list` | 在分栏视图切换待核对笔记列表 | 手机 | 换一种方式 | — |
| `review.trajectory` | 在统一时间线查看修改、评论与结论 | 平板、手机 | 换一种方式 | — |
