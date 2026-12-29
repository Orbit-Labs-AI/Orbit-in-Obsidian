---
name: write-note
description: 编写或修改笔记：正文、卡片、示意图、图表、表单和引用。
needs: [docmodel]
---

# 编写笔记

[English](write-note.md) | 简体中文

<!-- note: docmodel -->

1. 先看大纲，再只读需要的部分。 长笔记先用 `docmodel.get-outline`，再用 `docmodel.get` 读取目标章节（或用 `docmodel.excerpt` 读取指定行段），最后用 `docmodel.patch` 修改，不要重写整篇笔记。想在保存前先核验补丁时可以传 `dryRun`。
2. 选最简单的合适形式。 说明道理用正文，简明对比用 Markdown 表格；只有句子和表格表达不清结构或交互时，才使用结构化区块。
3. 每个数字和结论都要有依据。 在数字、引文和结论旁附上来源笔记或出处链接。仓库里缺少的值留空并说明缺失，不要编造。
4. 报告前先核验。 告诉用户内容已就绪前，先检查修改或插入的每个区块，只报告确实已保存的内容。

<!-- with: component -->
<!-- note: component -->

只有正文和 Markdown 表格无法表达结构或交互时，才插入组件或生成式视图。保留原有数据表，不要把它重新手抄进区块里。
<!-- end -->

<!-- with: card -->
<!-- note: card -->

需要突出展示关联笔记、记录或结构化条目时使用卡片，不要把来源里的正文重复抄一遍。
<!-- end -->

<!-- with: diagram -->
<!-- note: diagram -->

写入或修改 Mermaid 示意图、热力图或文件夹示意图后，对目标笔记或源码运行 `diagram.check`，修复失败的区块；需要刷新渲染视图时再调用 `diagram.redraw`。
<!-- end -->

<!-- with: cite -->
<!-- note: cite -->

每条引用都要对应仓库里确切的来源笔记、段落或参考文献，不要写未经核实的引用。
<!-- end -->

<!-- with: property -->
<!-- note: property -->

修改笔记属性时使用属性操作，不要手动用补丁改写 frontmatter 原文。
<!-- end -->
