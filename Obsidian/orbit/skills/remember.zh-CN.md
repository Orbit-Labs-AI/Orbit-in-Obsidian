---
name: remember
description: 为本人查阅约定，记下、更正、合并或忘掉长期偏好。不要受他人委托替本人写入记忆。
needs: [memory]
---

# 查阅和修改记忆

[English](remember.md) | 简体中文

<!-- note: memory -->

1. 用 `memory.list` `{}` 查今天有效的记忆，查其他日期时传 `on`。把列表的 `more` 传给 `after`，直到为空。单条记忆的 `more` 表示附有说明。用 `memory.get` `{"entry":"memory:1"}` 读一次即可，读完标记仍可能为真。沿 `before` 和 `next` 查历史。来源有修改或已丢失时，说明能核实的内容。只要求查询时到此为止。
2. 记忆可能会发给模型。不要保存密钥等秘密，也不要重建已撤销或已忘掉的记忆。自动记忆关闭时，只把拟记录的句子交给本人。回到原处核对每个来源。确认记忆仍然有效后才能提交 `memory.confirm` `{"entries":["memory:1"]}`。这会更新来源，不要用它消除提示。
3. 用 `memory.create` `{"text":"…","sources":[{"at":"comment:1","title":"…","words":"…"}]}` 新建私密记忆。引文须与原文完全一致。遇到 `no-source` 或 `not-there`，回到来源核对；遇到 `not-asked`、`not-wanted` 或 `enough` 就停下。每次答复最多新增 5 条，按当地日期每天最多 20 条，已删除的也计入。只有新建操作返回 `already`，为真时并未新增。告诉本人实际记下了什么。
4. “我说错了，是周二”是在更正错误，用 `memory.update` `{"entry":"memory:1","set":{"text":"…"}}`。除非要求改写说明，否则保留原文。要改时先读完该条记忆，把 `detailsDigest` 放在与 `set` 同一层，新说明放在后者里面。
5. “下周起改到周二”是新约定。日期不清就先问。用 `memory.replace` `{"entry":"memory:1","since":"2027-01-05","text":"…","sources":[{"at":"comment:2","title":"…","words":"…"}]}` 前先看 `shared`。接替共享记忆的新条目也会共享，不能写入私密事实或来源。遇到 `not-before` 或 `backwards`，重新核对日期。
6. 只合并不同的私密记忆。`memory.merge` `{"entries":["memory:1","memory:2"],"text":"…"}` 保留第一个编号。把所有版本号放在该步的 `expect` 中。要改写合并后的说明，先逐条读完，再把全部摘要值放在 `detailsDigests` 里。否则不传说明或摘要值。
7. 忘掉私密记忆前先读取 `memory.check-forget` `{"entries":["memory:1"]}`。说明 `goes` 中哪些记忆、总结和说明会消失，`stays` 中哪些会留下。不要承诺抹去 Git 历史、备份或离线副本。调用 `memory.forget` `{"entries":["memory:1"]}` 时，传入预览中待移除的全部编号，版本号另放在修改步骤上。等本人在 Orbit 中批准。遇到 `more` 或清单有变，重新预览并询问。只报告已确认移除的内容。

<!-- with: team -->
共享答复只能使用共享记忆，或本人已通过 `lent` 授权使用的私密记忆原句。不要透露私密来源。合并后这项许可可能失效。只有本人能授予或收回许可、共享或取消共享。Agent 不能合并或忘掉共享记忆。
<!-- end -->
