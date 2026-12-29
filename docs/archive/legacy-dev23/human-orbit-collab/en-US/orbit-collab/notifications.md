---
added: 2026-12-23
---

# Notifications

English | [简体中文](../../zh-CN/orbit-collab/notifications.md) · [Contract](../../../agent/orbit-collab/contract/notifications.md)

> [!CAUTION]
> An agent wrote this guide from the source code. No person has reviewed it yet.

Orbit Notify tells you what waits for you and what is new for you: in an inbox in the right sidebar, and with banners of your system. What the whole team did is on the page [Team activity](activity.md).

## Open the inbox

Click the bell in the ribbon, or run **Open notification inbox**. **To-do {count}** in the status bar shows how many to-dos are open; a click opens them.

| Tab | What it holds |
| --- | --- |
| **To-do** | What waits for you. A to-do goes when the matter is settled, not when you have read it |
| **Activity** | What has happened. A card that you have read moves to **Read**, the last section |

- Click a card to open what it is about: the line in the page, the task, the vote or the comment. With Cmd or Ctrl, or the middle mouse button, a page opens in a new tab.
- A dot marks a card that you have not read. The numbers on the two tabs count these cards.
- More actions are in the menu with the three dots.
- Click the head of a section to fold it. Drag the line between two sections to change their size.
- The arrow keys go from card to card, and Enter opens one.

## What waits for you

| You get a to-do for | What you can do in the card |
| --- | --- |
| A task that is assigned to you | **Complete**, or **Submit for acceptance** if somebody should look at it first. Without a date it also has **Set due date** in the menu; for a checkbox in a page, write the date in the page |
| A task of yours that somebody submitted for acceptance | **Complete**. If something is missing, click the card and change the status of the task |
| A page with the status `review` that is assigned to you | **Open document** |
| A vote in which you have not voted, or which was changed after you did | **Cast your vote**. The to-do stays until you have voted. If you choose one of 2 to 6 options and cannot write an answer of your own, the options are in the card |
| A vote that you have drafted but not started | **Start voting** |
| A vote of yours that has no deadline, when everybody has voted | **End voting** |
| A tie, or a vote without a result, when the decision is yours | Click the card |
| A page that waits for your review | **Approve**, **Request changes** |
| Your page, when a reviewer wants changes | **Mark revised**, **Open document** |
| Two versions of a passage that Orbit Sync could not combine, if one of them is yours | Compare both and choose |
| [A new version](updates.md) of Orbit that this computer does not have yet | **Copy update prompt** copies the text for your agent, **View release notes** says what is new. The menu has **Open the update guide** and **Restart Obsidian** |
| A pull request on GitHub that waits for your review | **Open item** |

- Overdue tasks stand at the top, then what came last.
- From 3 days before its due date, a task comes back every day, unread and with a banner, until you finish or archive it.
- If somebody else was faster, nothing is saved, and the card says so. Look again and decide.
- When a page is archived with its tasks, their to-dos move to **Archived**. They come back when the page is restored.
- The [Board](tasks.md) shows the same tasks, votes and reviews under **Waiting for me**. What you settle or archive in one place leaves the other.

## What is new

| Section | You get a card when |
| --- | --- |
| **Mentions** | Somebody names you or everybody with `@` in a page, or asks for your decision there |
| **Discussions** | A comment names you or answers you, starts a discussion on your text or your page, or stands on your task or your decision. Also for every comment in a discussion in which you have written |
| **Progress** | A page or a task is assigned to you, somebody completes a task of yours, or a vote in which you may vote has a result. Also news about your pull requests |
| **Edits** | Somebody changes what you wrote, or a page of which you are author or owner |
| **Notices** | You get a [notice](#notices), your agent reports that it has finished, or there is a new version of Orbit |

- What you do yourself does not appear.
- A click on an edit shows the changed lines, **Open page** in the menu shows them in the page.
- A discussion about a page has one card, with the newest comment. The edits of one person in one page share a card too, as long as nobody else writes there in between.

## Read, put away, come back later

| You want to | Do this |
| --- | --- |
| Mark a card as read without opening it | **Archive** in **Activity**; **Mark as read** in the menu of a to-do |
| Mark all cards of a tab as read | **Mark all as read**, the double check mark at the top |
| Put a to-do away | **Archive** in its menu. The task stays open, and the vote goes on without you |
| Get a card back | **Mark as unread** in the menu of a card under **Read**; **Restore** under **Archived** |
| Be reminded later | **Remind in 1 hour** or **Remind tomorrow** in the menu of a to-do. A banner comes at that time, unless you have opened the to-do before |

Your other computers know this after the next sync. News older than 30 days counts as read, and a settled to-do stays under **Archived** for 30 days. When the page of a review is renamed, its to-do stays as you left it.

## Answer a comment

**Reply** opens a field in the card. **Send** or Cmd/Ctrl+Enter sends your answer, and **Cancel** drops it. Esc closes the field and keeps your words until you quit Obsidian; **Reply** brings them back. To answer a comment on a task or a decision, click the card.

**Copy comment** copies the whole comment, also what the card cuts off. If you started the discussion, **Resolve** and **Reopen** are in the menu. See also [Comments](comments.md).

## Banners

A banner says what is new and who did it. One banner covers everything that is new at that moment. A click opens the item, or the inbox when there are several.

Orbit cannot see whether your system shows banners. Check it once on each computer:

1. Choose **Send test banner** in the inbox or the settings.
2. If you see the banner, choose **I saw it**, otherwise **I did not**. The inbox then says what to change in your system.

You get no banner:

- for what you have already read, or what another computer of yours has shown;
- for more from the same person about the same page within 30 minutes. For edits and comments this holds for up to 24 hours while the first one is unread;
- while Obsidian is closed. After the next start, one banner covers what came meanwhile;
- on a new computer, for what was there before;
- on a phone: Orbit Notify runs only on computers.

A banner can appear on a locked screen. It always shows the title of the item and who acted. **Show previews in banners** adds up to 120 characters of the text. A notice without a title shows the beginning of its text in any case.

## Notices

A notice is a short message to the team. Everybody it is for finds it in the inbox and on the Board, and gets a banner.

1. On the Board, open the tab **Message board** and click **New notice**.
2. Choose who gets it: **Every member**, single members, or agents.
3. Write up to 2,000 characters, and a title if you like. Click **Send**.

- A notice cannot be changed later. **Withdraw** takes it back for everybody; you find your notices under **Sent**.
- After 30 days it disappears.
- It is no secret: every member and agent can read it in the vault.
- On the message board, notices that you have read move to **Archived** when you leave the tab. A notice to your agents alone stands only there, not in your inbox.
- Agents send notices in the name of their member, and the card names both.

### Send mentions again

If somebody has missed a mention, open the page and run **Send this page's mentions again**. Orbit writes a comment on the page that names everybody whom the page mentions, except you. The page stays as it is. You must be allowed to edit the page, and be its owner, one of its authors, a maintainer, or named in its property `orbit_notify_senders`.

## When something is missing

| What you miss or see | Why, and what helps |
| --- | --- |
| A colleague's edit | It comes when it is finished: 1 minute after it was last saved, or 5 minutes if it was not written in Obsidian |
| A mention in a page that somebody is still writing | It comes after 5 minutes at the latest |
| Anything else | Your computer or your colleague's has not synced yet. Look under **Read** too: you may have read it on another computer |
| A banner, although the card is there | See [Banners](#banners). Focus on a Mac and Do not disturb on Windows hide banners as well |
| **Waiting for Orbit Identity. The list updates when it is ready.** | Normal for a moment after a start. If it stays, run **Open identity and collaboration status** to see what is wrong |
| **Git activity is unavailable. Reminders still arrive.** | Orbit cannot read the history of the vault. To-dos and mentions still come, edits and answers do not. Orbit tries again by itself; **Retry** does it at once |
| **{count} banners could not be sent. The notifications are still here.** | Your system refused them. Allow Obsidian to send notifications in its settings, then click **Retry** |
| A message that the notification state could not be loaded | Another program holds a file of Orbit Notify, or it is damaged. Delete nothing and restart Obsidian. If it comes back, ask a maintainer |

## Commands

| Command | What it does |
| --- | --- |
| **Open notification inbox** | Opens the inbox |
| **Mark all activity read** | Marks all cards under **Activity** as read |
| **Send this page's mentions again** | [Reminds](#send-mentions-again) everybody whom the page in front mentions |
| **Enable system notifications** | Asks your system to allow banners, if it has not been asked yet |
| **Send test banner** | Shows a banner as a check |
| **Retry failed banners** | Shows the banners that your system refused, once it allows them. The inbox has the items in any case |
| **Open team activity** | Opens [Team activity](activity.md) |

## Settings

The gear at the top of the inbox opens them. Maintainers can set them for the whole team. The page then says so, and you can change only the rows marked “this computer”.

| Setting | What it does | Default |
| --- | --- | --- |
| **System banners** | | |
| **Show system banners** | Turns all banners on or off; the inbox stays the same. When you turn them on again, one banner covers what is new and unread | On |
| **Banner test** | Sends a [test banner](#banners); this computer | |
| **System notification permission** | Whether your system lets Obsidian send notifications; this computer | |
| **When you click a notification** | Where a page opens: in the tab that shows it, else in the current one; always in the current tab; in a new tab. This computer | The tab that shows it |
| **Show team activity on start** | Opens [Team activity](activity.md) behind your note when there is something new; this computer | On |
| **Show previews in banners** | Adds the beginning of the text to a banner | Off |
| **Notify me about** | What raises a banner; the inbox shows everything. To-dos about tasks, votes and conflicts, and new versions of Orbit, always raise one | |
| **Mentions and assignments** | Somebody names you or everybody, asks for your decision, or assigns a page or a task to you | On |
| **Task updates** | Somebody completes a task of yours. This stays on while a member uses a very old version of Orbit; the page names the member | On |
| **Discussions** | Comments and replies | On |
| **Edits** | Changes to what you wrote and to your pages | On |
| **Decision results** | A vote has a result or has ended | On |
| **Agent page reviews** | Pages that wait for your review, and your pages when a reviewer wants changes | On |
| **Notices** | Notices to you, and reports of your agents | On |
| **Grouping** | | |
| **Fold window (minutes)** | How long more from the same person about the same page raises no banner, from 5 to 240. For comments it is 5 | 30 |
| **Git activity** | | |
| **Checking Git activity…** | Whether Orbit has read the history of the vault, and when. Later it says **Git activity up to date** or **Git activity unavailable**. The round arrow reads it again | |
