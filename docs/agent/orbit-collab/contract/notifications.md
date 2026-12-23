---
added: 2026-12-23
---

# Notifications

English | [简体中文](notifications.zh-CN.md)

What a member finds in the inbox of Orbit Notify and sees as a banner: from which records an item comes, who is told, when it counts as read, and what a click opens. The page on [activity](activity.md) says how commits and events become rows, the pages [decisions](decisions.md) and [reviews](reviews.md) when a vote or a page waits for somebody. The [guide for members](../../../human/en-US/orbit-collab/notifications.md) explains what they see.

Source: `plugin.js`, `refresh-cycle.js`, `view.js`, `item-facts.js`, `todos.js`, `notices.js`, `releases.js`, `delivery-store.js`, `agent-board.js`, `agent-requests.js` and `navigate.js` in `Obsidian/orbit-notify/src`; `notifications.js`, `notices.js`, `identities.js`, `resend.js` and `notification-links.js` in `Obsidian/orbit-core/collab`; `reminders.js`, `reminder-targets.js`, `restarts.js`, `notify-sections.js` and `native-notification.js` in `Obsidian/orbit-collab-core`

## Records

| Record | Place | Written by | Goes |
| --- | --- | --- | --- |
| Rows of the inbox; receipts, which say what was announced | `state.json` in `delivery/<device>`, in the folder of Orbit Notify | Each device for itself | Above 500 rows the oldest; a receipt without an item after 30 days |
| Read, archived, snoozed, announced | [Account state](store.md#account-state) `notify` | The device on which it happened | See [Marks](#marks) |
| Acknowledged reminders | Account state `identity`, `reminder.ack:<id>` | Identity | After 180 days, but not while the reminder is listed |
| Notice | The place `notices` | The sender's device | 30 days after its end |
| Address record of a notice | The place `noticeAddresses`, under the same file name | The sender's device | With its notice |
| Release | The place `releases`, `<tool>-v<version>.json` | A maintainer | Never |
| Preferences | `data.json` of Orbit Notify: `enabled`, `previews`, `foldMinutes`, `threadFoldMinutes`, `kinds` | The settings tab | Never |
| Choices of a device | Local storage, `orbit-notify-device`: `openIn`, `check`, `bulletinOnStart`, folded sections | The inbox and the settings tab | Never |

A row holds IDs, paths, logins, sizes and times. Titles and texts are read when it is drawn. Only the report of an agent keeps its text in the row, at most 200 characters.

A notice from an agent of alice, sent together with carol, to bob and to every agent of carol, and its address record:

```json
{
  "schema": 1, "id": "6f1d3c0b-9a7e-4d2f-8c8b-1a0e9d7c6b5a", "at": "2026-12-23T08:00:00.000Z",
  "by": "alice", "authors": ["agent", "alice"], "agent": { "harness": "Claude Code", "model": "Opus 5.5" },
  "to": ["bob", "carol"], "title": "Release", "body": "Please update today.", "paths": ["Guides/Update.md"],
  "key": "release-7", "expires": "2027-01-22T08:00:00.000Z"
}
```

```json
{
  "schema": 1, "id": "6f1d3c0b-9a7e-4d2f-8c8b-1a0e9d7c6b5a", "at": "2026-12-23T08:00:00.000Z", "by": "alice",
  "from": [{ "login": "alice", "agent": { "harness": "Claude Code", "model": "Opus 5.5" } }, { "login": "carol" }],
  "to": [{ "login": "bob" }, { "login": "carol", "agent": "*" }]
}
```

A release:

```json
{
  "schema": 1, "tool": "orbit-collab", "version": "1.4.0", "build": "1.4.0+2026.12.23",
  "plugins": { "orbit-identity": "1.4.0", "orbit-notify": "1.4.0" },
  "at": "2026-12-23T08:00:00.000Z", "by": "alice", "title": "Orbit 1.4.0", "summary": "Faster search.",
  "notes": "Guides/Changes.md", "guide": "Guides/Update.md", "prompt": "Update Orbit on this computer."
}
```

## Where an item comes from

| From | Becomes |
| --- | --- |
| Commits, and events of the journal | [Activity rows](activity.md#how-an-edit-becomes-one-row) |
| Identity's records | [Reminders](#reminders): to-dos, mentions and ended votes |
| The conflicts of Orbit Sync | A to-do for the members who wrote the two versions |
| [Notices](#notices) | A row |
| [Releases](#releases) | A row, and a to-do on a device that is behind |
| Another plugin, through `provide` | A row or a to-do |

1. Each device works out its items from the records it has. No server delivers them: what this device has not pulled is not there, and nothing is announced while Obsidian is closed.
2. The ID of an item is a SHA-256 of its reader and of what it is about. All devices of an account find the same items, and a mark made on one holds on all.
3. A look takes in everything new at once: Git, releases, notices and reminders, then the banner. It begins within 150 ms after Orbit notices a change, when a snooze or a wait ends, and when Obsidian comes to the front and the last look is 30 seconds old.
4. While Identity is not ready or reports a problem, there is no look. The inbox keeps its list for 30 seconds before it says what is missing.

## Sections

| Tab | Section | Holds | Tab of Board |
| --- | --- | --- | --- |
| To-do | **Tasks** | `assignment`, `deadline`, `document-review` | **Tasks** |
| To-do | **Decisions** | `vote`, `decision-edited`, `draft`, `decision-close`, `decision-tie`, `decision-unanswered` | **Decisions** |
| To-do | **Reviews** | `page-review`, `page-rereview`, `page-revise`, and `review-request` of Orbit Projects | **Reviews** |
| To-do | **Conflicts & upgrades** | `sync-conflict`, `release-update` | |
| Activity | **Mentions** | Rows of the kind `mention`; `mention-candidate`, `decision-request-candidate` | **Mentions & requests** |
| Activity | **Discussions** | Rows of the kind `comment`; `comment-mention` | **Discussions** |
| Activity | **Progress** | Rows of the kinds `assignment`, `task` and `decision`; `decision-ended`; rows of other plugins | |
| Activity | **Edits** | Rows of the kinds `edit` and `summary` | |
| Activity | **Notices** | Rows of the kinds `message`, `agent`, `release` and `notice` | **Message board** |

1. To-do holds what waits for the reader, Activity what is news: nothing the reader does completes it.
2. The number of a section counts its open to-dos or its unread cards. Under **Related to me** Board shows the same number and the same items, unless a search or a filter narrows the tab.
3. The status bar shows the number of open to-dos, and nothing when there are none.

## Reminders

Identity works them out for the member of the device. "New" says when the same matter becomes another reminder, which is unread and raises a banner again.

| Category | The reader gets it for | New |
| --- | --- | --- |
| `assignment` | An open task assigned to them, without a due date or due in more than 3 days | Never |
| `assignment` with the reason `ACCEPTANCE` | A task submitted for acceptance that they own or created. Those assigned get nothing meanwhile | Never |
| `deadline` | An open task assigned to them that is overdue or due within 3 days | Every day |
| `document-review` | A page assigned to them with `status: review`, also when its task is done | Never |
| `vote` | A running vote in which they may vote and have no valid ballot | Never |
| `decision-edited` | A running vote whose question, options, mode or “Other” changed after their ballot | With each change |
| `draft` | Their own decision that has not started | Never |
| `decision-close` | Their own vote without a deadline in which everybody has voted | With each change of the vote |
| `decision-tie` | A vote that ended in a tie which they break | With each end |
| `decision-unanswered` | A vote that nobody or too few answered, if they break ties; their own vote in which “Other” leads | With each end |
| `decision-ended` | A vote that ended at its deadline, if they own it or may vote | With each end |
| `page-review`, `page-rereview` | A page that waits for their review, first or after a revision | With each round, and for another page that took the name |
| `page-revise` | Changes requested on a page of which they are an author. If no member is an author: whoever asked for the review | With each round, and for another page that took the name |
| `mention-candidate`, `decision-request-candidate` | A line on a page that names them, unless a task or a decision was made of it. Naming everybody does not count | Never |
| `comment-mention` | A comment of somebody else that names them or everybody, unless its thread is resolved | With each comment |

1. A record that is archived, deleted or in conflict gives none, also when it went with its page, and neither does a page outside Identity's scope. When the page is restored, the reminder is back, without a second banner. A page under review reminds its reviewers once: not also through `document-review` or the decision behind it.
2. A matter that starts again carries `since`, the time of the new start: a task that was reopened or assigned again, a due date that moved, a vote that was opened again, a later round of a review. So does the review of a page that took its name from another page that had moved away: `since` is the time of the commit in which it did so. Marks from before that time no longer count. From the second round on a review also carries `asked`, the time at which this round was asked for: marks under earlier names of its page count from then on. Unless the table calls it new, it raises no second banner.
3. The list changes with the records, at midnight, and when a vote ends. After the computer has slept it catches up within 15 minutes. Shortly after a start Orbit has not yet read which tasks and votes went with a page; until then their reminders stay in the list and raise no banner.
4. Without Orbit Notify, Identity shows the reminders itself: their number in the status bar and a dialog with **Open item** and **Acknowledge**. `remindersEnabled` only decides whether it points out new ones.

## Told once

1. Orbit can know a mention twice, from the feed and from a reminder. While the feed works, its row tells the reader and the reminder is neither shown nor announced.
2. Both wait while the page is still being written, while a failed read is tried again, and before the feed's first run.
3. The reminder speaks when the feed has failed 3 times in a row or has given up on the page or comment. When the feed is back, the same mention raises no second banner.
4. The feed reads no mentions in the store and in members' task pages. For these the reminder always speaks.
5. An assigned task is a to-do and also a row under **Progress**. If both come within `foldMinutes`, they raise one banner.

## Cards

A card can stand for several rows:

| Rows | Share a card |
| --- | --- |
| Edits of one page by one person | As long as nobody else's edit lies between them: all unread ones, and all read ones. A read and an unread one only within `foldMinutes` |
| Comments in one thread on a page | Always |
| Other rows of one person about one page, and rows about one task or decision | When each is less than `foldMinutes` older than the next, for comments less than `threadFoldMinutes` |
| The same, except mentions and assignments | Also while they are unread and less than 24 hours older than the newest |
| Notices, reports of agents, releases | Never |

1. `foldMinutes` is 30 by default, `threadFoldMinutes` 5.
2. A card tells what its most important row says, with the time of the newest. A thread is led by its newest comment.
3. Every row keeps a mark of its own. What the reader does with a card marks the rows that it showed.

## Marks

| Key | Means | Lasts |
| --- | --- | --- |
| `r:<row>` | The row was read (1) or set to unread (0) | 30 days |
| `r:head:<change>:<commit>` | The text of a change was read up to this commit | 30 days |
| `t:<id>` | The to-do was read | 180 days |
| `a:<id>` | The to-do was archived, and when | As long as it is listed, otherwise 30 days |
| `as:<subject>` | The same for a task or decision together with the category | 180 days after it was last listed |
| `s:<id>` | What the to-do was about, to show it when it is over | 30 days after it was archived or last listed |
| `z:<id>` | The to-do is snoozed until this time | 31 days |
| `b:<id>` | A device has announced the item | 30 days |
| `ia:<agent>:<item>`, `ix:<agent>` | An agent has read the item; an agent that Orbit knows | 30 days |

1. A row without a mark counts as read when it is more than 30 days old or from before the [account's first start](activity.md#what-the-feed-reads). Archiving a row is the same as reading it.
2. Reading covers only what the card showed. What is written after the last commit that it showed is unread, on every device.
3. A to-do that was read stays where it is, also after **Mark all as read**.
4. Archiving changes neither the task nor the vote. An archived deadline stays away on the following days. An archived `assignment` comes back as a `deadline`, an archived review with the next round.
5. A to-do that ended elsewhere leaves the open ones by itself. For 30 days it stands under **Archived** with its end, such as **Completed** or **No longer assigned**. If its task, page, decision or comment was deleted, it is not shown.
6. A snooze lasts from 1 minute to 30 days, and the to-do stays in its section. At the end one banner reminds, unless the reader has opened the to-do since or another device has reminded already.
7. A row belongs to the page it was written about, not to the name. It follows that page when it is renamed, also when another page takes the old name, and shows, opens and counts nothing of that other page. While its own page is deleted, a row counts as read. A page that was deleted and written anew under the same name goes on as that page.
8. A to-do whose record this device cannot read stays open, without buttons.
9. A mark belongs to the member who acted. If another account is open by the time it is written, nothing is marked.
10. The to-do of a review has another ID under each name of its page. A mark under a name counts for the page only from the time it took the name until another page has it, and of all marks of one kind the newest counts. This holds for `a:`, `t:`, `z:` and `b:` and for this device's receipts. Orbit Notify copies the newest mark to the ID of the present name, with its own time, so an older build finds it too.

## Banners

1. Apart from a snooze, an item raises at most one banner on a device, and none where it is known that the reader has read it or that another device has announced it. Two devices that are running at the same moment can both announce it.
2. A device raises none at its first look: neither for what waits already nor for the activity of the last 30 days. Notices and releases that are 7 days old raise none. Orbit's own rows (`notice`), rows of other plugins and the to-do of a release never do.
3. `enabled` switches all banners off. What comes meanwhile and stays unread is one banner when they are switched on again.
4. `kinds` switches single ones off. What comes meanwhile is not announced later. The to-dos about tasks, votes and conflicts, and releases, have no such switch.
5. Everything new at one look is one banner. A report of an agent leads, then the newest row, then a reminder. The title names what this first item is about, in at most 40 characters; the text says who did what, and how many items there are.
6. For `foldMinutes` after a banner, further rows of the same person about the same page stay silent, and so do rows about the same task or decision; comments for `threadFoldMinutes`. Edits, comments and decisions also stay silent while such a row from the last 24 hours has been announced and is unread.
7. A page that waits for a review is announced after 2 minutes. If an agent's report on the page comes meanwhile, that is the only banner.
8. With `previews` a banner also shows up to 120 characters of the text. Without it, a notice that has no title is still named after the start of its text.
9. A click on a banner opens its item, or the inbox when it stands for several.
10. This device notes a banner before the system gets it, so a crash in between loses the banner, but not the item. The account's other devices hear of it (`b:<id>`) once the system has taken it. If the system refuses it, the receipt says `failed`, and the inbox tells how many failed; **Retry** raises them, unless another device has done so meanwhile.
11. Orbit cannot find out whether the system really shows its banners. The test asks the member and keeps the answer in `check`.

| Switch in `kinds` | Covers |
| --- | --- |
| `mention` | Mentions and requests for a decision; rows about an assigned page or task |
| `comment` | Comments |
| `edit` | Edits, also of many pages at once |
| `decision` | Results, changed votes and ended votes |
| `task` | Tasks that somebody completed for their owner |
| `review` | Page reviews |
| `agent` | Notices and reports of agents |

## Notices

1. A notice goes to everybody (`["*"]`) or to 1 to 50 recipients. A recipient is a member, or an agent: a login with a harness and a model. `*` instead of the agent means every agent of that member, `*` instead of the login that harness and model with any member.
2. If agents are named or there are several senders (at most 10), the address record says so. The notice itself then names the members behind them, and only the member who posted it as sender.
3. It tells every member it names, except the one who posted it. A member whose own agent posts to them gets a report: a row of the kind `agent`.
4. A notice for agents alone tells no member. It stands on the message board of the members behind them, as read.
5. `title` is one line of at most 120 characters, `body` has 1 to 2,000 characters. `paths`, `tasks` and `decisions` hold at most 20 entries each. The file has at most 16 KiB. A file that breaks a rule is ignored.
6. `key` prevents doubles: a second notice of the same member with the same key is not written. If two devices wrote one each, all devices show the earlier.
7. The address record is written before the notice and removed after it, so that no device takes a notice for agents as one for members. An address record without a notice stays until its file has been on its sender's device for 2 days, because a pull may still bring the notice. While a file cannot be read, the last complete list stays.
8. A notice never changes. It ends after 30 days, or after `days`, at most 90. Its sender can withdraw it at any time, and it is then gone for everybody. The sender's device removes the files, looking once a day.
9. Orbit's own notices have a key that begins with `orbit:`. They tell every member they name, also the one whose device posted them, and show Orbit as sender.
10. The message board of Board shows the notices to the reader, to the reader's agents and from the reader, and all other rows of the section **Notices**, with the same marks.
11. An agent has read marks of its own (`notify.ack` with `agent`). They never touch the member's.

## Releases

1. Only a maintainer can publish one. It counts when `by` is a maintainer, that member's commit added the file, and only maintainers have changed it since. Maintainers are those whom Orbit Sync has verified; without Orbit Sync no release counts.
2. Only the committed text counts. While a changed text has not been checked, the one checked last stays.
3. Everybody except its publisher gets a row.
4. The newest release of each tool, the one with the highest `version`, is a to-do on a device where one of its `plugins` is older. If `build` ends in `-dev` or `-dev.N`, the build that Identity runs decides instead. The to-do goes by itself when the device is up to date.
5. **Copy update prompt** copies `prompt` from the checked record, never from a page.
6. `version` always consists of 3 numbers. The record of a development build takes a higher one than the record before it.

## What a click opens

| Item | Opens |
| --- | --- |
| Mention | The page at the line, which is found again by its text |
| Edit | The changes of the page in a tab of their own. **Open page** in the menu shows them in the page |
| Many pages changed at once | One of these pages |
| Comment on a page | The passage, and the thread in the sidebar of Orbit Comments |
| Task that is assigned to the reader or that somebody else completed, comment on a task | The task in Board. Without Board: the page on which it stands, if it is not a member's task page |
| Decision, comment on a decision | The decision in Board. Without Board: its block in a page, or the dialog of Orbit Decisions |
| Page to review, assigned page | The page at its review line, otherwise at the top |
| Conflict | The passage, and the dialog of Orbit Sync |
| Notice | The message board at this notice. Without Board: the first page it names |
| Report of an agent | The first page it names, otherwise the first decision or task |
| Release | The page `notes` |
| Orbit's own row | Nothing |
| Row of another plugin | What that plugin opens |

1. An item is read once it has opened. If it does not open, it stays unread, and its card says why.
2. If the place is gone, the nearest one opens and the inbox says so. For a deleted comment its page, task or decision opens.
3. `openIn` says where a page opens: `reuse` takes the tab that shows it, otherwise the current one; `current` always the current one; `tab` a new one. A click with Cmd or Ctrl and a middle click always open a new tab.

## Actions of a to-do

1. These archive the to-do once they are done: **Complete**, an option of a vote, **Approve**, **Request changes**, **Mark revised** and **Reopen review**. All others leave it open; after **Cast your vote** it ends by itself once the vote is cast.
2. An action works on what the card shows. If the state or the due date of the task, the question or the options of the vote, or the state of the review is another by now, nothing is saved, and the card says so. No other change stands in the way, such as one elsewhere in the page of the task.
3. An action that takes longer than 15 seconds goes on, and the card says so. The same button starts no second one.
4. A task that is a checkbox in a page has no **Set due date**: its date is written in the page.

## Mentions sent again

1. The command, the file menu and `notify.resend` add one comment to the page. It names everybody whom the page mentions, except the sender; if the page mentions everybody, so does the comment. The page itself does not change.
2. This is for the page's owner, the members in `Author`, the maintainers, and those listed in `orbit_notify_senders` (`all` for everybody). They must also be allowed to edit the page.

## Errors

| The member reads | When | What still holds |
| --- | --- | --- |
| **Notification state could not be loaded. Preserve the files in Orbit Notify's delivery folder; no receipts were reset and no banners will be sent.** | `state.json` or `cursors.json` cannot be read, also at a second try after 200 ms | The files. An empty `state.json` counts as missing: the inbox is built again from Git, without banners |
| **{count} banners could not be sent. The notifications are still here.** | Banners, rule 10 | The items |
| **Your read marks could not be saved for your other devices** | The account state could not be written | The marks on this device; the write is tried again |
| **Identity changed. Refresh before acting on notifications.** | Marks, rule 9 | Nothing was marked |
| **The task changed since it was displayed. Review it and try again.** | Actions, rule 2 | The newer value |
| **This notice was withdrawn or has expired.** | A click on its row | |
| **The notice list could not be checked, so nothing was sent. Please try again.** | Notices, rule 6, when files cannot be read | Nothing was posted |
| **This release record is no longer available.** | Releases, rule 1, no longer holds | The row stays |
| **This task cannot be read on this device.** | Marks, rule 8 | The to-do stays open |
| **This did not work ({code}). Orbit's diagnostics hold the details.** | The system refused an action, for example because another program holds the file | What the card showed before |

Requests answer `CONFLICT` when the account has changed, `NOT_READY` while something cannot be read, `FORBIDDEN` when somebody else's notice is to be withdrawn and `NOT_FOUND` when it is gone. The diagnostics name the cause: `notify.action-failed`, `notify.failed`, `notify.state-empty`, `notify.notice-read-failed`, `notify.notice-prune-failed`, `notify.notice-delivery-failed`, `notify.provider-failed`, `reminders.store-failed`, `reminders.history-failed`.

## Interface

| Name | Gives |
| --- | --- |
| `query()` | The reminders and other to-dos of the member, acknowledged ones included |
| `markRead`, `archive`, `restore`, `snooze` | The marks, for 1 to 500 IDs, `snooze` for one. With `{ actor }` they refuse if another account is open |
| `sections()` | The numbers and entries of all sections; `orbit-notify:counts` tells of a change |
| `heldPaths()`, `mentionTimes(ids)` | Pages that are still being written; when the reader was told of a mention |
| `openItem(id)`, `openActivity(id)` | What a click opens |
| `notices()`, `postNotice`, `postSystemNotice`, `withdrawNotice(id)`, `identities()` | The message board |
| `provide(id, { list, onChange })`, `withdraw(id)` | Rows of another plugin, at most 200: `id`, `section` (`todo` or `activity`), `category`, `title`, `reason`, `sender`, `at`, `open`. They stay on this device and cannot be snoozed |
| `reminders.list`, `reminders.open`, `reminders.ack` | Requests to Identity. An acknowledged reminder is archived for good. `accept` names categories that the caller knows, such as `decision-close` |
| `notify.list`, `notify.read`, `notify.archive`, `notify.restore` | Requests: the inbox without texts, and its marks |
| `notify.board`, `notify.get`, `notify.ack`, `notify.identities` | Requests: what an agent or its member finds, page by page |
| `notify.notice`, `notify.review`, `notify.withdraw`, `notify.resend` | Requests: posting, reporting, withdrawing, sending mentions again |

`orbit-notify:changed` tells of any change, `orbit-reminders:changed` that the reminders, or what is known about them, have changed. The requests are described in the [bridge reference](../agent-bridge-reference.md).

## Older builds

- Builds before 0.1.0-dev.18 do not know notices. 0.1.0-dev.18 ignores address records: it shows such a notice to the members named in it, with the poster as its only sender.
- Builds before 0.1.0-dev.17 sent mentions again by raising `orbit_notify_round` in the page. Every build still announces such a change once, if somebody who may do this made it.
- Up to 0.1.0-dev.22 a snooze never reminds of a to-do that had been opened before, and it can remind again on each device.
- Up to 0.1.0-dev.22 a mark under an earlier name of a page counts without an end: whoever archives or opens the review of the next page of that name does the same to the review of the renamed page.
- Rows older than `feed:parts` have [one mark for the whole row](activity.md#older-builds).
- Builds before 0.0.6 refuse preferences that name `task` in `kinds`. The file therefore names it only when it is off, and the switch stays locked while a member still has such a build.
