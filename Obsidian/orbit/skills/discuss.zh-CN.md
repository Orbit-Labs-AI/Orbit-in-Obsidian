---
name: discuss
description: 参与讨论：读完一段讨论或一个话题，回答、提问、准备决策或审阅、告知几位成员。
needs: [comment]
---

# 参与讨论

[English](discuss.md) | 简体中文

<!-- note: comment -->

1. 写之前先读到最后。 用 `comment.list` 找到讨论，再用 `comment.get` 读完每一条回复和它所指的原文。不要只看标题或开头就作答。
2. 每条评论只说一件事。 在已有的讨论里回答用 `comment.reply`；是新的要点就用 `comment.create` 另起一条讨论。仓库里缺少信息时，说明缺什么并提出来，不要编造答案。
3. 事情说清楚之后才关闭讨论。 确实解决了才调用 `comment.resolve`；出现新的事实时用 `comment.reopen` 重新打开。

<!-- with: decision -->
<!-- note: decision -->

先从讨论里整理出各个选项以及赞成和反对的理由，再调用 `decision.create`、`decision.update` 或 `decision.propose`。不要调用 `decision.conclude` 或 `decision.vote`：决定由人作出。
<!-- end -->

<!-- with: review -->
<!-- note: review -->

修改之前，用 `review.list` 和 `review.check` 查看待审阅的内容和提出的修改意见。改完用 `review.submit` 或 `review.revise` 交回；绝不调用 `review.approve`、`review.send-back` 或 `review.reopen`。
<!-- end -->

<!-- with: inbox -->
<!-- note: inbox -->

用 `inbox.list` 或 `inbox.count-waiting` 查看等待处理的内容。只有本人要求收起、标为已读或推迟某一条时，才调用 `inbox.update`。
<!-- end -->

<!-- with: message -->
<!-- note: message -->

只给需要据此行动的人发消息，每条消息只说一件事，并附上它背后的笔记或讨论的链接。
<!-- end -->

<!-- with: team -->
告知几位成员之前，先核实谁确实需要知道；私密细节不要写进共享的讨论。
<!-- end -->
