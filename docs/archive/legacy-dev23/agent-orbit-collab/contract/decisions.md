---
added: 2026-12-23
---

# Decisions and votes

English | [简体中文](decisions.zh-CN.md)

A decision is a question with options that members vote on. This page says which votes count, when a vote ends and with what result, who breaks a tie, what its owner can change, and what becomes of it when its page is deleted. No device announces a result: every device computes it from the same records. The [journal](journal.md) says how these records are written, archived and deleted, the page on [reviews](reviews.md) what differs for a page review, the page [rights](rights.md) who is an admin. The [guide for members](../../../human/en-US/orbit-collab/decisions.md) explains what they see.

Source: `decisions-tally.js`, `core-constants.js`, `placement.js`, `vote-status.js` and `notification-links.js` in `Obsidian/orbit-core/collab`; `Obsidian/orbit-decisions/src`; `Obsidian/orbit-identity/src/team-admin.js`

## Records

| Record | Kept as | Written by |
| --- | --- | --- |
| Decision | `decision` in the journal | Its owner, or an admin in the owner's name |
| Ballot | `ballot` in the journal, one for each member | The voter alone |
| Choice in a tie | Flag `tiebreak` | The tie-breaker |
| Longer voting time | Flag `extension` | The first member who votes in it |
| Tie-breaker, decision format | `team.json`, the place `team` | See [Decision format](#decision-format) |
| Reference note | `<uuid>.md` in the place `decisions` | Decisions, when a decision is made outside a page |
| Where votes stand | `orbit-decisions-homes` in the local storage, at most 5,000 pages | Each device for itself |

A ballot holds `choices` (IDs of options, or `other`), `otherText` and `withdrawn`. It is not secret: every member can see who chose what. A decision holds:

| Field | Value |
| --- | --- |
| `title` | The question, 1 to 300 characters |
| `options` | 2 to 20 options `{ id, label }`; a label has at most 200 characters |
| `mode` | `single` or `multiple` |
| `allowOther` | `true` when a voter may write an answer of their own, called **Other** |
| `eligible` | The logins that may vote; an empty list means everybody |
| `quorum` | How many must vote, at most as many as may vote; 0 for no minimum |
| `closesAt` | The deadline, or `""` for none |
| `status` | `draft`, `open` or `closed` |
| `outcome` | The result that the owner recorded: the ID of an option, `other` or `""` |
| `rationale` | The context of the question, or the reason for the result |
| `taskId`, `links` | One task; at most 50 links to tasks, pages and decisions |
| `priority`, `permission`, `editors` | The priority; who may comment |

The first 7 are the definition of the vote.

## Decision format

```json
{
  "schema": 1,
  "tieBreaker": "alice",
  "decisionFormat": 2,
  "decisionFormatBy": "alice", "decisionFormatAt": "2026-12-23T08:00:00.000Z",
  "changedBy": "alice", "changedAt": "2026-12-23T08:00:00.000Z"
}
```

1. The format says what the team's devices may write. In format 1, the default, the definition of a vote stays as it was created.
2. Format 2 also allows a changed definition, `links`, longer voting times, and the choice of a tie-breaker in somebody else's vote. Devices read these whatever the format is, except for some [older builds](#older-builds).
3. Only the tie-breaker changes these settings; while there is none, every member may. This is an agreement, not a lock: whoever can write to the vault can change the file.
4. Every device records its `build` and the highest `decisionFormat` it reads in the place `devices`. Switching to format 2 is refused while a member has no device that reads it, unless `force: true` is given. It is always refused while Orbit knows no members or the journal has diagnostics. There is no way back to format 1.
5. While the file is missing or not valid, format 1 applies, with the tie-breaker that this device read last.

## Which ballots count

1. A ballot counts as it stood when voting ended. Its own time decides, not when it arrives. If its voter changed it later, the earlier answer counts and `late` shows the change. When the vote opens again, the latest answer counts.
2. A withdrawn ballot and one with a conflict do not count.
3. A void ballot does not count either, but it is shown with the first reason that fits: its voter may not vote any more, it was cast after the end, its option was removed, **Other** is no longer allowed, or it names several options in a single choice.
4. After a change of the question, the options, the mode or **Other**, older ballots that still fit go on counting. They are marked `preEdit`, and their voters are asked to check them.
5. While a device cannot read a ballot (see [Files that do not count](journal.md#files-that-do-not-count)), the vote has no result there, unless its owner has recorded one.

## The result

1. In a single choice the option with the most votes wins. If several have the most, the vote is tied.
2. In a multiple choice the counts are the result. It has no winner and no tie.
3. With no ballot, or fewer than the quorum, there is no result.
4. **Other** counts as one option while all its written answers are the same; extra spaces make no difference, letter case does. If the answers differ and **Other** leads, alone or level with an option, the votes give no result and the owner chooses one.

## When a vote ends

1. A vote ends at its deadline, or earlier when its owner ends it. Without a deadline only its owner can end it.
2. In format 1 it ends at `closesAt`, also when nobody or too few have voted.
3. In format 2 a count of 2 minutes follows `closesAt`, in which ballots from other devices can arrive but nobody can vote. If nobody or too few had voted by the deadline, voting runs on for 3 days, counted from the deadline. The same happens at the end of these 3 days, at most 3 times in all.
4. The first ballot in such a longer time also writes the flag `extension`. From then on an older ballot that arrives late cannot end the vote at an earlier deadline.
5. If the options, the mode, **Other**, the voters or the quorum change in a longer time and the ballots are now enough, voting ends at the time of that change. A new deadline starts the 3 times anew.
6. While a ballot cannot be read, no further time starts on that device.
7. When a deadline passes, no device writes anything. Open views draw again at that moment, or within 15 minutes after the computer has woken up.

| `phase` | When | The member reads |
| --- | --- | --- |
| `draft` | Voting has not started | **Draft** |
| `voting` | Members can vote | **Voting** |
| `voting` with `counting` | The 2 minutes after a deadline in format 2 | **Counting** |
| `ended` | It ended at its deadline; `decidedBy` is `votes` or `tiebreak` when there is a result | **Closed** |
| `closed` | Its owner ended it; the recorded `outcome` holds | **Closed** |

A vote that has `ended` without a result says in `waiting` what is missing: `tiebreak` in a tie, `owner` without enough votes or when **Other** leads, `held` for a ballot that cannot be read. A decision with a [conflict](#changes-on-two-devices) has no count, and members read **Conflict**.

## Ties

1. The team's tie-breaker decides; if the team has none, the owner of the vote does.
2. After a deadline the choice is possible once 2 minutes have passed, in both formats.
3. An owner who decides closes the vote with the chosen option. In format 1 a tie-breaker who is an admin does the same in the owner's name; one who is no admin cannot decide other members' ties. In format 2 the tie-breaker writes the flag `tiebreak`, and the vote itself stays as it is.
4. The flag counts if the present tie-breaker wrote it after voting ended, after the vote was last opened and its definition last changed, and for an option that was tied at that time. The latest such flag counts. When the team names another tie-breaker, the choices of the former one stop counting.

## What the owner can do

An admin can do the same with other members' decisions. For the decision behind a page review only rules 9 and 11 hold, without the context; everything else happens on [its page](reviews.md).

1. **End voting** records the winner in `outcome`; a multiple choice closes without one. It is refused without a ballot and below the quorum.
2. In a tie an owner who decides ties chooses one of the tied options. If somebody else decides, format 1 refuses; format 2 stops voting at once, and the tie waits for that member.
3. Right before the end is written it is planned again. If ballots have arrived that change the result, nothing is written.
4. The end is dated after every ballot that it counts, also when the clock of the device is behind. A ballot dated more than 1 day ahead would fall out of the count, so the vote then stays open with a warning.
5. The first end holds. Recording a result again lets in no further ballot; only reopening does.
6. **Reopen voting** clears `outcome`. In format 2 a vote whose deadline has passed needs a new one. In format 1 it reopens only if its owner had closed it, and takes no ballots after its deadline.
7. A draft cannot start after its deadline. In format 2 the owner chooses a new one; in format 1 a new decision is needed.
8. In format 2 the definition of a draft or of a vote that its owner has not closed can change. An option keeps its ID and its votes, also with other words. A new option gets an ID that the decision never had. Before saving, the dialog names the voters whose ballots become void.
9. The context, priority, permission and task can change in both formats, unless the decision is archived.
10. A result never changes the linked task by itself. **Apply to task** does it after a confirmation.
11. An archived decision has to be unarchived before anybody can change or delete it.

## Links

1. In format 2 a decision links tasks and pages (`relation` is `link`) and other decisions (`supersedes`, `follows` or `related`), each target once. In both formats `taskId` holds one task.
2. The linked decision shows the link from its side, as **Superseded by**, **Follow-up** or **Related**.
3. A link to a page holds its path and means the page that had this path when it was linked. Views and requests follow this page when it moves, also when another page has the path now. The stored path changes only with the owner's next change, and only when the history of moves is up to date and shows one destination.
4. The next page of a name can be linked beside the page that had the name before. Each keeps its link when the other one moves on, is deleted or is taken out.

## Casting a ballot

1. A ballot is meant for the text on the screen. If the question, the options, the mode or **Other** has changed when it is written, nothing is saved, and the voter sees the new text. A change that has not reached the device cannot be noticed.
2. A single choice is saved with the click. Several choices are saved 1.5 seconds after the last click, or when the voter leaves the ballot. A written answer goes out only with **Save answer**.
3. If saving fails, a single choice goes back to the saved ballot. Several choices stay ticked, with **Save again**.
4. A newer ballot from the voter's other device is never replaced unseen: it takes the place of ticks that were not saved, and a written answer stays on the screen beside it.
5. If two devices of a voter saved different answers without knowing of each other, the ballot has a conflict until the voter confirms one.

## Unsaved words

What somebody typed into a vote or a new decision and did not save belongs to that account, in memory only.

1. **Save** writes what stood there when it was pressed. What is typed after that waits for the next time.
2. A field in which nobody typed follows changes from elsewhere. If both changed, the member sees both versions, and saving waits for a choice.
3. The words survive another language, another window and a restart of Orbit Identity. Another account neither sees nor sends them.
4. For 10 seconds after closing, **Undo** can bring them back, only for the account that wrote them. If another account is signed in by then, the offer stays until the author is back.
5. As long as there are any, `hasUnsavedWork()` answers `true` and an update of the plugin waits.

## Changes on two devices

1. When two devices change the same field of a decision differently, nobody can vote on it or change it until that is settled. The same happens when the recorded result is no longer an option.
2. The owner or an admin chooses one saved version for each field; the newest is chosen first. For the status, the result and the deadline the votes propose a value.
3. Options that two devices added get their ID from their words, so equal words are one option. If an earlier build gave two different options the same ID, both get new ones and their votes are void.
4. A conflict in the status or result of a page review is settled by the next step on its page.

## The block in a page

~~~markdown
```orbit-decision
{"id":"6f1d3c0b-9a7e-4d2f-8c8b-1a0e9d7c6b5a"}
```
~~~

1. The page holds only this reference. It works at the top level, in a list item, and in a quote or callout. In a comment or in another code block it is plain text.
2. Orbit never puts a vote into front matter, a code block or a comment.
3. A member can put a vote into a page that the folder rules or the page's permission do not let them edit. Orbit Sync sends such a change when it only adds or removes the member's own votes, each with at most one line of `@` names above it. A protected page takes none, and turning a list into a vote needs the right to edit.
4. In an archived page the block shows only the title.

## When its page is deleted

1. A decision is then archived, and it comes back with the page. Nothing is written: each device finds out by itself from Git. A vote for which somebody chose **Keep** when the page was deleted stays open on every device. After a start no vote counts as archived in this way until the device has read these choices.
2. This holds when the decision has no reference note and none of the pages with its block is left. A moved or archived page is still there and counts with its present text. A deleted page counts with the text it had when it was deleted.
3. A copy that was deleted before its first commit leaves no trace in Git. It stops counting once the device has read its pages after the start; until then the vote stays open. It also stays open while Git still has a page of it that this device lacks, as in the middle of a pull that renames the page.
4. Each device remembers where the blocks stand, and reads the last text of a deleted page once from Git. If that fails, what the device remembers holds, and it tries again at the next start.
5. The decision of a page review follows [its page](reviews.md#which-page-a-review-belongs-to).
6. Such a decision is in no open list, to-do or banner. Nobody can vote on it, change, unarchive or delete it, or comment on it.

## Agents

1. An agent never votes. No request casts, changes or withdraws a ballot.
2. With all other requests an agent acts for the member who runs it, with that member's rights. A result (`decision.conclude`, `decision.end` with `choice`) and a choice in a tie (`decision.tiebreak`) are for the member to decide: an agent sends them only when asked.
3. `decision.conclude` records any option as the result, whatever the votes say.

## Errors

A request of an agent gives the word in the second column as `detail`.

| The member reads | `detail` | When |
| --- | --- | --- |
| **No votes yet**, **Quorum not reached** | `empty`, `below-quorum` | What the owner can do, rule 1 |
| **Tied: {name} decides** | `tie` | What the owner can do, rule 2 |
| **The votes changed while you chose. Review them and end the vote again.** | `stale` | What the owner can do, rule 3 |
| **Voting stays open because the closing time would change which ballots count. Check the device clocks and try again.** | `stale` | What the owner can do, rule 4 |
| **Voting stopped less than two minutes ago, and a vote cast on another device may still arrive. Break the tie from {time}.** | `running` | Ties, rule 2 |
| **The deadline has passed and the votes are being counted until {time}; then they decide the result.** | `counting` | When a vote ends, rule 3 |
| **Decision editing is not switched on for this team yet.** | `format` | A step that needs format 2 |
| **The vote changed, so nothing was submitted; review the question and options before voting again.** | None: agents do not vote | Casting a ballot, rule 1 |
| **One vote cannot be read on this device; the result waits for it.** | `held` | Which ballots count, rule 5 |
| **The page with this decision was deleted, so the decision is read-only. Restore the page first.** | `archived` | When its page is deleted, rule 6 |

## Interface

| Name | Gives |
| --- | --- |
| `decisionState(record, ballots, { team, now, heldBallots })` | The state of a vote: `phase`, `deadline`, `counting`, `extensions`, `tally`, `result`, `outcome`, `decidedBy`, `waiting` |
| `voteOf(api, record, { now, patch, ballot })` | The same from Identity's records, also as it would be after a change |
| `voteWakeAt(state)`, `voteWakeDelay(state, now)` | When the state changes next; how long a timer may wait |
| `voteStatus`, `voteNote`, `heldNote` | The words that every view shows for a state |
| `openDecisionHistory(app, id)` | **Change history**: every change, ballot and comment with its author, and without one the longer times and the end that follow from the rules |
| `openDecision`, `mountDecisionDetail`, `create`, `proposeFromTask` | The dialog; the same inside another view; the form; the form for a task, with the saved decision or `null` |
| `vote(id, choices, { shown })` | A ballot from another view; `shown` is `values` of the decision at the time the button was drawn |
| `locate`, `placements`, `documentBound` | A page with the block; all known places; the deletion that archived the decision |
| `tiebreak`, `setTeam`, `readiness` | Of Identity: the flag for a tie; the team settings; who has a device for format 2 |
| `decision.query`, `decision.get` | Decisions with their state |
| `decision.create`, `decision.propose` | A vote, on a page if wanted; a draft |
| `decision.edit`, `decision.link`, `decision.end`, `decision.tiebreak`, `decision.open`, `decision.conclude`, `decision.apply`, `decision.delete` | The steps of the owner and the tie-breaker |
| `team.get`, `team.set` | The team settings |

`orbit-collab:changed` names a decision also when a page with its block comes or goes, and `orbit-team:changed` tells of new team settings. The requests are described in the [bridge reference](../agent-bridge-reference.md).

## Older builds

- Up to 0.1.0-dev.22 a vote cast after the owner had ended voting still counts, and a ballot changed after a deadline counts not at all. The numbers can differ until every device is updated.
- Up to 0.1.0-dev.19 **Other** counts in format 1 as one option, also when its answers differ.
- Builds before 0.1.0-dev.8 do not know the flag `extension` and stop writing when they meet one.
- In format 2 the builds of 0.0 lengthen a vote without limit and without a count, and let **Other** win with different answers.
