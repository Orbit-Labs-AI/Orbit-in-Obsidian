# Chapter 5: Comments and messages

English | [简体中文](05-collaboration-comments-messages.zh-CN.md)

Comments, mentions, messages, the inbox, notifications and activity carry the conversations around a note without changing the note itself. After this chapter you can start a thread on a sentence, ask a member or an agent a question, and follow what happens at each step. You can find everything that waits for you in one list, decide when Orbit may interrupt you, and read what happened while you were away. A comment keeps its place through changes with an anchor, a mention turns a name into a request, and a message carries words outside the note; only an agent that you pick starts to work with it. The inbox gathers what waits, notifications decide whether to interrupt you, and activity records it all.

<!-- markdownlint-disable MD033 -->
<!-- picture: inbox-messages -->
<p align="center">
  <img src="../assets/readme/plate-inbox-messages-en.png" alt="Top left: the inbox of Qing Lin with seven items waiting: a result to accept, a vote, a review and four messages. Top right: the message board with the same four messages, grouped into today and yesterday. Bottom: the autumn report with a new comment in the margin; after @ a list offers AlphainO, the three members, three groups and everyone." width="100%"><br>
  <em>Messages reach the inbox of the people they are meant for, and @ names a person, a group or an agent.</em>
</p>
<!-- markdownlint-enable MD033 -->

## The modules of this chapter

| Module | What it does | Can it be switched off | Read more |
| --- | --- | --- | --- |
| [Comments (`comment`)](#comments-comment) | Keeps a thread beside a note, a block, a passage or an item, with drafts, replies and resolution. | Yes | [Comment on a note](../guide/comment.md) |
| [Anchors (`anchor`)](#anchors-anchor) | Keeps the words a comment or task points at and finds them again after the note changes. | Yes | [When the passage changes](../guide/comment.md#when-the-passage-changes) |
| [Mention (`mention`)](#mention-mention) | Turns an @ into a member, an agent, a note, an item or a tool and carries a request to an agent. | Yes | [Ask an agent from a note](../guide/ask-agent.md) |
| [Message board (`message`)](#message-board-message) | Carries messages between people and their agents, and messages from Orbit itself. | Yes | [Exchange messages with your agents](../guide/messages.md) |
| [Inbox (`inbox`)](#inbox-inbox) | Lists what waits for you in one place and remembers what you read, put away or snoozed. | Yes | [See what waits for you](../guide/waiting.md) |
| [Notifications (`notify`)](#notifications-notify) | Decides whether and when this device tells you about something that waits. | Yes | [Be told without being disturbed](../guide/notices.md) |
| [Activity (`activity`)](#activity-activity) | Shows what happened to notes, tasks, comments and decisions, newest first. | Yes | [See what was done](../guide/done.md) |

## How they work together

A shared note from the autumn survey says that attachment density fell. You select that sentence and press Cmd+Shift+M (Ctrl+Shift+M on Windows and Linux) to write a comment. The mark appears beside the sentence while the text stays as it is, and the anchor keeps the words, the paragraph around them and the headings above.

In the comment box you type @ and pick Lin, a member of the workspace, then pick Lin's agent on the device where it runs. The line above the button, **Who is asked when you send**, lists who will be asked, on which model and account, where the words go and who will be told. You write the question and press **Comment**.

The comment and its mark appear at once. For another member's agent or a tool outside Orbit, Orbit asks once per device and agent, for exactly the words, agent and passage shown; nothing leaves until you press **Send request**. On Lin's device the agent still waits: the thread says **Your approval is needed** until Lin presses **Allow once**, or has allowed that device before. A name typed or pasted into the text, or written by an older version, asks nobody; only a name picked from the @ list becomes a request, and only when you press the button.

Once the vault syncs, the thread stands in Lin's Inbox under **Mentions**. It waits there while somebody else has the last word; opening it marks it read but does not take it out, and it leaves when Lin replies or resolves it. For you it then stands under **To answer** until you reply or resolve it. A mention written in a shared note waits separately and leaves only after **Create task** or **Attach to a task**.

When Obsidian is not in front, a banner names the item and who acted; mentions and tasks given to you always get a banner of their own. A message on the **Message board** takes another path: it waits under **Messages** until it is opened, and opening marks it read on the board and in the Inbox. Opening a message starts no agent; only an agent that the writer picks when sending starts to work. Every comment, task and reply enters **Activity**, newest first and day by day, where **Only what concerns me** and **Include what I did** narrow a team's list.

```mermaid
sequenceDiagram
    participant You as You
    participant Comment as Comments and anchors
    participant Mention as Mention
    participant Inbox as Lin's Inbox
    participant Device as Lin's device
    participant Activity as Activity

    You->>Comment: Mark a sentence and write a comment with @Lin and her agent
    Comment-->>You: Comment and mark appear at once
    Mention->>You: Ask once before another member's agent gets anything
    You->>Mention: Press Send request
    Mention-->>Device: Request carries its words and passage
    Device-->>You: Lin must allow it; the agent has not started
    Comment-->>Inbox: Synced thread waits under Mentions
    Device->>Comment: Lin replies or resolves
    Comment-->>Inbox: Thread leaves the list
    Comment-->>Activity: Comment and reply are recorded
```

## Comments (`comment`)

<!-- markdownlint-disable MD033 -->
<!-- picture: discuss -->
<p align="center">
  <img src="../assets/readme/plate-discuss-en.png" alt="Left: a note with the bar “Yining Shen asks you to review this” and the button Approve above it, two marked passages, and the comments of Yining Shen and Mu Zhou in the margin beside them. Right: a vote on permanent quadrats with three options, the reasons for and against each, and two votes so far." width="100%"><br>
  <em>Comments stand beside the passage they are about, a review waits above the note, and a vote keeps its reasons.</em>
</p>
<!-- markdownlint-enable MD033 -->

A comment stands beside the note and leaves its text alone. One thread can point to one passage or several, to a whole block, or to the note itself. Tasks, decisions and reviews use the same threads in their dialogs, so writing, drafts and reminders work the same way everywhere. On a phone, you can scroll the discussion while the reply box stays above the keyboard. In a team, a small shield beside a comment or a message means that Orbit could not confirm the device that wrote it; [Identity](02-sync-history-security.md#identity-identity) says what follows from that.

Select some words and press Cmd+Shift+M (Ctrl+Shift+M on Windows and Linux) to start writing. To comment on a whole paragraph, table or picture, press Cmd+Shift+K and choose the block. Where the pane is wide enough, threads stand in the margin beside the text; in a narrow pane they collapse into a small mark. The device setting **Auto-collapse margin comments** controls whether idle threads fold. The sidebar lists every thread of the note in the order of the text. Its previews and the cards in the margin name the people and agents mentioned in the thread. If Orbit cannot identify a note yet, the sidebar explains why it cannot list the comments. It links to **Identity and devices** only when a former device is waiting for confirmation. Words that you have not sent stay on this device, even if you turn to another note or restart Obsidian. For the steps, see [Comment on a note](../guide/comment.md).

Choose **Edit** in the menu of your own comment. **Cancel** keeps the draft on this device; **Save** updates the thread. Press **Edited** to read the earlier text. Press **Like** or **Dislike** below a comment to react, then press the same button again to withdraw your reaction.

### When a thread is settled

Once the matter is clear, press **Resolve**. The thread moves under **Resolved** and keeps all its replies. A later reply opens it again. One case needs special care: you press **Resolve** just as another device delivers a reply that you have not seen. The thread then stays open until you have read it, so that nobody's words are put away unread together with the thread.

Deleting only hides. In the place of a deleted comment stands **Comment deleted**, the replies below it can still be read, and the comment can be restored.

### What an agent can do

An agent comments, replies and resolves under its own name, with the same operations as a person, and each step can be undone. It cannot change a comment that a person wrote, and once you have corrected one of its comments, it can no longer change that one either.

| Purpose | Operations |
| --- | --- |
| Find and read threads | `comment.list`, `comment.get` |
| Comment, reply, change one's own words | `comment.create`, `comment.reply`, `comment.update` |
| Read earlier wordings or react | `comment.list-wordings`, `comment.react` |
| Resolve or reopen | `comment.resolve`, `comment.reopen` |
| Delete or restore | `comment.delete`, `comment.restore` |

Input, results and refusals are in the [comment reference](../reference/comment.md).

### Alone and on a phone

In a personal workspace only you and your agents write comments, so there is no filter by member, and reactions show no numbers. A phone has no margin: threads open in the right drawer and in a dialog.

## Anchors (`anchor`)

Comments, tasks and mentions all point to a place in the text. Where that place has gone after the note was edited is a question for the anchor module. It has no page of its own; what you see of it is the remark in a comment or a task.

When a comment is written, the anchor remembers the selected words, the words before and after them, and the headings above. What the thread says later depends on what became of them:

| What happened in the note | What the thread shows | What you can do |
| --- | --- | --- |
| The words are unchanged | Nothing; the mark stays with the words | Nothing is needed |
| The words are unchanged, the rest of the paragraph is not | **Same words, but the paragraph around them changed** | Open it to compare both versions, so that a removed "not" is noticed |
| Several places are alike | Which places it could be | Look at the headings of each and press **It's this one** |
| The words are not found | **Not found again so far** | The thread and the words of that time remain; you can also **Choose the passage again** |

<!-- markdownlint-disable MD033 -->
<!-- picture: anchor-follow -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/anchor-follow-en-dark.svg">
    <img src="../assets/readme/anchor-follow-en-light.svg" alt="A comment points to the sentence that density fell by a third. Four things can happen to the note: the sentence moves and the mark goes with it; its paragraph gets a new line and the comment says so; the words appear a second time and both places are listed to choose from; the sentence is deleted, and the thread keeps the old words." width="100%">
  </picture><br>
  <em>Where Orbit is certain, the comment follows; where it is not, it asks; and a lost sentence never takes the thread with it.</em>
</p>
<!-- markdownlint-enable MD033 -->

Orbit does not choose between two places that look alike. Suppose "attachment density fell" stands twice in a report. One wrong choice would hang the comment on somebody else's conclusion, and nobody would notice. So both places are listed, and a person decides. The thread then says who chose, and one can go back to the first passage at any time.

A device that watched the note change knows for certain where the passage went. Another one that only received the edited note may not recognise it. The first device therefore tells the others, and each checks the hint against its own text before it accepts it. The places of private notes are kept only in private records.

| Purpose | Operations |
| --- | --- |
| Keep a passage | `anchor.create` |
| See where it is now and whether it changed | `anchor.get-passage` |
| Settle or change the passage | `anchor.move` |

The other operations are in the [anchor reference](../reference/anchor.md).

## Mention (`mention`)

Choosing a name asks nobody until you press the button that sends; a mention turns an @ into a member, an agent, a note or a tool. You meet it in the @ list, in the line above **Send** or **Comment**, and in the reminder a name leaves in the Inbox.

### Pick a name

Type @ to open the list; Space closes it without picking. A note opens to its headings, paragraphs and sentences, so you can link one sentence without editing the note that holds it. Two agents with the same name are told apart by owner or device. **Everyone**, @all, @everyone and @所有人 name all current members and never ask an agent.

In a team the list offers members, their agents, groups, notes, items, skills and tools. A remote agent is picked with the device it runs on, and two choices of device for one agent ask for a new choice. In a personal workspace only your own agents are names: there are no members, no **Everyone**, no task from a mention and no resend. On a phone, tap **Ask** beside a waiting name or open the ask box as a sheet; Mod+Enter works with a hardware keyboard.

### Send a request

Picking an agent and sending the words is one step for your own agent: press **Comment**, **Reply**, **Send** or **Save and ask**. In a note the agent's name waits in the text; **Ask** or Mod+Enter asks about the paragraph as it stands, and **Ask an agent here** opens a small box for a paragraph or a selection. The answer comes below the paragraph, in its place or as a comment. If the paragraph is gone by then, a box in the note keeps the answer until it is put away.

The line above the button, **Who is asked when you send**, lists the agent, model, thinking level, account, destination and who will be told. **Model** and **Thinking level** can be changed for one request, in the note's ask box above **Ask** or above the send button; **Model default** resets them. **Don’t ask it, keep only the name** leaves the name in the text without a request. Before another member's agent or a tool outside Orbit gets anything, Orbit asks once per device and agent, for exactly the words, agent and passage shown. Nothing leaves until you press **Send request**, and changed terms are shown again.

| What you did | What happens |
| --- | --- |
| Typed or pasted a name, or opened one from an older version | Nothing is asked; the name stays text or a link |
| Picked a name from the @ list | It becomes a request only when you press the button |
| Named another member's agent or a tool outside Orbit | Orbit asks once; nothing leaves until **Send request** |

If the comment is posted and the request is refused or Orbit closes between the two, a line below says the comment is posted and the agents are not asked yet, with **Ask now** and **Discard**. After a comment or thread is deleted, its request stays hidden until the comment or thread is restored.

A new name written in a shared note leaves one reminder in each named member's Inbox. Moving the passage keeps its read state and a rewrite can tell again unless the note sets `orbit_notify_rewrites` to false; quoted passages, code, your own edits and agents are left out. **Send mentions again** posts one whole-note comment naming each recipient once, without the sender and without starting an agent; it needs owner, contributor or maintainer rights, or `orbit_notify_senders`.

### What an agent can do

An agent reads names, targets, pending requests and places, and can put a request away or show it again. It cannot ask an agent itself: `mention.ask` belongs to the person in the window, and discarding a pending request is also the person's. Making a task of a mention, linking it and sending mentions again ask the person first; when an agent asks to open the box, the person sees an offer and opens it by a press.

| Purpose | Operations |
| --- | --- |
| Find names and targets | `mention.list`, `mention.list-targets`, `mention.open-name`, `mention.show-place` |
| Pending requests | `mention.list-sendings`, `mention.store-sending`, `mention.settle-sending` |
| Put away or show a request | `mention.put-away-request`, `mention.show-request`, `mention.remember` |
| Make a task of a mention | `mention.convert`, `mention.open-convert`, `mention.unlink` |
| Tell those named again | `mention.resend` |
| Offer to open the ask box | `mention.open` |

Input, results and refusals are in the [mention reference](../reference/mention.md).

## Message board (`message`)

A message is what you or an agent writes to somebody outside a note. Most messages are there to be read; an agent starts to work only when it is picked at sending. You meet the board through **Open the message board**, **Write a message**, a message block in a note and the Inbox, where a message waits under **Messages** until it is opened.

### Write a message

Under **To**, choose one person, one agent, or **Everyone (members only)** without their agents, up to 50 recipients; in the text you can pick an agent with `@`. Above **Send** you see who will read the message and which agent will start, with its model and thinking level; you can let an agent read without starting it. In a personal workspace the list holds only you and your agents. Write the text in Markdown, with a title if you want one; without a title the first line serves as one.

Under **Days on the board** a message stays 1 to 90 days, 30 by default. This device keeps the draft, its recipients, title and days until sending succeeds, and a retry or a second device with the same sending gives one message. The line after **Send** says whether the message was posted, is only here, is on its way, has arrived or was held with a reason. A save here says nothing about who has read it.

### Read and put away

Messages stand by day, newest first, with the sender, the title and the first words. A press opens one with its whole text, the present names of the notes, tasks and decisions it is about, and its replies. What you wrote and what was put away stay collapsed. **Filter** narrows by what you wrote, what came to you, what went to your agents, team member and unread; search finds messages also after they no longer stand on the board.

Opening a message marks it read on the board and in the Inbox, on every device, and each agent has marks of its own. **Put away** collapses read messages and **Put back** returns them. Search still finds a message after it leaves the board, because leaving the board does not delete it.

### Withdraw, reply and say Got it

An agent that was picked writes its answer below the message, and the open message shows how far it is. A message written by an agent never starts another one. An agent reports to its person with the notes, tasks and decisions worth a look; Orbit posts its own messages once per matter, shows them as Orbit with the device that said it, and never as a person's words or a verified release.

A sender can **Withdraw** a message after a question: it leaves every device, requests sent with it are stopped, and **Undo** brings it back at once. Its words stay in the log files and Git history, and messages from earlier versions cannot be withdrawn. With **Got it** a reader tells the sender they have seen it without changing their own read mark. A sender can ask people to reply and **End waiting**; up to 9 co-senders join beside the poster, each after confirming for themselves.

In a personal workspace there is no roster, no **Everyone**, no co-sender, no **Got it** and no reply wait; a message goes between you and your agents, and an agent may write to another. The board works the same on every platform.

### What an agent can do

An agent lists messages written to it and by it, reads one whole and writes to its person or another agent; it identifies its program and model, and its message starts nobody. It marks read with `inbox.update`, kept apart from its person's marks. Asking people to reply, ending a wait and confirming as co-sender are team operations it may call; posting as Orbit asks the person first.

| Purpose | Operations |
| --- | --- |
| Read the board | `message.list`, `message.get`, `message.open` |
| Write or withdraw | `message.create`, `message.withdraw` |
| Reply waits and co-senders | `message.ask-people`, `message.end-waiting`, `message.confirm-co-sender` |
| Post a message from Orbit | `message.create-from-orbit` |

**Got it**, the device draft and the import of old messages are not an agent's operations. Input, results and refusals are in the [message reference](../reference/message.md).

## Inbox (`inbox`)

The Inbox lists in the right sidebar everything that waits for you in one place, and remembers what you have read, put away or snoozed. You open it by **Open the inbox**, from the ribbon, from the board's waiting count or from its page title.

### What waits

It holds none of those matters itself: tasks, decisions, reviews, mentions, threads and messages tell it what waits. The list has **Waiting**, **Progress** and **Put away**. **Waiting** orders by due date first, then by how long an entry has waited; each row says who asks for what and until when, and a small dot marks what is unread. It carries tasks to accept and tasks due within three days or overdue, decisions to settle, notes to review or revise, mentions and broadcasts, threads, messages, and tasks given to you. **Progress** shows assignment updates, completed tasks and decision outcomes without adding waiting work. **Put away** holds what was snoozed or moved aside, with its count beside the name.

The ribbon badge, the **Waiting** tab, the board’s waiting-count button and the page title menu show the same number: every entry in **Waiting**. Put-away, snoozed, finished and unseen entries count nowhere.

Reading is not doing. Opening a row marks it read, except a mention from a note, whose preview never marks it read. An entry leaves **Waiting** only when its matter is done on any device. A new reply, another submission, an edited title or due date, or a day that has passed begins a new round, and the entry comes back unread even after it was put away.

| What waits | When it leaves the inbox |
| --- | --- |
| A task to accept | Accepted |
| A due task | Finished, canceled, archived or no longer due soon |
| A note to review or revise | Approved, sent back or the review withdrawn |
| A thread to answer | Answered or resolved |
| A message | Opened, marked read or put away |
| A mention in a note | Turned into a task or linked to one |

**Snooze** puts an entry off for an hour or until the same time tomorrow, on all devices. **Put away** moves an entry under **Put away**; **Put back** restores it. **Mark as read**, **Mark all as read** and **Mark as unread** change the mark without finishing the matter, and an agent's marks stay separate from yours.

### When the list changes

The list opens at once from the last view kept on this device and says it is updating; pending marks and snapshots save on leaving. While entries arrive the list keeps its scroll place, focus and a reply you have begun, and says how many new items stand above. Search covers title, excerpt, location and sender; **Show more** loads the next entries.

When one source fails, its warning stands above the list with **Try again** and the other entries stay. A refused action says why above the list and keeps the entry and focus. A mention's conversion failure stays on its round until **Dismiss error**. On a phone the row actions move into **More**.

### Alone and in a team

Marks for shared entries follow the person across devices; private marks stay in the private log. In a team a message, a mention or an assignment says who asks. The same list and keys work on every platform.

| In a personal workspace | What is left out |
| --- | --- |
| Names and broadcasts | No member names and no broadcast entries |
| Decision votes | No inline or full ballot on a decision |
| Old marks | No one-time import of an earlier version's reminders |
| Work from others | No tasks given by others and no assignments between members |

### What an agent can do

An agent reads what waits and the counts by category with the same rule the board uses, and marks read up to 500 entries per call, kept apart from its person's marks. Putting away, putting back and snoozing are done only when the person asks for it; the matter itself stays as it is. Writing a completion report and offering to open the Inbox are its operations; opening waits for the person's press, and taking over old marks is not an agent's operation.

| Purpose | Operations |
| --- | --- |
| Read what waits | `inbox.list`, `inbox.count-waiting`, `inbox.count-panels` |
| Organize entries | `inbox.update` |
| Report finished work | `inbox.report` |
| Ask to show the Inbox | `inbox.open` |

The cached view and the clock that brings snoozed entries back stay on the device. Input, results and refusals are in the [inbox reference](../reference/inbox.md).

## Notifications (`notify`)

Notifications decide when Orbit may interrupt you, and every matter is told once on a device. You meet the module in **Notifications** in Orbit settings and in the command **Send a test banner**.

### Choose what may interrupt you

When Obsidian is not in front, a system banner names what waits; when it is in front, a short message inside the window does, and nothing appears if you are looking at that item or at the Inbox already. **Notification events** holds a switch for each kind: **Task updates**, **New comments**, **Review requests**, **Agent status alerts**, and in a team **Mentions**, **Decisions and votes** and **Note edits by others**. Two versions waiting for your choice always notify you. A team can set and lock a kind switch for its members, and an open settings page follows a team change at once.

In a team workspace, **Follow** and **Mute** in the menu of a note, task, project or decision apply only on this device. **Activity** explains why an update reached you. You can mute the item from that row or change your choice in **Followed and muted**. A direct request still reaches you once, even if you follow or mute its item. Following cannot grant access.

**Group repeated notifications** keeps further word about an item from the same person or agent quiet for 5 to 240 minutes, 30 by default; a thread uses 5 minutes. Mentions and tasks given to you always get a banner of their own, and an agent's review waits up to 2 minutes for that agent's report so both make one banner. Under **Quiet hours**, nothing pops up in **From 10 pm to 8 am** or in **From 7 pm to 9 am and on weekends**; when the time is over, one banner says what came meanwhile, while the Inbox keeps collecting entries.

Under **System banners** this device chooses how much a banner may show. Without the text, a banner names the item and who acted; a private item says only that something private waits, also with the text.

| Setting | What the banner shows |
| --- | --- |
| **No banners** | Nothing pops up; the Inbox still keeps the entry |
| **Banners without the text** | The item and who acted, without written words |
| **Banners with the text** | Also what somebody wrote; a private item says only that something private waits |

The first start on a device, and a module switched on for the first time, counts what already existed as told, so old entries do not arrive all at once. This device records what it told without words or titles, and withdraws a receipt when the system refuses. If the delivery file cannot be read, Orbit sets it aside and starts notifications anew in silence.

### When no banner comes

If the system has not decided whether Obsidian may notify, the test banner asks for permission. **Send a test banner** shows one; only your press on the banner or **I saw it** or **I didn’t see it** confirms that it appeared, and **I didn’t see it** shows the steps for your system.

If the system refuses a banner, Orbit says once why and where to allow it; as soon as a banner works again, what could not be said is told in one. A press on a banner brings this vault to the front and opens the thread, item or, for several matters, the Inbox; a banner is gone once its vault closes or belongs to somebody else.

On a phone or tablet the operating system shows no banners for Obsidian, so **Try a banner** is not shown and Orbit says what waits inside Obsidian when you come back. On Linux there is no common settings page to open, so Orbit names the steps instead. In a personal workspace the kind switches cover tasks, comments, reviews, agents and what is due, and Orbit tells you about what your agents did; mentions, decisions, note edits and team policy exist only in a team.

### What an agent can do

An agent can check whether this device can show banners and what helps when it cannot (`notify.check`). It cannot send a test banner, confirm one, keep or withdraw receipts, or open the system settings; those steps belong to the person. A notification starts no agent.

| Purpose | Operations |
| --- | --- |
| Check what this device can show | `notify.check` |

Input, results and refusals are in the [notifications reference](../reference/notify.md).

## Activity (`activity`)

Activity is one page that shows what has happened in the vault, newest first and day by day, and it asks for nothing and counts nothing. You open it with **Open Activity**; a link can open it with filters set. An Activity tab that was open when Obsidian closed is back at the next start with its filters, and takes no other tab's place.

### Read what happened

Lines stand by day: notes created, edited, moved or deleted, tasks, comments, decisions, reviews and projects, with who, what, where and when. A press opens the item, or the versions of a note.

Under **Time** choose **Since your last visit**, **Today**, **The last 7 days**, **The last 30 days** or **Everything**. **Who did it**, **What happened** and **Where** narrow the list to one person or agent, one kind, one folder or one project; **Only what concerns me** keeps what concerns you, and in a team **Include what I did** adds your own work, which the team view leaves out until you ask. **Group** puts lines by day, by who did it or by folder or project, and search finds words in a title, place or name.

| What happened | How it stands in the list |
| --- | --- |
| Several changes to one item by the same person or agent on one day | One line saying how often and since when; opens to each |
| Five or more notes changed in one go | One line |
| A note renamed | Its line stays under the new name |
| Only properties changed, where Git shows both texts | Left out |

What is new is what has come to this device since the last visit, also when it was made earlier and arrived late. **Mark everything as seen** clears the marks at once; they also clear when you leave after the page was in sight for five seconds with no filter in effect.

### Where the lines come from

Orbit's own acts come from the log; imported task history keeps its original author and time. Notes changed outside Orbit are noted on this device: once writing pauses for 30 seconds, the device records which note changed, when and from where, never its text, and keeps up to 120 days and 10,000 entries. At startup it compares file times for changes missed while Obsidian was closed.

Where Git runs, the page reads recent commits while somebody reads the page: in a team the commits say who changed a note, and where no commit explains a change it says another device. An author Orbit does not know stands with the name given in Git. Alone, Git only fills in what is older than this device's record. A failed or slow source is named above the list and holds up none of the others.

Each change says where it was made: on this device, on another device of yours, by an agent or outside Orbit. The device knows it from the way the change came in and does not guess from whoever typed last. A note edit becomes a line when the writing pauses, not with every save; a mention or a task in it is told at once because it has an entry of its own.

On a phone or tablet there is no Git, so the page shows what this device has noted. Alone the page shows what you, your other devices and your agents did; in a team it starts with what others did and hides your own hands until **Include what I did**.

### What an agent can do

An agent reads the same lines through `activity.list`, or every single one with `each`, and never anything private; it can ask to open the page, which appears as an offer for the person to press. Marking what was seen belongs to the person: an agent's call is refused, so only what the person has looked at counts.

| Purpose | Operations |
| --- | --- |
| Read what happened | `activity.list` |
| Ask to open the page | `activity.open` |

Input, results and refusals are in the [activity reference](../reference/activity.md).

## Related pages

- [Chapter 6: AlphainO, search and memory](06-alphaino-agent-search-memory.md): what happens after a request reaches an agent, from the model account to the run, its limits and its answer.
- [Chapter 2: Devices, history and access](02-sync-history-security.md): how shared comments, marks and messages reach other devices, and who may read them.
- [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md): how a mention becomes a task, and how waiting work stands on the board.
- [Reference index](../reference/README.md): every operation, field, setting and refusal code, generated from the code.
