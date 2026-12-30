# Have a note approved

English | [简体中文](review.zh-CN.md)

An approval covers one version of a note. In a team, the review also records who was asked, who answered and whose turn it is. If you work alone, see [Review what an agent wrote](agent-notes.md).

## Ask for a review

Open a shared note and choose **Submit for review** from the command palette or the file menu. You or your agent can submit the note. A new review starts at **Needs review**. A private note cannot be submitted to the team.

The team command **Ask for a review** opens a dialog with fields for reviewers, a due date and a short message. Orbit checks the note’s `reviewer`, `reviewers`, `审阅人` and `核对人` properties and lists matching reviewers first. The list can be empty even when your team has members. Submitting a note does not save the reviewers, date or approval rule. Check **Reviewers** in the review dialog before you count on someone getting a reminder.

For reviews that already have reviewers, the rule determines when the note is approved:

- **One approval is enough**: one person can approve the current version. If that would settle another reviewer’s request for changes, Orbit tells you before you approve.
- **Everybody has to approve**: all reviewers must approve the same version. If one person approved an earlier version, that person needs to read the changes and approve again.
- **Sign-off seats**: whoever asks may name seats such as “Development, 1 person” and “Maintenance, 1 person”, each filled by chosen members, a group or the team’s maintainers. One approval fills one seat, also when its author could fill several; Orbit uses the largest possible matching, so two people fill two seats in either approval order. The round’s submitter, the person whose agent submitted it and agents fill no seat, and a member who has left the team fills no seat. A reviewer who gives the review back is no longer waited for in that round. Every seat shows who fills it and whom it waits for, and only people who can fill a waiting seat find the review in their Inbox. A changed text asks every seat again, and requesting changes begins the next round with the same seats. Earlier reviews keep the single-approval or everybody rule they were judged by, and `review.check` names the rule that applies.

## Answer as a reviewer

Open the note when the request reaches your Inbox. Read the current version, then use the line above the note. Open **More** for actions that are not on the line. Only a person can approve, request changes or reopen a review.

- Choose **Approve** to accept this version.
- Choose **Request changes**, explain why in **What should change?**, then press **Request changes** to send your explanation to the person who requested the review. A comment alone does not change the review state.

If two reviewers answer at the same time, a request for changes takes precedence over an approval. If you answer on two devices before they sync, Orbit keeps both answers and shows **Another device also decided**. Your answer for the current version takes precedence.

## Revise, and what a later change does

1. When the state is **Changes requested**, whoever asked gets the reason in the Inbox. After editing the note, choose **Mark revised**. The next round starts at **Revised, ready for re-review** and the reviewers who need to answer get a reminder.
2. If the text or properties change after approval, **Approved** becomes **Approved, changed since**. After 5 minutes without further edits, Orbit reminds reviewers whose approvals no longer apply. Choose **What changed** to compare versions, then **Approve again** or request changes.

Run **Reopen review** to start another round without editing the approved note. A **Withdrawn** review needs no further replies. Open **History** in the review dialog to see earlier rounds and answers.
