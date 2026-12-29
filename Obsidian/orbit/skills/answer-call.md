---
name: answer-call
description: Somebody named you with @ in a note, comment, task or message and waits for an answer there.
needs: [agent, context]
---

# Answer a call

English | [简体中文](answer-call.zh-CN.md)

<!-- note: context -->

1. Read the request and everything that came with it. Inspect the context returned for this call, read the surrounding exchange with `context.discussion` where it is available, and check `context.record-privacy` before you quote a related item. Note what the context marks as missing before you write.
2. Tell a question from a request to change. A question is answered in words and changes nothing in the target. Write only when the caller asks for a change.
3. Answer once, under the key of the request. After an interruption, look with `agent.view-answer` at what was recorded before you try again. Never send a second reply under a new key. Stop a request that is still running and no longer needed with `agent.stop-request`.
4. Fit the answer to the place. Keep a quick reply short; put a full explanation in the note itself. Link every note or item you relied on or changed.
5. Deal with change and doubt. If the target changed while you worked, read the new version and decide again. If a fact you need is missing or the request can be read in two ways, ask one clear question instead of guessing.

<!-- with: mention -->
<!-- note: mention -->

Use `mention.list` to see where the person or the agent is named, and `mention.show-place` to read the exact passage before you reply.
<!-- end -->

<!-- with: docmodel -->
<!-- note: docmodel -->

When the call asks you to change the note at the named place, read only the part you need with `docmodel.get-outline` and `docmodel.get`, then change only that part with `docmodel.patch`. Leave the text around it, its links, its footnotes and other people's words as they are.
<!-- end -->

<!-- with: comment -->
<!-- note: comment -->

When the call comes from a thread, answer there in a few words instead of changing the note, unless the caller asked for a change to the note.
<!-- end -->

<!-- with: message -->
<!-- note: message -->

When the call comes from a message, answer directly and briefly, and link the note or item you changed so that the reader can go straight to it.
<!-- end -->

<!-- with: team -->
Before you answer where others can read, check whether a source you cite is private, and leave private details out of the answer.
<!-- end -->
