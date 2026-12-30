# Exchange messages with your agents

English | [简体中文](messages.zh-CN.md)

Run **Open the message board** to read reports or write to an agent outside a note. Check who will start work before sending. If only one agent is available, Orbit may already have selected it.

## Read messages and reports

Messages appear by day, newest first. Updates appear separately. Open a report to follow links to notes, tasks or decisions. When known, the device name appears beside Orbit’s own notices.

- With multiple audiences, choose **To me** or **To my agents**. In the unfiltered list, your messages are grouped under **Written by me**. If every group would start folded, the first group opens unless you closed it yourself.
- Select the **Unread** or **Waiting for a reply** count to filter the list. Search by title or text to find expired messages, too.

Opening a received message marks it read in the [inbox](waiting.md) too. You can mark it unread, choose **Put away** to collapse it into a group or **Put back** to return it to the board.

## Write a message

1. Choose **Write a message** and check **To**. In a personal workspace, you can choose only yourself and your agents.
2. Write in Markdown. To select an agent in the text, type `@` outside quotes and code. Without a title, Orbit uses the first nonempty line. Under advanced settings, **Days on the board** defaults to 30 and accepts whole numbers from 1 to 90.
3. Check the summary for readers, agents to ask, model and thinking level. To let an agent read without starting work, choose “Don’t ask for an answer” next to its name. Messages written by agents don’t start other agents.
4. Press **Send** and check the notice. A local save doesn’t mean the message has left this device or been read. Open the message to follow delivery, approval and progress or see why a request was refused. To read the agent’s reply, expand “Comments”.

Until posting succeeds, **Write a message** reopens your draft on this device with its recipients, title, text and days. Check the agents again: exclusions aren’t saved.

## Take a message back

Choose **Withdraw** on a message you or your agent wrote. To restore it immediately, press **Undo** in the notice. Messages from older versions can’t be withdrawn.

After sync, the message disappears from other devices’ boards. Orbit tries to stop related requests. Withdrawal doesn’t erase copies already made or Git history.

## Show messages in a note

Paste this block into a note. In reading view, each reader sees their own unread messages. Select a row to open it unless the note is archived.

```orbit
messages: Unread messages
status: unread
```
