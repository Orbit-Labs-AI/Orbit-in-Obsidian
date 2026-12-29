---
name: answer-call
description: Somebody named you with @ in a note, comment, task or message and waits for an answer there.
needs: [agent, context]
---

# Answer a call

English | [简体中文](answer-call.zh-CN.md)

<!-- note: context -->

1. Read the request and what came with it. Inspect the context returned for this call, call `context.discussion` for the surrounding discussion when available, and check `context.record-privacy` before quoting related items. Note anything marked missing before you write.
2. Tell a question from a request to change. A question expects an answer and writes nothing to the target content. Make changes only when the caller explicitly asks for them.
3. Give one answer under the key of the request. Before retrying after an interruption, inspect the recorded response with `agent.view-answer`. Never send a duplicate reply under a fresh key. Use `agent.stop-request` only to stop a running request that is no longer needed.
4. Match the answer to the place. Keep quick replies brief and put full explanations where the note or document belongs. Link every note or item you rely on or changed.
5. Handle change and doubt cleanly. If the target changed while you worked, read the fresh version and decide again. When a required fact is missing or the request is ambiguous, ask one clear question instead of guessing.

<!-- with: mention -->
<!-- note: mention -->

Use `mention.list` to check where the person or agent is named, and `mention.show-place` to inspect the exact passage before replying.
<!-- end -->

<!-- with: docmodel -->
<!-- note: docmodel -->

When the call asks you to edit the note at the named spot, read only the needed part with `docmodel.get-outline` and `docmodel.get`, then change only that part with `docmodel.patch`. Leave nearby text, links, footnotes, and other people's words intact.
<!-- end -->

<!-- with: comment -->
<!-- note: comment -->

When the call comes from a thread, answer concisely in that same thread instead of editing the note, unless the caller explicitly asked to change the note.
<!-- end -->

<!-- with: message -->
<!-- note: message -->

When the call comes from a message, keep the reply direct and concise, and link any note or item you updated so the reader can jump straight there.
<!-- end -->

<!-- with: team -->
Check whether any source you cite is private before answering in a shared space, and leave private details out of shared replies.
<!-- end -->
