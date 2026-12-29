# 交互块（`genui`）

[English](README.md) | 简体中文

提供笔记内置交互块种类，由 `component` 框架负责挂载与呈现。

## 契约

声明位于 `Obsidian/orbit/src/contracts/genui.ts`：

- `buttonKind`（`genui.button`）：绑定到一个向笔记开放的操作的单按钮块，点击前在按钮旁完整说明将要执行的内容。
- `formKind`（`genui.form`）：单列表单块，默认向笔记表格添加一行（`component.add-row`），也可绑定到其他已开放的笔记操作并由用户填写输入项。

## 行为

- 按钮：校验 `does` 为准确的操作编号，要求在块内补齐全部必填输入，并在按钮旁（以及读屏描述中）完整显示操作说明。
- 表单：未写 `does` 时默认指向 `into: table above` 与 `component.add-row`；拒绝同时填写 `into` 与 `does`；按表格列或操作输入自动生成单列字段，通过框架的 `keep`/`drop` 持续保留草稿，提交中锁定输入，只在框架确认 `done` 后清空，并在 `uncertain` 时提供明确的选择。
- 补全（`genui.complete`）：仅在 `orbit` 代码块内，编辑器先列出已启用的块类型，再列出尚未使用的键和这些键可选的值。可以用中文或英文输入。选中后填入标准写法，保留缩进和已输入的键。不提示自由文本或笔记内容。
