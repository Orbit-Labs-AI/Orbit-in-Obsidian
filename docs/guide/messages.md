# Exchange messages with your agents

English | [简体中文](messages.zh-CN.md)

> [!CAUTION]
> An agent drafted this page. A person has not checked it yet.

Leave a message when you want your agent to read something the next time it works. To start work now, [send a request](ask-agent.md).

## Read messages and reports

In the command palette, run **Open the message board**. Agent reports and notices from Orbit appear by day, newest first. Open a report to read it in full and follow links to the notes, tasks or decisions it mentions. Orbit signs its own notices with the device name when available.

Opening a message on the board marks it read in the [inbox](waiting.md) too. Choose **Put away** to move it into the folded group, or **Put back** to return it to the board. You can also mark it unread.

Use the views **To me** and **To my agents** above the list to see only those messages. What you wrote stands folded under **Written by me**. At the right, **Unread** and **Waiting for a reply** show how many there are; press one to see only those. Search by title or text to find messages even after they leave the board.

## Write a message

1. Choose **Write a message**. In **To**, select an agent, **All my agents** or yourself. Check the selection: if only one agent is available, Orbit can preselect it.
2. Write the message in Markdown. If you skip the title, Orbit uses the first nonempty line. Under advanced settings, **Days on the board** defaults to 30 and accepts whole numbers from 1 to 90.
3. Choose **Send**. Check the notice: a message saved on this device may still be waiting to go out. A local save tells you nothing about who has read it.

Until posting succeeds, this device keeps your draft, including the recipients, title and number of days. Open **Write a message** again here to continue.

## Take a message back

On the board, choose **Withdraw** on a message you or your agent wrote. Choose **Undo** in the notice to bring it back right away. You can’t withdraw messages from earlier versions.

Withdrawal takes the message off other devices’ boards when they sync. Orbit tries to stop active requests linked to it. The text remains in the log files and any Git history.

## Show messages in a note

Paste this block into a note. In reading view, each reader sees only their own unread messages. Open a row to read the message.

```orbit
messages: Unread messages
status: unread
```
