---
name: write-note
description: 按要求编写或修改笔记。只要求引用或预览时，读取并说明结果，不提交修改。
needs: [docmodel]
---

# 编写笔记

[English](write-note.md) | 简体中文

<!-- note: docmodel -->

1. 长笔记先读 `docmodel.get-outline` `{"file":"Plan.md"}`。要引用某行所在的完整块，用 `docmodel.excerpt` `{"file":"Plan.md","line":0}`，行号从 0 开始。引用前确认 `passage` 没有缺失或被 `cut` 截短。不能用摘录定位修改。
2. 修改前读取 `docmodel.get` `{"file":"Plan.md","words":"…"}`，其中可能有未保存的正文。把 `next` 传给 `after`，读完整个目标。遇到 `stale` 或 `unsure` 就重新定位。保留他人原话、链接和脚注。
3. 说明用正文，对比用 Markdown 表格。数字、引文和结论都要附上已核实且读者可看的来源链接。缺少的值不填，明确说明缺什么。
4. 通过 `change` 提交 `docmodel.patch` `{"file":"Plan.md","since":"…","edits":[{"do":"words","at":"…","find":"…","text":"…"}]}`。把读到的版本填入 `since`，对应位置填入 `at`。每次最多提交 200 处互不重叠的修改。预览和防止重复提交的键由 Orbit 处理。目标受保护、内容不全或有冲突时停下。块有移动或修改时先重读并核对。
5. 即使返回 `already`，也要重读每个改过的块。`saved` 为假时，说明修改还在打开的编辑器里，尚未保存到磁盘。

<!-- with: document -->
新建笔记时跳过编辑步骤，先读取 `document.check-name` `{"title":"Plan","path":"Notes"}`。名称有问题就与本人确认。用 `document.create` `{"title":"Plan","path":"Notes","text":"…","key":"…"}`，指定约定的文件夹和固定的键。重名时不要覆盖。核对返回的路径、版本以及未能添加的共同作者。
<!-- end -->

<!-- with: component -->
<!-- note: component -->

图表或表单要保留来源表格。用 `component.list-kinds` `{}` 选择支持的块，再用 `component.check` `{"file":"Plan.md"}` 检查。只修正自己写错的块。
<!-- end -->

<!-- with: card -->
仓库里的笔记和记录直接用链接。外部网址独占一行且支持卡片时，用 `card.update` `{"path":"Plan.md","line":1,"url":"…","as":"card"}`。这里的行号从 1 开始。传入预期网址，遇到 `moved` 就重新核对。加载或刷新预览可能访问外部网站。未经许可不要抓取内容或启用在线加载。
<!-- end -->

<!-- with: diagram -->
<!-- note: diagram -->

修改 Mermaid 示意图、热力图或文件夹地图后，读取 `diagram.check` `{"target":"Plan.md"}`。查看 `failed` 和逐项结果，只修复请求范围内的错误，其他问题如实报告。`diagram.redraw` `{}` 会刷新所有打开的示意图，必要时才用。遇到 `off`，说明视图未能刷新。
<!-- end -->

<!-- with: cite -->
<!-- note: cite -->

用 `cite.list-references` `{"words":"…"}` 核实文献。查到后，按刚读到的位置和版本用 `cite.add-citation` `{"file":"Plan.md","since":"…","at":"…","references":["reference:1"]}` 插入引用。无法确认时，询问来源。
<!-- end -->

<!-- with: property -->
修改支持的日期、Agent 或类型用 `property.update` `{"path":"Plan.md","types":["Plan"]}`。不要把笔记开头的属性区当作正文修改。
<!-- end -->

<!-- with: team -->
调整作者或审阅人时，在 `help` 中把 `about` 设为 `property`，查找修改人员的操作。找不到就停下。转交所有权需另行确认。
<!-- end -->
