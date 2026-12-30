# Chapter 5: Comments and messages

English | [简体中文](05-collaboration-comments-messages.zh-CN.md)

To ask about a sentence without changing the note, select it and write a comment. For a question that belongs to no particular passage, use the message board. The Inbox shows what needs your attention; Activity shows recent changes you can see.

<!-- markdownlint-disable MD033 -->
<!-- picture: inbox-messages -->
<p align="center">
  <img src="../assets/readme/plate-inbox-messages-en.png" alt="Qing Lin’s inbox shows a task to accept, a vote, a review and the four messages on the board. In the report below, the @ list offers AlphainO, members, groups and everyone." width="100%"><br>
  <em>The board shows four unread messages. The inbox counts seven items because it also includes a task, a vote and a review.</em>
</p>
<!-- markdownlint-enable MD033 -->

## The modules of this chapter

| Module | What it does | Can you turn it off? | Guide |
| --- | --- | --- | --- |
| [Comments (`comment`)](#comments-comment) | Keeps discussions beside passages, notes and other items. | Yes | [Comment on a note](../guide/comment.md) |
| [Anchors (`anchor`)](#anchors-anchor) | Locates a passage again after edits. | Yes | [When the passage changes](../guide/comment.md#when-the-passage-changes) |
| [Mention (`mention`)](#mention-mention) | Lets you name people, link to sources or ask an agent. | Yes | [Ask an agent from a note](../guide/ask-agent.md) |
| [Message board (`message`)](#message-board-message) | Shows messages from people, agents and Orbit. | Yes | [Exchange messages with your agents](../guide/messages.md) |
| [Inbox (`inbox`)](#inbox-inbox) | Tracks what needs a response and what you set aside. | Yes | [See what waits for you](../guide/waiting.md) |
| [Notifications (`notify`)](#notifications-notify) | Controls when this device alerts you. | Yes | [Be told without being disturbed](../guide/notices.md) |
| [Activity (`activity`)](#activity-activity) | Shows who changed what and when. | Yes | [See what was done](../guide/done.md) |

## How they work together

The autumn report says mussel density fell. Were the same plots counted both times? Select the sentence, write your question and use @ to pick Qing Lin and her agent on the station computer.

Press **Comment**. If asked, check the request and press **Send request**. Orbit posts the comment, then sends a signed reference to it. Qing can read the comment as soon as it syncs. Her agent still needs permission to answer, as explained in [Remote requests](06-alphaino-agent-search-memory.md#remote-requests-delivery).

The thread appears in Qing’s Inbox under **Waiting**. If she replies without mentioning you, it can return to you as a reply to answer. If she resolves it, it leaves both lists. You can still find the discussion beside the passage.

```mermaid
sequenceDiagram
    participant You as You
    participant Page as Shared note
    participant Lin as Qing’s inbox
    participant Device as Station computer
    You->>Page: Select a sentence and mention Qing and her agent
    Page-->>You: Show the request for confirmation
    You->>Page: Confirm and post the comment
    Page-->>Lin: Sync the discussion
    Page-->>Device: Refer to the shared comment
    Device->>Device: Check the comment and permission to reply
    Lin->>Page: Resolve the thread after checking the counts
    Page-->>Lin: Remove it from Waiting
```

## Comments (`comment`)

<!-- markdownlint-disable MD033 -->
<!-- picture: discuss -->
<p align="center">
  <img src="../assets/readme/plate-discuss-en.png" alt="Left: a note with the bar “Yining Shen asks you to review this” and the button Approve above it, two marked passages, and the comments of Yining Shen and Mu Zhou in the margin beside them. Right: a vote on permanent quadrats with three options, the reasons for and against each, and two votes so far." width="100%"><br>
  <em>Discuss a passage in the margin. The review above the note and the vote on the right have their own controls.</em>
</p>
<!-- markdownlint-enable MD033 -->

A thread can cover several passages in one note, a block such as a table or picture, or the whole note. Commenting does not require permission to edit the text. Tasks, projects, decisions and reviews use the same threads and drafts, subject to each item’s permissions.

### Write and read comments

Press Cmd+Shift+M to comment on selected text or Cmd+Shift+K to comment on a block (Ctrl instead of Cmd on Windows and Linux). An unsent comment stays as a draft on this device, even if you switch notes or restart Obsidian.

If the margin is wide enough, the threads stand beside the text; otherwise you see marks. **Auto-collapse margin comments** controls whether idle threads fold on this device. The sidebar lists the threads of the current note in reading order, also when you switch it to **Everywhere**. If Orbit cannot identify the note yet, the sidebar explains why it lists no comments. A link to **Identity and devices** appears there when a former device awaits confirmation.

Choose **Edit** in the menu of your own comment. **Cancel** keeps the draft on this device; **Save** updates the thread. Press **Edited** to read the earlier text. Point at a comment, or hold it on a touch screen, and choose **Like** or **Dislike**. The reaction stands beside the name and the time; press it there to withdraw yours.

### Who can comment and who can read

You cannot comment on an excluded or archived note. In a team, comments are read-only until Orbit knows whether the note is private or shared. Sharing a note does not publish earlier private threads. Start a new thread for the new audience. A shield beside a comment or message means Orbit could not verify the author’s device; see [Identity](02-sync-history-security.md#identity-identity).

### When a thread is settled

**Resolve** moves a thread and its replies to **Resolved**. A later reply reopens it. If another device sends a reply you haven’t seen just as you resolve the thread, it stays open so you can read the reply first.

Deleting a comment leaves **Comment deleted** in its place. Replies remain readable and the comment can be restored.

### What an agent can do

Agents can comment, reply, resolve, change their own words, react, delete and restore under the same rights as a person, under their own names. Every change can be undone. An agent cannot edit your comments, or its own once you have corrected them.

| Purpose | Operations |
| --- | --- |
| Find and read threads | `comment.list`, `comment.get` |
| Comment, reply, change one's own words | `comment.create`, `comment.reply`, `comment.update` |
| Read earlier wordings or react | `comment.list-wordings`, `comment.react` |
| Resolve or reopen | `comment.resolve`, `comment.reopen` |
| Delete or restore | `comment.delete`, `comment.restore` |

See the [comment reference](../reference/comment.md).

### Alone and on a phone

A personal workspace has no member filter or reaction counts. On a phone, long-press text and tap **Comment**. Threads open in the right drawer or a dialog instead of the margin, and the reply box stays above the keyboard while you scroll.

## Anchors (`anchor`)

An anchor links a comment, task or mention to a passage. There is no separate view. When the note changes, look beside the comment or task to see how Orbit matched the passage.

Orbit remembers the selected words, some of the text before and after them, and the headings they stand under. This context tells identical sentences apart.

| What happened in the note | What the thread shows | What you can do |
| --- | --- | --- |
| The passage is unchanged or moved intact | The mark follows it | No action needed |
| Only the surrounding paragraph changed | **Same words, but the paragraph around them changed** | Compare versions. A missing “not” could reverse the meaning. |
| Several places still match | Up to five candidates | Check the headings and press **It's this one** |
| The passage is missing | **Not found again so far** | Read the original words in the thread or **Choose the passage again** |

<!-- markdownlint-disable MD033 -->
<!-- picture: anchor-follow -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/anchor-follow-en-dark.svg">
    <img src="../assets/readme/anchor-follow-en-light.svg" alt="A comment points to the sentence that density fell by a third. Four things can happen to the note: the sentence moves and the mark goes with it; its paragraph gets a new line and the comment says so; the words appear a second time and both places are listed to choose from; the sentence is deleted, and the thread keeps the old words." width="100%">
  </picture><br>
  <em>Here two sections still match after Orbit checks the surrounding text. You choose which one the comment refers to.</em>
</p>
<!-- markdownlint-enable MD033 -->

The thread records who chose the passage, and you can return to the original selection. A device that saw an edit can suggest the new location to other devices, which check it against their own copy. Locations in private notes stay in private records.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Keep a passage | `anchor.create` |
| See where it is now and whether it changed | `anchor.get-passage` |
| Settle or change the passage | `anchor.move` |

See the [anchor reference](../reference/anchor.md).

## Mention (`mention`)

Typing or pasting an agent’s name, or opening a note that already contains it, starts no work. To make a request, choose the agent from the @ list and send the question.

### Pick a name

Type @ to see notes, items, skills and tools. Select a note to link to a heading, paragraph or sentence without editing the source. Space closes the list without choosing.

A team workspace also lists members, groups and their agents. **Everyone**, @all, @everyone and @所有人 refer to all current members and never call agents. Check the owner or device to distinguish agents with the same name. Choose just one device per agent. In a personal workspace you can only name your own agents; there is no broadcast, task conversion or resend.

### Send a request

In a note, **Ask** or Mod+Enter sends the current paragraph. **Ask an agent here** opens a question box for a selection or paragraph. If AlphainO has no model account, the box offers **Connect an account** first. On a phone, tap **Ask** next to the name or open the question sheet. The shortcut needs a hardware keyboard. An answer can appear below the passage, replace it or become a comment. If the passage disappears, the answer stays in a box until you put it away.

Elsewhere, send with **Comment**, **Reply**, **Send** or **Save and ask**. Check **Who is asked when you send** for the agent, account, destination and who will be notified. Above the send button or **Ask**, adjust **Model** and **Thinking level** for this request, or select **Model default**. **Don’t ask it, keep only the name** cancels the request without removing the name.

If something about the request has changed, such as the model or the recipient, the first press may only refresh the preview. Check it before you send again. In a comment or message, Orbit may skip confirmation if you have already asked the same colleague’s agent on that verified device. An external tool always requires confirmation.

From a shared note, confirm each question before it becomes a team comment on the paragraph. Your own agent can answer below the same paragraph. From a private chat, review the words before sending them as a separate message. No earlier turns or attachments go with it. An agent can propose a question, but only you can send it. [Ask a colleague’s agent](../guide/others-agents.md) explains how to review a proposal and open the answer.

If the comment was posted but the request failed or Orbit closed, **Ask now** retries just the request. **Discard** drops it. Deleting the comment or thread hides its pending request until you restore it.

### Mentions in shared notes

A new mention adds one reminder per member. Moving the passage preserves its read mark. Rewriting it can notify the member again unless `orbit_notify_rewrites` is false. Quoted text, code, self-mentions and agent names don’t trigger these reminders.

**Send mentions again** posts one whole-note comment naming each recipient once, excluding the sender and never calling an agent. You must be able to edit the shared note and be its owner, an author, a maintainer or someone allowed by `orbit_notify_senders`.

### What an agent can do

Agents can look up mentions and pending requests, hide a request or show it again. Only a person can send (`mention.ask`) or discard a pending request. Converting a mention to a task, linking it or resending requires confirmation. If an agent suggests opening the question box, you decide whether to open it.

| Purpose | Operations |
| --- | --- |
| Find names and targets | `mention.list`, `mention.list-targets`, `mention.open-name`, `mention.show-place` |
| Pending requests | `mention.list-sendings`, `mention.store-sending`, `mention.settle-sending` |
| Put away or show a request | `mention.put-away-request`, `mention.show-request`, `mention.remember` |
| Make a task of a mention | `mention.convert`, `mention.open-convert`, `mention.unlink` |
| Tell those named again | `mention.resend` |
| Offer to open the ask box | `mention.open` |

See the [mention reference](../reference/mention.md).

## Message board (`message`)

Use **Open the message board** or **Write a message** to reach people and agents outside a note. You can also open a message from a message block in a note or from the Inbox. Reading a message never starts an agent.

### Write a message

Choose up to 50 recipients under **To**. **Everyone (members only)** excludes agents. You can also select an agent with `@` in the message. Above **Send**, check who will read it and which agents will work, with their models and thinking levels. An agent can be a reader only. Write in Markdown; the first line doubles as the title if you omit one.

**Days on the board** ranges from 1 to 90, with a default of 30. Expired messages remain searchable. This device keeps the draft with its recipients, title and duration until the message is posted. If you retry, even from another device, only one message results. The status shows whether a message is posted, only saved on this device, on its way, delivered or held back, and why. A message that is only saved on this device has not reached anyone.

### Find and read messages

The board groups messages by date or period, newest first, with the sender, title and opening words. Where **Audience** is available, choose **All**, **To me** or **To my agents**. You can also select **Unread** or **Waiting for a reply**, or search by name.

Open a message for the full text, replies, agent progress and current names of linked notes, tasks and decisions. The board and Inbox share your read marks across devices. Agents have their own. Your sent messages and those you **Put away** are collapsed. **Put back** restores a message to the board.

### Replies, acknowledgments and withdrawal

A selected agent answers below the message. Agents can report findings to you with links to notes, tasks and decisions. Their messages never start other agents. Orbit posts its own notices once per issue and names the device they come from. Such a notice does not speak for a member, nor does it confirm that a version of Orbit has been verified.

In a team, **Got it** acknowledges a message to the sender without changing your read mark. Choose **Ask for a reply** while writing or under **More** on a message you sent. Choose **End waiting** when you no longer need replies.

Before sending, choose **Invite co-senders** to invite up to 9 people or agents. They can read the message, but their names appear beside yours only after they confirm. Mentioning someone alone does not request a reply or invite them to co-send. Personal workspaces have none of these options or a member list. Only you and your agents exchange messages, including messages between agents.

You can **Withdraw** your message or your agent’s after confirmation. This removes it from boards across devices and stops associated requests. **Undo** restores the message. Withdrawal does not erase the text from logs or Git history and is unavailable for messages from earlier versions.

### What an agent can do

Agents can list and read messages to and from them, write under their own names with program and model details, and mark messages read with `inbox.update`. They can request replies, end a wait and confirm as co-senders in a team. They cannot post as Orbit.

| Purpose | Operations |
| --- | --- |
| Read the board | `message.list`, `message.get`, `message.open` |
| Write or withdraw | `message.create`, `message.withdraw` |
| Reply waits and co-senders | `message.ask-people`, `message.end-waiting`, `message.confirm-co-sender` |

Only people can use **Got it**, manage device drafts or import old messages. See the [message reference](../reference/message.md).

## Inbox (`inbox`)

Run **Open the inbox** or use the ribbon, the board’s waiting count or the page title menu. The right sidebar draws entries from tasks, decisions, reviews, mentions, discussions and messages. Open an entry to work on the original item.

### What counts as waiting

**Waiting** sorts by deadline, then by time waiting. It includes tasks assigned to you, due within three days, overdue or ready for acceptance, decisions, reviews and revisions, mentions, broadcasts, threads and messages. Each row shows who needs what by when. A dot means unread.

**Progress** lists assignment updates, completed tasks and decision outcomes. **Put away** counts snoozed and set-aside entries separately from waiting work.

The ribbon badge, board and page title menu all count every entry in **Waiting**, read or unread.

Opening an ordinary reply marks it read. Opening a mention does not, even when it comes from a comment. What removes an entry depends on its source:

| Entry | When it leaves **Waiting** |
| --- | --- |
| A task to accept | Accepted |
| A due task | Finished, canceled, archived or no longer due soon |
| A note to review or revise | Approved, sent back or the review withdrawn |
| A thread to answer | Answered or resolved |
| A message | Opened, marked read or put away. A requested reply or co-sender invitation can still need action after reading. |
| A mention in a shared note | You choose **Create task** or **Attach to a task** |

**Snooze** pauses an entry for an hour or until the same time tomorrow. **Put away** moves it aside; **Put back** restores it. **Mark as read** and **Mark as unread** affect your own marks. **Mark all as read** covers only the entries on display, as they appeared then.

Your marks on shared entries follow you across devices; those on private entries stay in the private records. A reply, resubmission, change of day or edit to a task’s title, description or due date can bring an entry back unread, even after you put it away.

### When the list changes

While it updates, the Inbox shows the list it saved last. New entries do not disturb your scroll position, your focus or an unfinished reply; a count above the list shows how many have arrived. Search matches titles, excerpts, locations and senders, and **Show more** loads more entries.

If one source fails, the others remain available. Use **Try again** above the list. A refused action leaves the entry in focus and explains why. If converting a mention fails, **Dismiss error** clears the warning. On a phone, use **More** for row actions.

In a personal workspace the Inbox omits member names, broadcasts, assignments from others, voting controls and the one-time import of older reminders.

### What an agent can do

An agent can read entries and the same counts the board uses, mark up to 500 entries read per call under its own identity and report completed work. It only puts away, restores or snoozes entries at your request. Opening the Inbox needs your click. Agents cannot import old marks.

| Purpose | Operations |
| --- | --- |
| Read what waits | `inbox.list`, `inbox.count-waiting`, `inbox.count-panels` |
| Organize entries | `inbox.update` |
| Report finished work | `inbox.report` |
| Ask to show the Inbox | `inbox.open` |

The cached view and snooze timer stay on this device. See the [inbox reference](../reference/inbox.md).

## Notifications (`notify`)

In **Notifications**, choose which events this device reports and when. With Obsidian in the foreground, Orbit shows an in-app notice unless you’re already viewing the item or the Inbox. In the background, a computer can show a system banner.

### Events and quiet hours

**Notification events** covers **Task updates**, **New comments**, **Review requests** and **Agent status alerts**, including your agents’ work. A team adds **Mentions**, **Decisions and votes** and **Note edits by others**. Team policy can lock a switch and updates open settings immediately. A conflict between two versions still calls for your attention.

In a team workspace, **Follow** and **Mute** in the menu of a note, task, project or decision apply only on this device. **Activity** explains why an update reached you. You can mute the item from that row or change your choice in **Followed and muted**. A direct request still reaches you once, even if you follow or mute its item. Following cannot grant access.

**Group repeated notifications** suppresses repeats from the same person or agent about the same item for 5 to 240 minutes (default 30). For threads the interval is 5 minutes. A review request may wait briefly for the report of the same agent, so that both appear together.

Mentions and assignments bypass repeat grouping but still follow notification settings and **Quiet hours**. Choose **From 10 pm to 8 am** or **From 7 pm to 9 am and on weekends**. The Inbox keeps collecting entries. Orbit summarizes them when quiet hours end and can also combine more than three groups of alerts.

### What a system banner reveals

Under **System banners**, choose how much to show. A private item reveals only that something private needs attention, even with text enabled.

| Setting | What the banner shows |
| --- | --- |
| **No banners** | No system banners. In-app notices and the Inbox still work. |
| **Banners without the text** | The item and who acted |
| **Banners with the text** | Also the text of a non-private item |

When you first use a device or a module, entries that already exist count as reported. To avoid announcing anything twice, Orbit keeps a receipt for each alert, without title or text. If the system refuses a banner, the receipt is removed. If the file of receipts cannot be read, Orbit sets it aside and starts a new one without repeating old alerts.

### When no banner comes

Run **Send a test banner**. If permission hasn’t been decided, the system asks first. Click the banner or **I saw it** to confirm it appeared. **I didn’t see it** records a missed test and shows troubleshooting steps for your system.

If the system blocks banners, Orbit explains once where to allow them. Linux users get instructions instead of a settings link. When delivery resumes, Orbit summarizes missed alerts. Clicking a banner opens the vault at the item, thread or Inbox for a summary. Banners expire when you close the vault or switch identities.

Orbit uses in-app notices on phones and tablets when you return to Obsidian. It offers neither system banners nor **Try a banner** there.

### What an agent can do

Notifications never start an agent. Agents can check banner availability and get troubleshooting advice. Only people can test or confirm a banner, manage receipts or open system settings.

| Purpose | Operations |
| --- | --- |
| Check what this device can show | `notify.check` |

See the [notifications reference](../reference/notify.md).

## Activity (`activity`)

Run **Open Activity** to see recent changes by day, newest first. Activity adds nothing to your waiting count. Links can open a filtered view. If you leave the tab open when you quit Obsidian, it reopens with its filters without displacing another tab.

### Find a change

Each entry shows who did what, where and when. Select one to open a task, comment, decision, review, project or note history. Note events include creation, edits, moves and deletion.

Under **Time**, choose **Since your last visit**, **Today**, **The last 7 days**, **The last 30 days** or **Everything**. Filter by person or agent, event, folder or project. **Only what concerns me** narrows the list further. A team view hides your own work until you select **Include what I did**.

Use **Group** to organize entries by date, author, folder or project. Search matches titles, locations and names.

| Change | How Activity displays it |
| --- | --- |
| Same author and item, same day | One expandable row with a count and start time |
| Five or more notes changed together | One row |
| A note renamed | Its line stays under the new name |
| Only properties changed, where Git shows both texts | Left out |

An entry is marked as new if it arrived on this device since your last visit, even if the change itself is older. **Mark everything as seen** clears these marks. They also clear when you leave the page after viewing it without filters for a few seconds.

### Where Activity gets its records

Orbit actions come from the record log. Imported task history keeps the original author and time. When a note is edited outside Orbit, this device waits for a pause and then records which note changed, when and from where, never the text. It keeps up to 120 recorded days and 10,000 entries. At startup it checks file times for changes made while Obsidian was closed.

On computers with Git, Activity reads recent commits while open. In a team, it uses the Git author’s name if it cannot match a member, and attributes changes without a matching commit to another device. In a personal workspace, Git fills in history older than the device records. Phones and tablets rely on device records without Git. A slow or unavailable source displays a warning without delaying the rest.

Each entry shows whether a change came from this device, another device of yours, an agent or a program outside Orbit. Mentions and tasks have entries of their own and appear at once.

### What an agent can do

Agents can request individual entries with `each` or offer to open the page. You decide whether to open it. Agents cannot read private events or mark entries seen for you.

| Purpose | Operations |
| --- | --- |
| Read what happened | `activity.list` |
| Ask to open the page | `activity.open` |

See the [activity reference](../reference/activity.md).

## Related pages

- [Chapter 6: AlphainO, search and memory](06-alphaino-agent-search-memory.md): what happens after a request reaches an agent, from the model account to the run, its limits and its answer.
- [Chapter 2: Devices, history and access](02-sync-history-security.md): how shared comments, marks and messages reach other devices, and who may read them.
- [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md): how a mention becomes a task, and how waiting work stands on the board.
- [Reference index](../reference/README.md): every operation, field, setting and refusal code, generated from the code.
