---
name: discuss
description: Read or respond to a discussion, prepare a decision or submit a note for review. Do not vote or settle matters for a person.
needs: [comment]
---

# Take part in a discussion

English | [简体中文](discuss.zh-CN.md)

<!-- note: comment -->

1. Find the thread with `comment.list` `{"on":["Plan.md"]}`. Read `comment.get` `{"thread":"thread:1"}` for every passage and reply. For both calls, pass `more` as `after` until the end. On `stale`, start over. Flag missing, deleted or conflicting replies; do not infer consensus from snippets or silence.
2. Reply to one point with `comment.reply` `{"thread":"thread:1","text":"…"}` and the thread revision in the step’s `expect`. A reply reopens a resolved thread. For a new point, use `comment.create` `{"on":{"item":"file:1"},"text":"…"}`. Ask for missing facts. On `private`, `taken` or a mismatched target, stop and check the destination.
3. Use `comment.resolve` `{"thread":"thread:1"}` only after the matter is settled. Reread unseen replies first. Use `comment.reopen` `{"thread":"thread:1"}` when new facts require another look.

<!-- with: decision -->
<!-- note: decision -->

For a new question, collect the options and arguments, then use `decision.create` `{"question":"…","options":[{"words":"A"},{"words":"B"}]}`. For an existing one, read `decision.get` `{"decision":"decision:1"}` first. For an agreed edit use `decision.update` `{"decision":"decision:1","set":{"background":"…"}}`. Stop on duplicate choices, competing versions or a settled question.
For a private suggestion use `decision.propose` `{"decision":"decision:1","wording":"…","review":"…","words":"…","reason":"…"}`. Copy `wording` and put `revision` in `review`. For listed choices use their IDs in `outcome` instead of free text. On `reworded` or `changed` read again. A proposal neither settles the question nor changes tasks. Only a person may vote or decide.
<!-- end -->

<!-- with: review -->
Read `review.list` `{"waitingOnly":true}` and `review.check` `{"path":"Plan.md"}` before editing. Verify the round, reason and version. For a first review use `review.submit` `{"path":"Plan.md"}`. After a request for changes, address the reason before `review.revise` `{"path":"Plan.md"}`. On `no-target` or `not-sent-back`, recheck the target or state. Only a person can approve, send back or reopen a review.
<!-- end -->

<!-- with: inbox -->
<!-- note: inbox -->

Read `inbox.count-waiting` `{}` for the count or `inbox.list` `{}` for entries. Only on request use `inbox.update` `{"entries":[{"entry":"…","round":"…"}],"set":{"read":true}}`. Copy the entry and round. Choose one action: `read`, `away` or `until` to snooze for at most 30 days. Keep private and shared batches separate. On `wrong-time` check the requested time; on `changed` reload the list.
<!-- end -->

<!-- with: message -->
For a requested handover send one point with `message.create` `{"text":"…","notes":["Plan.md"]}`. Without `to` it goes to the person you serve. Name only necessary recipients and link only sources they may see.
<!-- end -->

<!-- with: team -->
Keep private facts out of shared threads. Check the audience before addressing several members.
<!-- end -->
