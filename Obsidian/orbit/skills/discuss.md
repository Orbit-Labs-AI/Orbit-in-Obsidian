---
name: discuss
description: Take part in a discussion: read a thread or a topic, answer, ask, prepare a decision or a review, tell several people.
needs: [comment]
---

# Take part in a discussion

English | [简体中文](discuss.zh-CN.md)

<!-- note: comment -->

1. Read to the end before you write. Find the thread with `comment.list`, then read every reply and every passage it points to with `comment.get`. Never answer from a title or a preview.
2. Keep one point per comment. Answer inside the thread with `comment.reply`; start a thread of its own with `comment.create` when the point is new. If the vault lacks the information, say what is missing and ask for it instead of inventing an answer.
3. Close a thread only when the matter is settled. Call `comment.resolve` once it is, and `comment.reopen` when new facts open it again.

<!-- with: decision -->
<!-- note: decision -->

Take the options and the reasons for and against each from the thread before you call `decision.create`, `decision.update` or `decision.propose`. Never call `decision.conclude` or `decision.vote`: a person settles the decision.
<!-- end -->

<!-- with: review -->
<!-- note: review -->

Look at the open reviews and the requested changes with `review.list` and `review.check` before you edit. Hand the result back with `review.submit` or `review.revise`; never call `review.approve`, `review.send-back` or `review.reopen`.
<!-- end -->

<!-- with: inbox -->
<!-- note: inbox -->

See what is waiting with `inbox.list` or `inbox.count-waiting`. Call `inbox.update` only when the person asks you to put an entry away, mark it as read or defer it.
<!-- end -->

<!-- with: message -->
<!-- note: message -->

Send a message only to the people who have to act on it, make one point per message, and link the note or the thread behind it.
<!-- end -->

<!-- with: team -->
Check who really needs to know before you tell several members, and keep private details out of shared threads.
<!-- end -->
