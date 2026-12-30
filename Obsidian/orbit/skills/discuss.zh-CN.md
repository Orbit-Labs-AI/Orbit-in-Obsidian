---
name: discuss
description: 阅读或回复讨论，准备决策或提交笔记供审阅。不要代人投票或作出决定。
needs: [comment]
---

# 参与讨论

[English](discuss.md) | 简体中文

<!-- note: comment -->

1. 用 `comment.list` `{"on":["Plan.md"]}` 找到讨论，再用 `comment.get` `{"thread":"thread:1"}` 读完所有引用的原文和回复。两次查询都把 `more` 传给 `after` 翻页，直到读完。遇到 `stale` 从头查起。指出缺失、已删除或有冲突的回复，不根据片段或沉默推断已有共识。
2. 用 `comment.reply` `{"thread":"thread:1","text":"…"}` 回复一个要点，在该步的 `expect` 中传入讨论版本号。回复会重新打开已解决的讨论。新话题用 `comment.create` `{"on":{"item":"file:1"},"text":"…"}`。缺少事实就询问。遇到 `private`、`taken` 或目标不符时，停下核对答复位置。
3. 问题解决后才能用 `comment.resolve` `{"thread":"thread:1"}`。有新回复先读完。出现新情况需要重新讨论时，用 `comment.reopen` `{"thread":"thread:1"}`。

<!-- with: decision -->
<!-- note: decision -->

新问题先整理选项和各方理由，再用 `decision.create` `{"question":"…","options":[{"words":"…"},{"words":"…"}]}`。已有决策先读 `decision.get` `{"decision":"decision:1"}`。按要求修改时用 `decision.update` `{"decision":"decision:1","set":{"background":"…"}}`。有重复选项、版本冲突或已有定论时就停下。
私下建议用 `decision.propose` `{"decision":"decision:1","wording":"…","review":"…","words":"…","reason":"…"}`。照填 `wording`，把 `revision` 填入 `review`。建议选已有选项时，改用 `outcome` 传入选项编号，不填自由文本。遇到 `reworded` 或 `changed` 就重读。建议不会形成决定或修改任务。投票和最终决定留给本人。
<!-- end -->

<!-- with: review -->
修改前读取 `review.list` `{"waitingOnly":true}` 和 `review.check` `{"path":"Plan.md"}`，核对轮次、理由和版本。首次送审用 `review.submit` `{"path":"Plan.md"}`。审阅人要求修改后，先按意见修改，再用 `review.revise` `{"path":"Plan.md"}`。遇到 `no-target` 或 `not-sent-back`，核对目标或状态。只有人能通过、退回或重新打开审阅。
<!-- end -->

<!-- with: inbox -->
<!-- note: inbox -->

用 `inbox.count-waiting` `{}` 查数量，或用 `inbox.list` `{}` 查条目。仅在本人要求时才用 `inbox.update` `{"entries":[{"entry":"…","round":"…"}],"set":{"read":true}}`，照填条目编号和轮次。每次只选一个操作：`read` 标记已读、`away` 收起，或 `until` 稍后提醒，最多 30 天。私密和共享条目分批处理。遇到 `wrong-time` 核对时间，遇到 `changed` 重新读取列表。
<!-- end -->

<!-- with: message -->
按要求交接时，用 `message.create` `{"text":"…","notes":["Plan.md"]}` 说明一件事。不传 `to` 时，消息发给本人。只指定需要采取行动的接收人，只附他们有权查看的来源链接。
<!-- end -->

<!-- with: team -->
不在共享讨论里透露私密内容。向多位成员发消息前先核对接收人。
<!-- end -->
