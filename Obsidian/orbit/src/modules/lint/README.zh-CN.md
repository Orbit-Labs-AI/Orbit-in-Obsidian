# 笔记检查（`lint`）

[English](README.md) | 简体中文

列出单篇笔记、文件夹或整个仓库中损坏的地方，在打开的笔记中标出问题，并在用户要求时通过 `docmodel.patch` 执行修复。

## 契约

声明于 `Obsidian/orbit/src/contracts/lint.ts`：

- `lint.check`：检查单篇笔记（支持路径或持久编号）、文件夹、整个仓库或尚未保存的 Markdown 文本，不做任何修改。检查任务标题或说明时，可在 `text` 之外传入 `task`，按该任务保存的选择识别名字。检查单篇笔记和文本时附带修复建议；检查文件夹时按问题笔记优先列出结果。
- `lint.open`：打开笔记检查侧栏视图，查看当前笔记、指定笔记、文件夹或整个仓库。
- `lint.set-aside`：在本机集合 `lint.aside` 中记录设为不再提示的问题，或恢复提示。
- `lint.rule`：供其他模块（`cite`、`component`、`mention`、`property`）贡献检查规则的扩展点。
- `lint.mark-in-notes` 与 `lint.quiet-rules`：控制正文下划线标记与跳过规则的个人设置。合并冲突规则（`lint.conflict`）始终启用，无法关闭。

## 文件

| 文件 | 作用 |
| --- | --- |
| `desk.ts` | 共享的实时监控、8 ms 分片文件夹扫描、带隐私校验的链接解析环境、扩展规则运行器与批量 `docmodel.patch` 修复 |
| `edits.ts` | 将字符范围修复转换为精确的 `docmodel.patch` 编辑指令 |
| `rules/structure.ts` | 合并冲突、未闭合代码块/公式/注释、重复块 ID、列数不齐表格与跳级标题 |
| `rules/links.ts` | 打不开的链接与嵌入、尚未新建的笔记提示、缺少文字说明的图片与最多三条目标建议 |
| `marks.ts` | `editor.note-marks` 贡献者，用点状下划线标出 `wrong` 问题并在点击时弹出修复浮卡 |
| `choose.ts` | 开关规则与恢复不再提示问题的浮卡 |
| `view.ts` | 侧栏视图：错误排在建议上方，支持单条与同类批量修复、撤销提示与文件夹扫描进度 |
| `index.ts` | 连接操作、侧栏视图、正文标记与内置规则 |
