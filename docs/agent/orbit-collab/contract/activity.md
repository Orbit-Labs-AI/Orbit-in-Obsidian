---
added: 2026-12-23
---

# Team activity and statistics

English | [简体中文](activity.zh-CN.md)

What Orbit Notify reads out of the vault's Git history: the activity rows of its inbox, the page **Team activity**, and the statistics. What happens to a row afterwards, such as banners, folding and read marks, stands on the page [notifications](notifications.md). The [guide for members](../../../human/en-US/orbit-collab/activity.md) explains what they see.

Source: `feed.js`, `team-feed.js`, `bulletin.js` and `stats-*.js` in `Obsidian/orbit-notify/src`; `Obsidian/orbit-core/collab/activity.js`, `Obsidian/orbit-core/stats/stats.js`

## Records

| Record | Place | Written by | Goes |
| --- | --- | --- | --- |
| Read position, and the last 300 finished changes | `cursors.json` and `state.json` in `delivery/<device>`, in the folder of Orbit Notify | The feed | Never by itself |
| Start of the account's feed | Account state, `feed:readBefore` | The account's first device | Never |
| Commits at which a row was read | Account state, `r:head:<change>:<commit>` | The device on which it was read | After 30 days |
| Last visit | Account state, `visit:head` and `visit:at` | The device on which the member looked | Never |
| Filters and the layout of the statistics | Local storage, `bulletin` in `orbit-notify-device` | The page | Never by itself |
| Counted days | `stats-cache/days-v1.json`, in the folder of Orbit Notify | The statistics | After 400 days |

A counted day:

```json
{
  "day": "2026-12-17", "key": "2:6f1d3c0b9a7e5d2f4c8b1a0e9d7c6b5a4f3e2d1c", "commits": 2,
  "series": { "alice": {
    "commits": 2, "files": 0, "hours": [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    "pages": { "Notes/Plan.md": [120, 4, 0, 0, 0, 0, 0, 0, 265] },
    "terms": [["budget", 1, 0, "1k33zid4m0oht"]],
    "mentions": [["Notes/Plan.md", "#81b637d8fcd2c6da", 1, 0, 0]]
  } }
}
```

- `key` is the number of the day's commits and the newest of them. A day is counted again when its key changes or the member refreshes; until then the record keeps what was true when it was counted.
- `pages` holds the words added and removed by typed, small, bulk and assisted changes, in this order, and then the sum of the flags: 1 created, 2 deleted, 4 only properties changed, 8 typed, 16 small, 32 bulk, 64 assisted, 128 an agent's page, 256 checked for that.
- `terms` holds a word, the number of its pages, 1 if the name of a page has it, and the keys of the pages. `mentions` holds the page, a digest of the name after the `@`, and how often it stood in typed, small and other text.

## What the feed reads

1. The feed reads the commits that this device's HEAD reaches, without merge commits. Orbit Notify never writes to Git and never fetches, so what has not been pulled does not exist for it.
2. The author of a commit is the login in its GitHub noreply address, read through `.mailmap`. Any other address is an unknown sender, shown as **Someone**. The reader's own commits give no rows.
3. Each device keeps a read position for each account: everything before it is done. A run saves its rows first and moves the position afterwards, so a run that is cut off is repeated and loses nothing.
4. A device without a position reads the last 30 days, without banners. What happened before the account's first start counts as read on all its devices.
5. When the position is no longer in the repository, or shares no commit with HEAD, the history was replaced. The inbox says so once, and the feed goes on from HEAD.
6. It reads the Markdown pages in Identity's scope and the new events of the journal. Archived, hidden and private paths, the store and personal boards are left out. In a member's task page only the tasks count.
7. It runs after a start, once Identity knows the members and its scope; after each move of HEAD that brings pages or events of others; and every 15 seconds while something waits. It analyses changes only once Identity has read which page had which name, and waits for that for 10 minutes at most.

## How an edit becomes one row

1. A change is one author's work on one page: the commits whose `Orbit-Editing` trailer names the same editing session for it, which is typing under one heading without a break of 2 minutes. Without that trailer it is commits less than 5 minutes apart. A rename continues the change.
2. A change is read as one difference, from the text before its first commit to the text after its last. What was written and taken back in between leaves nothing.
3. When others wrote on the page meanwhile, Git's blame says whose line is whose. A row holds the lines of one author.
4. These are no edits: front matter, white space, Orbit's marks such as `^orbit-…`, link destinations, and a new page as a whole.
5. An unread row takes in the author's next change of the same page when that began less than 24 hours after the row's last commit, also when somebody renamed the page in between. It keeps its ID and raises no second banner. The page is compared with itself, under the name that it had in the commit where the row begins. When the page is back at its old text, the row goes. A new page that has the name of a renamed one is another page. When Identity could not read the names for 10 minutes, a change that goes on stays in its row, and each other change keeps a row of its own.
6. Once the row has been read, the next text starts a new one. It shows the difference from the commit that the reader saw, on whichever device that was.
7. A commit that changes the text of more than 20 pages does not wait and gives one row with their number. Mentions and assignments in it keep their own rows.
8. A row's ID is a SHA-256 of the reader and what the row is about, so all devices of an account find the same rows. For a mention that is the page's path, the text of the line and which of the equal lines it is. If the page took its name from another page that had moved away, the commit in which it did so is part of the ID: the next weekly report that asks in the same words has a mention of its own, unread and with a banner. A mention of this page that the inbox already holds without that commit in its ID, from an older build or from a time when Identity could not read the names, keeps its ID and is not announced again.
9. A mention is announced once; moving or correcting its line announces nothing. A line less than 80 % like every removed line with a mention is new, unless the page says `orbit_notify_rewrites: false`: then only a higher number of mentions counts.
10. A row says `agent: true` when the page is an agent's, or when a commit of the sender behind it has an `Assisted-by` trailer.

| Kind | Reason | The reader gets it for |
| --- | --- | --- |
| `mention` | `mention`, `mention-all`, `decision-request` | A line on a page that names the reader, or everybody; with a tag such as `#decision` it asks for a decision |
| `assignment` | `assigned-page`, `assigned-task` | A page whose `orbit_assignees` now names the reader, or such a task in a member's task page |
| `edit` | `edited-your-text` | Lines of the reader that were replaced or deleted. A deletion alone counts only when the reader did not write on the page during the change |
| `edit` | `edited-your-page` | Lines added or replaced on a page with the reader in `Author` or `Owner` |
| `summary` | `bulk-change` | Rule 7, when one of the pages concerns the reader |
| `comment` | `comment-mention`, `comment-mention-all` | A comment that names the reader, or everybody, also when the name was added later |
| `comment` | `replied-to-you` | A reply to the reader's comment |
| `comment` | `commented-your-text`, `commented-your-document` | A new thread on lines that the reader wrote, or on a page with the reader in `Author` or `Owner` |
| `comment` | `commented-your-task`, `commented-your-decision` | A comment on a task that the reader owns, is assigned to or is in `waiting` for, or on a decision that the reader owns |
| `comment` | `replied-in-thread` | A comment in a thread that the reader started or wrote in before |
| `decision` | `decision-result`, `decision-edited` | A result, when the reader may vote or has voted; a new title, option, mode or “Other” in an open vote, when the reader may vote |
| `task` | `completed-your-task` | A task of the reader that somebody else completed |

A comment gives at most one row, for the first reason that fits. Hidden and deleted records give none, and neither do votes, reactions and member cards.

## What waits, and for how long

| What | Waits |
| --- | --- |
| An edit with an editing session | Until 1 minute after its last commit reached this device |
| An edit without one | Until 5 minutes after its last commit reached this device |
| Either, when its last commit is 15 minutes old, or its author has begun another change on the page | Not at all |
| A mention or an assignment in a page that is still being written | At most 5 minutes after the change's first commit reached this device; the edit goes on waiting |
| A page or an event that Git could not deliver | 5 seconds, then 30 seconds, then 2 minutes; the 4th failure ends it with a notice |
| The whole feed after a failure | 5 seconds, 30 seconds, 2 minutes, then 5 minutes each time; the 3rd failure in a row leaves a notice |
| The whole feed while Identity reports a problem | 2 seconds each time |

The read position stays before a change that waits, so a restart loses nothing. Later changes of the same author on the same page wait with it; everything else goes on.

## Team activity

1. The page lists one range: since the last visit, today, 7 days or 30 days. Without a visit, or when this device does not have its commit, the first of them is the last 7 days.
2. Pages and attachments come from Git: at most the newest 2,000 commits that touch a Markdown page, and the list says when there were more. Comments, decisions, reviews and tasks come from Identity's records as they stand now, releases from the verified release records.
3. All commits of one person on one page in the range are one row. It follows renames and shows the page where it lives now. Commits of the same second count as one time, because Orbit Sync takes [two for a page that was renamed and changed](sync.md#what-a-commit-holds).
4. No row: a page made and deleted in the range, a change that is no edit for the feed, a page that is archived, gone or out of Identity's scope, member task pages and personal boards, and a record that is deleted, archived or in conflict.
5. A deleted page has a row of its own. When the page lives on under another path, the row says that it was moved.
6. 5 or more pages that one person created, or edited, below one folder within 10 minutes or in one commit are one row. So are all pages that one person deleted, and all files that one person added to one folder.
7. Moves, and what the reader did, stay hidden until the reader asks for them.
8. The list is read when the page opens, when the range changes, and with **Refresh** and **Mark all as seen**. New commits do not change it by themselves.
9. After a start the page opens by itself, behind the note in front, when it has a row to show since the last visit: after Orbit Sync's first cycle, or without Orbit Sync after the feed's first run, and at most 2 minutes after the start. It does not when Board or Team activity is open already, or `bulletinOnStart` is off.

## The last visit

1. `visit:head` and `visit:at` are the commit and the time of the reading that the member saw, not of the click.
2. They are written for the member whose list was on the screen: with **Mark all as seen**, and when the tab is closed on **Since your last visit** after its list was in front for at least 5 seconds.
3. Nothing is written when the page only opened in the background, when the tab moves to another window, or when Orbit Notify is updated, reloaded or switched off.
4. The visit never goes back: one that is older than the saved one is not written, on any device of the account. A saved visit more than 10 minutes in the future comes from a clock that ran ahead and holds nothing back: the next visit replaces it.

## How a day is counted

1. A day runs from midnight to midnight in this device's time zone. A commit belongs to the day on which its author made it, also when it arrived later.
2. Counted are commits that touch a Markdown page outside the store, without merge commits, in one series for each login. Commits without a login form the series `""`: they are part of the totals, but nobody's.
3. Pages in hidden, private and archived folders and Obsidian's excluded files do not count, nor do member task pages, personal boards and Excalidraw drawings. For attachments the same folders are left out.
4. A move counts nothing, also when it reached Git as a deletion and a new file with the same content within 7 days; a day counted in between keeps the deletion until the member refreshes. A copy counts as a created page without words. A page that the same person created and deleted unchanged within a day counts nothing.
5. Comments, decisions, reviews and tasks are read from Identity's records for every result, as they stand now: what is deleted or archived later no longer counts, nor does a task that went with its page. Settled records that the journal has packed (the page [journal](journal.md)) are missing.

## Who wrote it

Every change of a page in a commit has one class, the first that fits:

| Class | When |
| --- | --- |
| Assisted | The commit has an `Assisted-by` trailer |
| Typed | Its `Orbit-Editing` trailer names the page: somebody typed or pasted in Obsidian's editor |
| Small | At most 200 words were added and at most 200 removed |
| Bulk | Everything else, such as imports and the output of scripts |

1. **Member-written** are typed changes, and small ones on pages that are not an agent's. **Agent-written** are assisted changes, and all changes on an agent's page that were not typed. **Bulk-written** are the bulk changes on all other pages.
2. A page is an agent's when that version of it says `origin: agent` or has `agent` in `Author`, or when it lies in a folder of the agents, such as `Guides`, `Memory` or `Tools`.
3. A word is a Chinese, Japanese or Korean character, a run of other letters and digits, or a web address. Only what differs counts, so one corrected word is 1 added and 1 removed.
4. Front matter, hidden comments and link destinations count nothing. Bold type, punctuation and a ticked box change the page, but no word.

| Metric | Counts |
| --- | --- |
| `words`, `agentWords`, `bulkWords` | Words added: member-written, agent-written, bulk-written. `removed`, `agentRemoved` and `bulkRemoved` are the words removed |
| `pages`, `agentPages`, `bulkPages` | Different pages whose text changed; those with an agent-written change; those with a bulk change |
| `created`, `deleted`, `files` | Pages created and deleted; attachments added |
| `commits` | Commits that touch at least one page that counts; those of one second count once |
| `comments`, `resolved` | Threads started and replies; threads that are resolved now, for the member who resolved them |
| `decisionsStarted`, `votes`, `decisionsClosed` | Decisions opened; one vote for each member and decision; decisions closed, for the member who closed them or, at the deadline, for their owner. `decisions` is the sum |
| `reviewRequests`, `reviews` | Reviews asked for; verdicts, one for each reviewer and round |
| `tasksCreated`, `tasksDone`, `assigned` | Tasks created and completed; assignments to somebody else |
| `mentions`, `mentioned` | `@` names in comments and member-written text; `@` names of the member that anybody wrote |
| `notices` | Mentions, assignments, review requests, invitations to vote, replies and verdicts that the member received |
| `activeDays` | Days with any of these except `mentioned` and `notices` |

A link between two members adds up mentions × 1, replies × 2, reviews × 3, assignments × 2, votes × 1, and pages that both wrote on the same day × 1, of these at most 5 a day. Mentions of everybody and agent accounts link nobody, and pages in the agents' folders do not count as written together.

## The activity score

The table is `SCORE` in `stats-records.js`; a test compares the two. The references are for 7 days, and the curve is `sqrt`.

| Dimension | Weight | Weekly reference | Daily cap | Counts |
| --- | ---: | ---: | ---: | --- |
| `writing` | 30 | 5000 | 3000 | `words` × 1 |
| `agent` | 10 | 30000 | 10000 | `agentWords` × 1 |
| `discussion` | 15 | 10 | 8 | `comments` × 1, `resolved` × 0.5, `mentions` × 0.25 |
| `decisions` | 15 | 12 | 6 | `votes` × 1, `reviews` × 1.5, `decisionsStarted` × 1.5, `decisionsClosed` × 0.5, `reviewRequests` × 0.5 |
| `tasks` | 15 | 8 | 10 | `tasksDone` × 1, `tasksCreated` × 0.5, `assigned` × 0.25 |
| `rhythm` | 15 | 5 | — | `activeDays` × 1 |

$$
\text{points} = \text{weight} \times \min\left(1, \sqrt{\frac{\text{amount}}{\text{reference}} \times \frac{7}{\text{days}}}\right)
$$

1. The amount is the sum of the days, each cut off at the daily cap. A quarter of the reference gives half the points. The score is the sum of the points, rounded, from 0 to 100.
2. The days are those of the range, without those before the vault's first commit and those before the member began. Quiet days count. A range therefore has the same score before this device has counted the past year as after it.
3. The score of a single day leaves out `rhythm`, compares with a fifth of the weekly reference, and stretches the other weights to 100.
4. The trend shows for each day the score of the 7 days that end on it.

## The average

1. The team's score is the rounded mean of its members' scores, quiet members included. Its parts, the ranks and the average line are taken over the same people.
2. These are the members of the roster who are no agent accounts and have begun by the end of the range. A member begins with the first event of the member card, or with the first activity this device knows if that is earlier. As long as the past year is not counted, such an earlier activity shows only that the member began before it: the member then counts for the whole range.
3. Everybody else stands under **Not in the average**: agent accounts, logins outside the roster, and commits without a login.
4. The comparison with the period before needs every day of it counted, so 1 year has none.

## Keywords

1. A keyword's number is the number of different pages on which the word was written in the range, however often and on however many days. With fewer than 3 pages it is left out.
2. Words come from the text that changes added, and from the page's name. Bulk changes, agents' pages and the agents' folders give none.
3. Left out are code, formulas, link destinations, `@` names, the names of the members, numbers, versions and IDs, words of 1 Chinese character or fewer than 3 letters, and words of every subject, such as “可以” or “with”.
4. A day keeps at most 500 words for each member. A list shows at most 60.

## The cache, and what stays private

1. The cache is written only where Git ignores its file. Otherwise it stays in memory.
2. It holds paths, logins, counts, single words and digests of `@` names. It holds no sentence, and no page that does not count.
3. It stays on the device: no number goes to the store, to account state or to a settings file.
4. Another time zone empties it. After a change of the excluded files or of the counting rules the days are counted again.
5. While the heatmap is on the board and the range is shorter than 1 year, the past 371 days are counted in the background.
6. What **Team activity** compared, such as line counts and a first sentence, stays in memory, for at most 4,000 changes.
7. Diagnostics hold counts, times and names of errors, never a title, a path or a text.

## Errors

| The member reads | When | What still holds |
| --- | --- | --- |
| **A changed file is over 1 MiB, so its activity was not analyzed.** | A version of a page is over 1 MiB | Other pages |
| **A collaboration event file could not be read, so its activity was not analyzed.** | A new event breaks the journal's rules | Other events |
| **Git could not read {item} after several tries, so changes to it may be missing here. The page itself is safe.** | The 4th failure for a page | What could be read is announced |
| **Git history changed; activity between {from} and {to} may be incomplete** | The history was replaced | The feed goes on from HEAD |
| **Git activity failed three times in a row. Reminders still arrive; the status above shows the reason.** | The 3rd failure of the whole feed | The read position |
| **Comments, decisions and tasks follow once Orbit Identity has started.** | Identity is not ready after 3 seconds | The numbers from Git |
| **Some days could not be read from Git.** | Git failed for a part of the days | The other days |
| **Statistics could not be read from Git.** | The reading failed as a whole | A board already shown |
| **Loading took too long.** | A list or the statistics made no progress for 15 seconds | What was already shown |

The diagnostics name the cause: `notify.visit-failed`, `notify.bulletin-files`, `notify.bulletin-versions`, `notify.stats-index`, `notify.stats-days`, `notify.stats-facts`, `notify.stats-project`, `notify.stats-timeout`, `notify.stats-cache-not-ignored`, `notify.stats-cache-write-failed`.

## Interface

| Name | Gives |
| --- | --- |
| `notify.stats` | The statistics, for a local agent: see the [bridge reference](../agent-bridge-reference.md) |
| `notify.list` | In `feed`: state, reason, time and read position |
| `heldPaths()` | The pages with a change that waits. Orbit Board leaves their mentions out for as long |

## Older builds

- Up to 0.1.0-dev.22 a visit was written without a look at the saved one, so a device on such a build can still set it back.
- Up to 0.1.0-dev.22 a read mark covered a whole row. Rows older than `feed:parts`, the time at which the account changed over, keep that rule.
- A cache of format 3, from before 0.1.0-dev.12, is taken over when its rules still hold; older ones are counted again.
