---
name: discuss
description: 参与讨论：读完一段讨论或话题，回答、提问、准备决策或审阅，通知几位成员。
needs: [comment]
---

# 参与讨论

[English](discuss.md) | 简体中文

<!-- note: comment -->

1. 写入之前先读到最后。 用 `comment.list` 找到讨论，再用 `comment.get` 读完所有回复和关联原文，不要只看标题或开头就作答。
2. 每条评论只说一件事。 在已有讨论里回复用 `comment.reply`，发起新话题用 `comment.create`。仓库里缺少信息时，说明缺什么并提出问题，不要编造答案。
3. 事情确实说清后再关闭讨论。 只有在问题真正解决后才调用 `comment.resolve`；出现新情况时用 `comment.reopen` 重新打开。

<!-- with: decision -->
<!-- note: decision -->

先从讨论里整理出选项以及各自的赞成与反对理由，再调用 `decision.create`、`decision.update` 或 `decision.propose`。不要调用 `decision.conclude` 或 `decision.vote`，决定由人作出。
<!-- end -->

<!-- with: review -->
<!-- note: review -->

修改前先用 `review.list` 和 `review.check` 查看待审阅项和修改意见。改完用 `review.submit` 或 `review.revise` 提交，绝不调用 `review.approve`、`review.send-back` 或 `review.reopen`。
<!-- end -->

<!-- with: inbox -->
<!-- note: inbox -->

用 `inbox.list` 或 `inbox.count-waiting` 查看待处理条目。只有使用者明确要求清理、标为已读或推迟时，才调用 `inbox.update`。
<!-- end -->

<!-- with: message -->
<!-- note: message -->

只给确实需要采取行动的人发消息，每条只说清一件事，并附上相关的笔记或讨论链接。
<!-- end -->

<!-- with: team -->
通知多位成员前先核实谁真正需要知情，不要把私密细节写进共享讨论。
<!-- end -->
