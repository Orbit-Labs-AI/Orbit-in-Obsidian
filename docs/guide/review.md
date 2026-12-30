# Have a note approved

English | [简体中文](review.zh-CN.md)

Open a shared note and choose **Ask for a review**. Name the people who should read it or specify the roles that need to sign off. An approval covers one version. Private notes can’t be submitted to the team.

## Ask for a review

Your agent can also submit a review with names or seats. The requester can’t approve their own request. Reviewers don’t need permission to edit the note.

1. Under **Reviewers**, press **Add** and select one or more people. **Suggested by note** lists matches from the `reviewer`, `reviewers`, `审阅人` and `核对人` properties first. For sign-off by role, press **Add a seat**. Name the seat and choose who can fill it. No separate list of reviewers is needed.
2. For two or more named reviewers, set **How many have to approve**. With **One approval is enough**, Orbit warns before your approval settles another reviewer’s request for changes. With **Everybody has to approve**, all must approve the same version. If a maintainer now requires everyone under **Required approvals**, that overrides a saved one-approval rule, even for an earlier review.
3. Fill in **By when (optional)** and **One sentence (optional)** if needed. Submit to start the round at **Needs review**.

With seats, Orbit checks the seats instead of the named-reviewer rule. For each seat choose people, a group or the maintainers. Each approval fills one seat. If Lin can sign for either Development or Maintenance and Chen only for Development, Chen fills Development and Lin fills Maintenance even if Lin approved first.

Agents, anyone who submitted or requested the review in this or an earlier round, people whose agents submitted it and former members can’t fill seats. Each seat shows who approved and who can still sign. Only people eligible for an open seat get an approval reminder.

Only the requester or a maintainer can use **Change reviewers** to adjust the plan or deadline. You can’t remove someone who’s answered or reset seats after a reply in the same round.

## Answer as a reviewer

Open the request in the inbox and [approve or request changes](agent-notes.md#approve-it-or-send-it-back) after reading the note. If only **Approve** is visible on the review row, open **More** to find **Request changes** or **Give back**. A comment alone doesn’t change the review status. Only a person can decide or reopen a review.

- If you can’t review it, choose **Give back**. You can explain why or suggest someone else. Orbit notifies the requester and stops waiting for you until asked again. This neither starts another round nor retracts a decision.
- If two reviewers answer concurrently, a request for changes takes priority over approval. If you answer on two devices, Orbit keeps both answers and gives priority to the current version.

## Revise, and what a later change does

**Changes requested** sends the reason to the requester’s inbox without starting a new round. After editing, choose **Mark revised**. The next round starts at **Revised, ready for re-review** with the same seats. Orbit reminds those who need to respond.

If a [later edit invalidates approval](agent-notes.md#when-it-was-changed-afterwards), every seat needs a fresh approval. After 5 minutes without further edits, affected reviewers get a reminder. Choose **What changed** to compare versions. A **Withdrawn** review needs no more replies.
