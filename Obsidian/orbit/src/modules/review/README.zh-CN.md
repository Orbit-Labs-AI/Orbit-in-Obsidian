# 审阅（`review`）

[English](README.md) | 简体中文

按 [`document`](../document/README.zh-CN.md) 提供的持久文件编号跟踪一篇笔记某个版本的审阅状态：改名与互换文件名各自保留原审阅，复制或原路径新建的笔记不会继承通过结论。

## 阶段 1（个人工作区）

- 状态：`waiting`（待审阅）、`sent-back`（已退回）、`revised`（已修改，待复审）、`approved`（已通过）、`changed`（已通过，之后有修改）。
- 无 Git 版本核验：`review.approve` 会保存通过时的笔记全文快照（`review.reviews.snapshot`）；之后无论在 Obsidian 内外修改正文，都会自动标为 `changed`，并可一键打开 `ui` 的 `Diff` 对比组件（`reviewDiff` 调用 `h(Diff, { before, after, names })`）查看改动并再次确认通过。
- 结论归本人：`review.approve`、`review.send-back` 和 `review.reopen` 为 `agent: "never"`，点击、回车与 `Mod+Enter` 均携带本人按键；Agent 可以调用 `review.submit`、`review.revise`、`review.list` 和 `review.check`。
- 双设备并发：两台设备同时作出的结论都会保留在 `decisions` 中；以较新版本的结论为准，另一条同时显示且不丢失；若针对完全相同的版本，退回优先于通过。
- 界面：笔记顶部显示一行无边框细线审阅条（通过 `Screens.noteTop` 挂载），`review` 条目详情在 `detail` 弹窗中打开；收件箱待办入口（`inbox.waiting`）待 `inbox` 模块合入后接入。
