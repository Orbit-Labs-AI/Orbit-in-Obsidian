# 模板（`template`）

[English](README.md) | 简体中文

使用带有 `{{…}}` 填空、日期、表单和任务的普通 Markdown 模板新建笔记或插入内容，并支持一步全部撤回。

## 契约

声明于 `Obsidian/orbit/src/contracts/template.ts`：

- `template.list`：列出已配置、Obsidian 或 Templater 模板文件夹中的模板，以及各模板的填空、任务和未处理部分数量。
- `template.get`：预览填好后的笔记、填空、计划任务与跳过的 Templater 片段，不写入文件。超过 500,000 个字符时，预览不显示正文，填空仍可编辑。新建和插入都会拒绝整次写入，不会截断内容。
- `template.create-note`：新建笔记，将每个选中的 `{{task}}` 复选框关联到对应的任务。勾选原文中的复选框会提交任务供验收；完成任务会勾选原文中对应的复选框。如果无法唯一确定一个可编辑的复选框，或关联时会改动原文或标记，任务只关联到笔记，不改动这一行。新建或插入时，如果模板或嵌套引用的任一笔记是私有的，或者无法确认其共享状态，请选择私有目标笔记并取消勾选所有团队任务。
- `template.insert`：将模板插入已有笔记的指定块后或末尾，仅补入笔记缺少的属性。
- `template.undo`：一步撤回某次套用（先撤任务，笔记若未被他人修改则一并撤回）。
- `template.create`：将已有笔记存为模板，或写入 5 个现成示例模板之一。如果来源笔记是私有的，或者无法确认其共享状态，模板文件夹必须是私有的。
- `template.open`：打开模板选择、填空、预览与另存弹窗。
- `template.keep-run`：在本机记录套用进度，用于中断续跑和撤回。

在**写作与导出**的**高级设置**里为文件夹指定模板（`template.for-folders`）。在该文件夹中新建空白笔记时，Orbit 会打开最近一级匹配的模板供你预览。确认后才会插入内容。

## 文件

| 文件 | 职责 |
| --- | --- |
| `templater.ts` | 静态解析 Templater 写法并展开最多 5 层的 `tp.file.include` |
| `read.ts` | 解析模板元信息、填空、避开代码块的标记、`orbit` 表单与复选框任务 |
| `fill.ts` | 计算日期偏移、向 YAML 与 Markdown 填入内容、清理 `{{cursor}}` 并合并属性 |
| `examples.ts` | 双语现成示例模板（`meeting`、`design`、`decision`、`weekly`、`log`） |
| `list.ts` | 解析模板文件夹、校验笔记隐私并提供支持拼音的搜索 |
| `make.ts` | 可续跑的 `template.create-note` 与 `template.insert` 及任务创建 |
| `undo.ts` | 一步 `template.undo`，保留此后被修改的笔记或任务 |
| `save.ts` | 实现从笔记或示例创建模板的 `template.create` |
| `dialog.ts` | 用勾号标出选中的模板，显示填空数量和可选任务。预览只显示文字，不改动待插入的 Markdown |
| `typing.ts` | 插入模板的斜杠触发菜单 `/` 贡献 |
| `for-folder.ts` | 文件夹默认模板监听与中断套用恢复提示 |
| `index.ts` | 连接各项操作与贡献点 |
