---
name: look-after-vault
description: 排查笔记丢失、链接失效、属性和同步问题。反映问题不等于要求移动、删除、发送内容或修改设置。
needs: [document]
---

# 整理仓库

[English](look-after-vault.md) | 简体中文

<!-- note: document -->

1. 读取 `document.check` `{"path":"Plan.md"}`，确认自动扫描是否涵盖这篇笔记。有 `why` 和 `setting` 时说明原因和相关设置。有些排除原因没有对应设置，被排除的文件也未必是私密文件。用 `document.get-key` `{"path":"Plan.md"}` 查询文件的固定编号和状态，这一步不会分配编号。
2. 不打开私密文件夹，共享报告中也不要列出跳过的私密路径。批量修改前先说明涉及哪些内容、会有何影响、哪些还不确定。能预览就先预览。只提交本人同意的部分，不能把修改计划当作预览。

<!-- with: search -->
<!-- note: search -->

补建或移动笔记前，用 `search.find` `{"words":"Plan"}` 先找一遍。搜索尚未完成或有来源被跳过时，不能断定笔记丢失。
<!-- end -->

<!-- with: lint -->
<!-- note: lint -->

查看 `lint.check` `{"file":"Plan.md"}` 的结果。没有对应的安全修复方法时，只报告问题。只在已检查的版本上做本人要求的修复。
<!-- end -->

<!-- with: property -->
先用 `property.list-changes` `{"folder":"Plans"}` 预览，列出会移除的内容。确认后，把返回的 `choice` 原样作为 `property.tidy-all` `{"folder":"Plans","look":"…","notes":2,"removeTags":[],"removeProperties":[]}` 的完整输入。等待本人在 Orbit 中确认。团队空间须有维护者权限。遇到 `look-again` 就重新预览。用 `property.get-run` `{"run":"run:1"}` 查结果，把 `next` 传给 `after`，读完每一页。向有权查看的人说明跳过了哪些笔记以及原因。
<!-- end -->

<!-- with: lifecycle -->
<!-- note: lifecycle -->

优先归档。用 `lifecycle.impact` `{"action":"archive","path":"Plan.md"}` 预览。明确要求删除时，把 `action` 换成 `delete` 再预览，文件去向取决于 Obsidian 的回收站设置。说明哪些内容会保留，包括其他笔记中的链接。影响不清楚时先核实。
按预览的操作选用 `lifecycle.archive` `{"path":"Plan.md","stamp":"…"}` 或 `lifecycle.delete` `{"path":"Plan.md","stamp":"…"}`，沿用原目标和预览标记。把预览的 `expect` 放在修改步骤上，等本人在 Orbit 中批准。逐张用 `lifecycle.result` `{"ticket":"move:1"}` 核实票据，再报告移动结果。
记录找不到对应笔记时，读取 `lifecycle.list-finds` `{"of":"loose"}`。逐项询问是保留、改关联到另一篇笔记、归档还是删除。用 `lifecycle.settle` `{"stamp":"…","items":[{"id":"…","choice":"keep"}]}` 提交，附上预览中的版本号并等本人批准。改关联时用 `to` 指定目标。遇到 `outdated`，重新预览并确认。
<!-- end -->

<!-- with: sync -->
先读取 `sync.status` `{}`，说明 `by` 中实际使用的方式，以及是否暂停或停止。团队空间同步需要 Git。不要自行启用 Git 或 Obsidian Sync。电脑上有可用的同步方式时，用 `sync.held` `{"offset":0}` 每页查看 100 项。只有明确要求收发修改时，才请求 `sync.now` `{}`。核对返回的状态，不能据此认定已经传输。
用 `sync.open` `{}` 提供同步页面入口，由本人选择打开。
<!-- end -->

<!-- with: config -->
说明设置名称和位置。只有本人明确要求且权限允许时，才修改指定的设置，其他设置保持原样。
<!-- end -->

<!-- with: team -->
没有明确要求和批准，不要改共享设置或其他成员的文件。
<!-- end -->
