---
name: look-after-vault
description: 整理仓库：查找损坏或遗失的内容、属性、链接、放错位置的文件、同步状态，以及有人反映有问题的设置。
needs: [document]
---

# 整理仓库

[English](look-after-vault.md) | 简体中文

<!-- note: document -->

1. 先检查并报告，再动手修改。 用 `document.check` 确认 Orbit 是否读取某篇笔记（由设置 `document.watched-folders` 和 `document.excluded-folders` 决定），用 `document.get-key` 核对文件的编号和状态。私密文件夹不要打开，也不要提及。
2. 把所有修改放进一份计划。 移动、整理或修改多个文件之前，把每一项拟做的修改列进一份计划，等本人在 Orbit 里同意后再写入。
3. 能归档就不删除。 文件不再活跃时，归档它，不要永久删除。

<!-- with: lint -->
<!-- note: lint -->

对没有安全改法的问题如实报告，不要猜测着改写。
<!-- end -->

<!-- with: property -->
<!-- note: property -->

批量修改属性之前先预览并取得同意，然后逐一说明被跳过的笔记。
<!-- end -->

<!-- with: lifecycle -->
<!-- note: lifecycle -->

优先用 `lifecycle.archive`，不用 `lifecycle.delete`。先读 `lifecycle.impact`，用 `lifecycle.result` 了解结果；清理失去笔记的记录时，先用 `lifecycle.list-finds`，再用 `lifecycle.settle`。
<!-- end -->

<!-- with: sync -->
调用 `sync.now` 之前先查看 `sync.status` 和 `sync.held`；本人想看完整的同步界面时，用 `sync.open` 打开。
<!-- end -->

<!-- with: config -->
<!-- note: config -->

用 `config.open` 打开有疑问的那项设置，其他设置一律不动。
<!-- end -->

<!-- with: search -->
<!-- note: search -->

重建或移动笔记之前，先搜索确认它是不是只是放错了位置；私密文件夹跳过不查。
<!-- end -->

<!-- with: team -->
除非请求明确点名并已取得同意，否则不要改动共享设置和其他成员的文件。
<!-- end -->
