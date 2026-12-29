---
name: discuss
description: Take part in a discussion: read a thread or topic, answer, ask, prepare a decision or a review, tell several people.
needs: [comment]
---

# Take part in a discussion

English | [简体中文](discuss.zh-CN.md)

<!-- note: comment -->

1. Read to the end before you write. Find the thread with `comment.list`, then read all replies and passages with `comment.get`. Never answer from a title or preview alone.
2. Keep one point per comment. Use `comment.reply` to answer inside an existing thread or `comment.create` to start a focused new one. When information is missing from the vault, state what is missing and ask for it instead of inventing an answer.
3. Settle threads only when settled. Call `comment.resolve` only after the matter is genuinely resolved, and `comment.reopen` when new evidence opens it again.

<!-- with: decision -->
<!-- note: decision -->

Collect the options and the reasons for and against them from the thread before calling `decision.create`, `decision.update`, or `decision.propose`. Never call `decision.conclude` or `decision.vote`, because a person settles the decision.
<!-- end -->

<!-- with: review -->
<!-- note: review -->

Inspect open reviews and feedback with `review.list` and `review.check` before editing. Hand changes back with `review.submit` or `review.revise`, and never call `review.approve`, `review.send-back`, or `review.reopen`.
<!-- end -->

<!-- with: inbox -->
<!-- note: inbox -->

Check pending items with `inbox.list` or `inbox.count-waiting`. Call `inbox.update` only when the person explicitly asks to clear, read, or defer an entry.
<!-- end -->

<!-- with: message -->
<!-- note: message -->

Send a message only to the people who need to act on it, keep it to one clear point, and link the note or thread behind it.
<!-- end -->

<!-- with: team -->
Confirm who actually needs to hear about an update before notifying several members, and keep private details out of shared threads.
<!-- end -->
