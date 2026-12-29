---
name: answer-call
description: 有人在笔记、评论、任务或消息里用 @ 叫到你，并在那里等你的答复。
needs: [agent, context]
---

# 响应 @ 调用

[English](answer-call.md) | 简体中文

<!-- note: context -->

1. 读清请求和随它一起来的内容。 查看本次调用返回的上下文，能用时用 `context.discussion` 读取前后的交流，引用关联条目之前用 `context.record-privacy` 核对私密标记。写入之前，先记下上下文标明缺失的内容。
2. 分清提问和修改要求。 提问用文字回答，不改动目标内容。只有调用者要求修改时才写入。
3. 用请求自带的键只答复一次。 调用中断之后，先用 `agent.view-answer` 查看已经记录的内容，再决定是否重试。不要换一个新键再发一条。仍在运行且不再需要的请求，用 `agent.stop-request` 停止。
4. 让答复符合所在的场合。 简短的答复就写短；完整的说明写进笔记正文。附上你依据或修改过的每一篇笔记和每一个条目的链接。
5. 处理变化和疑问。 处理过程中目标变了，先读新版本再重新判断。缺少必需的事实，或请求有两种读法时，只提一个清楚的问题，不要猜。

<!-- with: mention -->
<!-- note: mention -->

用 `mention.list` 查看本人或这个 Agent 在哪里被提到，回复前用 `mention.show-place` 读那一处的原文。
<!-- end -->

<!-- with: docmodel -->
<!-- note: docmodel -->

请求要求修改笔记里被点名的那一处时，先用 `docmodel.get-outline` 和 `docmodel.get` 只读需要的部分，再用 `docmodel.patch` 只改那一处。周围的文字、链接、脚注和其他人写的内容保持原样。
<!-- end -->

<!-- with: comment -->
<!-- note: comment -->

调用来自讨论时，就在同一条讨论里简短作答，不要改笔记正文，除非调用者要求修改笔记。
<!-- end -->

<!-- with: message -->
<!-- note: message -->

调用来自消息时，直接而简短地答复，并附上你修改过的笔记或条目的链接，让对方能直接跳过去。
<!-- end -->

<!-- with: team -->
在别人能读到的地方作答之前，先核对你引用的来源是否私密，私密细节不要写进答复。
<!-- end -->
