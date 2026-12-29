---
name: answer-call
description: 有人在笔记、评论、任务或消息里用 @ 叫到你，并在那里等待回复。
needs: [agent, context]
---

# 响应 @ 调用

[English](answer-call.md) | 简体中文

<!-- note: context -->

1. 先读清请求和附带的上下文。 查看本次调用拿到的上下文，需要时用 `context.discussion` 读取相关交流，引用关联条目之前用 `context.record-privacy` 核对私密标记。写入之前先记下所有标明缺失的内容。
2. 区分提问与修改要求。 提问只需作答，不改动目标内容；只有调用者明确要求修改时才写入。
3. 用请求自带的键只答复一次。 调用中断后重试前，先用 `agent.view-answer` 查看已记录的答复，不要换新键再发第二条。仅在不再需要运行中的请求时才用 `agent.stop-request` 停止它。
4. 让回复长度匹配所在位置。 简短问答保持精炼，完整说明放在笔记或文档正文里。附上你依据或修改过的笔记与条目链接。
5. 妥善处理变更与疑问。 处理过程中目标如有变化，先读最新版本再重新判断。缺少必要事实或请求含糊时，只提一个清楚的问题，不要猜测。

<!-- with: mention -->
<!-- note: mention -->

需要核对某人或某个 Agent 在哪里被提及时，用 `mention.list` 查找，再用 `mention.show-place` 查看对应段落后再回复。
<!-- end -->

<!-- with: docmodel -->
<!-- note: docmodel -->

如果请求要求修改笔记里的被点名位置，先用 `docmodel.get-outline` 和 `docmodel.get` 读取需要的一节，再用 `docmodel.patch` 只改那一处。保留周围文字、链接、脚注以及他人刚写入的内容。
<!-- end -->

<!-- with: comment -->
<!-- note: comment -->

调用来自讨论时，直接在同一条讨论里简短回复，除非对方明确要求，否则不要修改笔记正文。
<!-- end -->

<!-- with: message -->
<!-- note: message -->

调用来自消息时，回复保持直接简短，并附上已修改笔记或条目的链接，方便对方直接跳转。
<!-- end -->

<!-- with: team -->
在共享空间回复前先检查所引用来源是否私密，私密细节不要写进共享回复。
<!-- end -->
