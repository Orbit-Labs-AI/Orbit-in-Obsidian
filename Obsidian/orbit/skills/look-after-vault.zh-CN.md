---
name: look-after-vault
description: 整理仓库：查找损坏或遗失的内容、属性、链接、放错位置的文件、同步状态以及用户反馈有问题的设置。
needs: [document]
---

# 整理仓库

[English](look-after-vault.md) | 简体中文

<!-- note: document -->

1. 先检查报告，再动手修改。 用 `document.check` 确认 Orbit 是否扫描某篇笔记（由 `document.watched-folders` 和 `document.excluded-folders` 决定），并用 `document.get-key` 核对文件编号与状态。不要打开或提及私密文件夹。
2. 将批量修改合并成一份计划。 移动、整理或修改多个文件前，先把所有拟做的修改列成一份计划，等本人在 Orbit 里同意后再写入。
3. 能归档就不删除。 文件不再活跃时，优先归档，避免永久删除。

<!-- with: lint -->
<!-- note: lint -->

对没有安全自动修复方案的问题如实报告，不要猜测改写。
<!-- end -->

<!-- with: property -->
<!-- note: property -->

批量修改属性前先预览并取得同意，并逐一列出被跳过的笔记。
<!-- end -->

<!-- with: lifecycle -->
<!-- note: lifecycle -->

优先使用 `lifecycle.archive`，慎用 `lifecycle.delete`。先查看 `lifecycle.impact`，用 `lifecycle.result` 核对结果；清理失去笔记的记录时，先用 `lifecycle.list-finds` 再用 `lifecycle.settle`。
<!-- end -->

<!-- with: sync -->
触发 `sync.now` 前先查看 `sync.status` 和 `sync.held`；需要查看完整同步界面时使用 `sync.open`。
<!-- end -->

<!-- with: config -->
<!-- note: config -->

用 `config.open` 打开并核对对应的设置项，不要改动无关设置。
<!-- end -->

<!-- with: search -->
<!-- note: search -->

重建或移动文件前先搜索确认是否只是放错了位置，并跳过私密文件夹。
<!-- end -->

<!-- with: team -->
除非请求明确点名并获得同意，否则不要改动共享设置和他人的文件。
<!-- end -->
