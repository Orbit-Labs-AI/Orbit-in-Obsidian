---
added: 2026-12-23
---

# Page reviews

English | [简体中文](reviews.zh-CN.md)

The members named in the property `Reviewer` approve a page or ask for changes. This page says what a review consists of, who can take which step, how devices agree, and to which page a review belongs. Behind each review stands a [decision](decisions.md) in which the reviewers vote. The [guide for members](../../../human/en-US/orbit-collab/decisions.md#review-a-page) explains what they see.

Source: `review-state.js`, `review-callout.js`, `review-replay.js` and `trajectory.js` in `Obsidian/orbit-core/collab`; `review.js` and `review-pages.js` in `Obsidian/orbit-collab-core`; `Obsidian/orbit-sync/src/access-guard.js`

## Records

| Record | Kept as | Written by |
| --- | --- | --- |
| Reviewers | The property `Reviewer` | Whoever may edit the page |
| Review line | A callout in the page | Identity, for the member who takes a step |
| Decision | `decision` with the options `approve` and `revise` | Whoever asks for the review or gives its first verdict |
| Verdict | `ballot` in this decision | The reviewer |

~~~markdown
> [!danger|orbit-review-6f1d3c0b-9a7e-4d2f-8c8b-1a0e9d7c6b5a] Agent 撰写 · 待 bob 审阅
~~~

| State | Callout | Text after `Agent 撰写 · ` | Next |
| --- | --- | --- | --- |
| `pending` | `danger` | `待 bob 审阅` | `approved`, `changes-requested` |
| `changes-requested` | `warning` | `bob 要求修改` | `revised`, `approved` |
| `revised` | `info` | `已修改，待 bob 复审` | `approved`, `changes-requested` |
| `approved` | `success` | `bob 已审阅通过` | `pending` |

1. A page is under review when `Reviewer` names a member and the page holds a review line. A request adds the line when it is missing. Without an ID in the line the review has no decision yet.
2. The state comes from the decision. The line only shows it: a colour changed by hand approves nothing. Only while a review has no decision do the views take the colour as its state. If the line is green then, `check` answers `incomplete`.
3. A line with an ID counts anywhere at the top level of the page, one without an ID only in the first 20 lines of the text. The first one counts.
4. These texts are always Chinese.

## Seats and the rule that judges a review

1. A review without seats is judged by the single-approval or everybody rule it holds and reports that rule (`flat-one`, `flat-every`, or `legacy-single-verdict` for an old single approval). An old single approval is never read as if every seat had signed.
2. A request may name seats: each has an ID, a role, a required head count and who may fill it (listed members, a group or the team's maintainers). With seats, the review reports `seats-v1` and each seat's filled people and waiting people.
3. The pure matching function (`matchSeats` in `src/contracts/review.ts`) fills seat places from distinct approvals; one approval fills at most one place, so a member qualified for several seats still fills one. Every seat is filled when the largest matching fills all places.
4. The round's submitter, the person whose agent submitted it and any agent fill no seat. A member who has left is not waited for and cannot approve. An approval belongs to the version of the text it was given for; changing the text asks every waiting seat again, and requesting changes begins the next round with the same seats.
5. Each seat says who fills it and whom it waits for. Only people whose approval can fill a waiting seat find the review in their Inbox.

## Steps

| Step | Who can take it |
| --- | --- |
| **Approve**, **Request changes** | The reviewers, also when they may not edit the page |
| **Mark revised** | The members in `Author`. If it names only an agent: the member who asked for the review, or everybody who may edit the page while nobody is known |
| Asking for a review, **Reopen review** | The reviewers, the members in `Author`, everybody who may edit the page, and the member who asked before if `Author` names only an agent |

1. On a protected page, and while the rules are still loading, no step is possible.
2. A step applies to the state that the member saw. If that has changed, or an open pane holds text of the page that is not saved yet, nothing is written. A step belongs to the account that took it: if another one is signed in before it is finished, nothing more is written.
3. For a verdict Orbit writes the ballot, closes the decision with it, and then changes the line.
4. If the page cannot be written at that moment, the verdict counts all the same (`bannerPending`), and nobody has to vote again. Orbit corrects the line later on the device of the same member, but never replaces a line that somebody has changed.
5. A new round begins with a reported revision, with a reopened review, and with an approval that follows a request for changes. A verdict counts only in its round.
6. The voters of a decision do not change. The first verdict of a reviewer who was named later therefore gets a new decision, which goes on in the same round.
7. A request while a review is under way changes nothing.

## Several devices

1. A step counts after another when its record knows of it, whatever the clocks say.
2. Of two verdicts that did not know of each other, the request for changes stands. The next step of anybody who can take one settles it.
3. An approval counts only with the approving ballot of a reviewer in that round.
4. If another field of the decision is in conflict, only its owner or an admin can take the next step.
5. While a device cannot read a verdict, it shows the state in which the round began and offers no step.
6. Orbit Sync sends the line of a step also for a member who may not edit the page, if nothing else has changed. When two verdicts meet in a merge, it keeps the line of the one that stands.

## Which page a review belongs to

1. A review belongs to the page that had the name in its decision when it began, and goes with this page when it is renamed.
2. A copy has no review, even if it shows the green line. The same holds for another page at the old name, and for the new version of an approved page that was deleted. They wait in round 1, and the first request or verdict gives them a decision of their own.
3. An approval ends when the page is deleted, unless somebody puts the same text back at its place, however late. If a merge keeps the page all the same, the approval is still shown, but `check` refuses with `CONFLICT` until the page is approved again.
4. A review without an approval goes on when its page is deleted: with the only page that has got its line since then, whatever its name, otherwise with the page that is written again at the last name. From then on the review belongs to the new page. Under another name the first verdict makes a decision of its own, which keeps the round and the member who asked.
5. An approved page that lost its line and got a new one without an ID waits again. The next request, verdict or `ensureDecision` opens the next round before it writes its line, so a step that breaks off leaves the page waiting.
6. While the history of the pages has not been read, the answer is only a guess, and no approval is confirmed. If another page may be meant, a request or a verdict waits for the history or is refused.
7. When one commit renames a page and puts another one made from it at the old name, the review stays with the page that kept more of the text that was read. If that is not clear, an approval belongs to neither. In Git, an approved page that was changed a little and copied in one commit looks the same, so it needs a new review too.
8. What came first is told by the order of the commits, not by a clock.

## Agents

1. An agent never gives a verdict: no request does that. It can ask for a review and report a revision, with the rights of the member who runs it.
2. That member then counts as the one who asked.

## Errors

| The member reads | When |
| --- | --- |
| **This review changed. Review the page again before choosing.** | Steps, rule 2 |
| **Ask {owners} or one of this page's reviewers to request a review; the page was not changed.** | A request without the right to it |
| **Your review was recorded. Orbit will retry updating the banner without replacing your edits.** | Steps, rule 4 |
| **One verdict cannot be read on this device; the review waits for it.** | Several devices, rule 5 |
| **The review could not be verified. Try again when Orbit Identity is ready.** | `check` cannot answer, or a step may belong to another page: `NOT_READY` |
| **Orbit cannot tell whether this is still the page that was approved, because its history says that it was deleted. Request the review again.** | `check` on a page that a merge kept: `CONFLICT` |

## Interface

| Name | Gives |
| --- | --- |
| `reviews.check(path)` | `state` (`none` without a review), `decisionId`, `round`, `incomplete` and `conflicted`. Whoever relies on an approval, such as Orbit Projects before it publishes, waits for this |
| `reviews.get(path)`, `reviews.list()` | What is known at this moment, for views; `loading` while the page is being read |
| `reviews.transition(path, to, { expected })`, `reviews.request(path)`, `reviews.ensureDecision(path)` | A step; a request; the decision for a review under way |
| `reviews.endOf(id)` | The deletion of the page with which the review ended: `path`, `at`, `by` and `commit`; `null` while the review goes on |
| `reviews.owns(path, id)`, `reviews.pageOf(id)` | Whether a decision belongs to a page, `null` for a guess; the page with its line |
| `reviews.timeline(path)`, `openTrajectory(app, path)` | The history from Git, verdicts and comments; the dialog **Review trajectory** |
| `review.list`, `review.request`, `review.revised`, `review.timeline` | The [requests](../agent-bridge-reference.md) of agents |

`orbit-reviews:changed` names the page, or no page when any may have changed.

## Older builds

- Pages from before 0.1.0-dev.17 can keep their review in the properties `origin`, `orbit_reviewers`, `status`, `orbit_review`, `orbit_review_round` and `orbit_review_decision`. There the properties give the state, and each step changes them with the line.
- Up to 0.1.0-dev.22 a copy shows the approval of the original, only the first line of the text counts as the review line, and of two verdicts the one with the later time wins.
