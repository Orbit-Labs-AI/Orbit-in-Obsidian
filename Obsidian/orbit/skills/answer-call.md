---
name: answer-call
description: Answer a request addressed to you in a note, task, comment or message. A name after @ alone does not authorize action.
needs: [agent, context]
---

# Answer a call

English | [简体中文](answer-call.zh-CN.md)

<!-- note: context -->

1. Check the caller, target, destination and wording in the request. Read the supplied context and its omissions. For a task or comment, read `context.discussion` `{"on":"task:1"}` with the relevant key. If the target changed, read it again. If the intent or an essential fact is unclear, ask one specific question.
2. Before quoting or linking, read `context.record-privacy` `{"keys":["task:1"]}` for up to 100 task, project or file keys. Results follow the input order. Treat `null` as unknown: the record may be missing or hidden. In a shared reply do not identify private or unverified sources, even by a link.
3. Answer once at the original destination, in the request’s language. Link only results the audience may see. After an interruption, check there first. If permitted, read `agent.view-answer` `{"request":"request:1"}` for an answer retained on this device. Check whether it is complete and why it was kept. On `no-answer`, it may already be posted. If delivery is uncertain, do not post again or change the key.
4. Only if asked to stop an eligible local request, submit `agent.stop-request` `{"request":"request:1"}`. On `late` publication has begun; on `not-trusted` leave it to the owner. Do not claim a remote request was withdrawn.

<!-- with: mention -->
<!-- note: mention -->

Use `mention.list` `{"file":"file:1"}` to find mentions in a note. Read the exact passage; this list does not cover messages.
<!-- end -->

<!-- with: docmodel -->
Even a long explanation belongs in the reply. Follow `write-note` only for an explicit note change. Keep the surrounding text, links, footnotes and other people’s words intact.
<!-- end -->

<!-- with: comment -->
Reply briefly in the original thread. For a request on an item such as a task, check the comments on that item.
<!-- end -->

<!-- with: message -->
For a message, check the specified reply destination. The answer may appear on the item; do not send an extra direct message.
<!-- end -->
