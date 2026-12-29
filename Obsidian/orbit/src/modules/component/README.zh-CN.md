# 组件框架（`component`）

[English](README.md) | 简体中文

把笔记中易读的 `orbit` 代码块渲染为可交互视图、带一键修复的错误说明，以及供导出与智能体使用的静态 Markdown；同时在空间充足时把 `multi-column` 提示块中的子提示块并排展示。

## 契约

声明位于 `Obsidian/orbit/src/contracts/component.ts`：

- 扩展点：
  - `kinds`（`component.kind`）：各模块声明的块种类，包含其行定义、查询与渲染方式。
  - `acts`（`component.act`）：向笔记中的按钮与表单开放的操作，结合笔记与工作空间校验并绑定输入。
  - `nameSources`（`component.names`）：项目、成员、标签、指标等命名空间的可选名称来源。
- 操作：
  - `listKinds`（`component.list-kinds`）：列出当前可用的块种类、行写法、示例与笔记可用操作；个人空间隐藏仅限团队的种类。
  - `checkBlocks`（`component.check`）：检查整篇笔记里的全部 `orbit` 块或单个独立块，返回与 `docmodel` 一致的位置和可执行的修复建议。
  - `getBlock`（`component.get`）：以调用方自身权限读取笔记里的单个交互块，返回带日期的静态 Markdown。
- 界面入口：
  - `orbitFence`（`component.orbit`）：在阅读视图、实时预览、悬停预览和白板卡片中挂载 `orbit` 交互块。

## 行为

- 视口外延迟与高度保持：交互块进入视口一屏范围内之前不发起查询也不渲染；离开视口后关闭订阅，并保持上次测得的高度以防页面跳动。
- 共享订阅与按帧合并：查询条件相同的交互块共享同一份订阅，结果按动画帧合并更新，收到声明的更新信号时重新订阅，最后一个块离开时自动释放。
- 安静响应笔记变更：收到 `filesChanged` 后只复核块实际依赖的表格与标题；在笔记其他位置输入正文不会触发重绘。
- 单一午夜提醒：所有已挂载的交互块共享内核里的一个午夜定时提醒（并在 `alarms()` 唤醒时刷新）以更新 `today`；没有块挂载时不保留任何定时器。
- 笔记位置与归档保护：通过 `screen.stands`（`NotePlace`）跟踪实时路径、周边正文、`archived()` 状态（含归档文件夹与 Obsidian 忽略列表）和真实的本人点击。渲染后若 `archived()` 变化，点击按 `stale` 拒绝；白板卡片中 `around()` 为空时仅核对块自身正文。
- 错误展示与一键修复：语法、绑定与表格错误按行标出波浪下划线、平实说明与一键修复按钮，通过 `docmodel.patch` 直接修改笔记并提供撤销。仅影响外观的 `skipped` 错误折叠在块下方的折叠区里；已关闭模块的块会给出开启开关与设置入口；`place`、`wants` 或 `shows` 抛出的异常限制在单块内并上报宿主。
- 单一视觉中心与响应式分栏：交互块自身不加外框也不套层；列表勾选框执行操作并提供撤销，点击行内其余区域打开详情；`multi-column` 提示块在宽屏下并排显示子提示块，窄屏下自动收成单列。

## 智能体如何编写交互块

在当前工作区调用 `component.list-kinds`。选用返回的一个例子，放进 `orbit` 围栏代码块。要在表格下方画统计图，第一行写 `chart: Birds seen each month`，下一行加上 `as: bars`。对这篇笔记运行 `component.check` 并修正发现的问题。把返回的位置和版本交给 `component.get` 即可读取快照。两个写法相同的块可能引用不同的表格。导出 Word 时，每个块都按它在所属笔记中的位置解析，嵌入的笔记也一样。

## 限制

- `component.add-row` 与 `component.drafts` 由 `block-press`（第 2 块）补入；表单与按钮由 `block-form`（第 5 块）补入；数字、图表与目录由 `block-figures`（第 4 块）补入；任务、决策块与旧围栏由第 6、7 块补入；插入、修改、转成文字与技能页由第 8 块补入。
