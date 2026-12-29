---
name: write-note
description: 编写或修改一篇笔记：正文、卡片、示意图、图表、表单和文献引用。
needs: [docmodel]
---

# 编写笔记

[English](write-note.md) | 简体中文

<!-- note: docmodel -->

1. 先看大纲，再只读需要的部分。 长笔记先调用 `docmodel.get-outline`，用 `docmodel.get` 读你要修改的那一节（或用 `docmodel.excerpt` 读一段行），再用 `docmodel.patch` 修改，不要重写整篇笔记。传入 `dryRun` 可以先看补丁会改什么，再决定是否保存。
2. 选能承载内容的最简单形式。 讲道理用句子，简明的对比用 Markdown 表格。只有句子和表格都说不清结构或交互时，才用结构化块。
3. 每个数字和结论都注明来源。 在每个数字、引文和结论后面附上它依据的笔记或来源链接。仓库里没有的值就不写，并说明它缺失；不要编造。
4. 报告之前先核验。 检查你修改或插入的每一个块，然后说明哪些内容已经保存，只说这些。

<!-- with: component -->
<!-- note: component -->

只有正文和 Markdown 表格会掩盖结构或交互时，才插入组件或生成式视图。原有的数据表保持原样，不要重新抄进块里。
<!-- end -->

<!-- with: card -->
<!-- note: card -->

用卡片展示关联的笔记、记录或结构化条目，不要重复抄写来源里已有的内容。
<!-- end -->

<!-- with: diagram -->
<!-- note: diagram -->

写入或修改 Mermaid 示意图、热力图或文件夹地图之后，对这篇笔记或源码运行 `diagram.check`，修复每个未通过的块；需要更新画出来的视图时，调用 `diagram.redraw`。
<!-- end -->

<!-- with: cite -->
<!-- note: cite -->

每条文献引用都对应仓库里确切的来源笔记、原文或参考文献，不写未经核实的引用。
<!-- end -->

<!-- with: property -->
<!-- note: property -->

修改笔记属性用属性操作，不要手动给笔记开头的属性文字打补丁。
<!-- end -->
