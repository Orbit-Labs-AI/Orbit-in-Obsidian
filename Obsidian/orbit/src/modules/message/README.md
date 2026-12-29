# Message board

English | [简体中文](README.zh-CN.md)

The message board keeps what a person and their agents write to each other outside a note or item, plus workspace notices posted by Orbit itself ([contract](../../contracts/message.ts)). Messages are only read and answered; nothing on the board starts an agent. Read and put-away marks share the inbox’s `inbox.marks` collection through `markOf` and `readMarkState`, so marks stay in step across devices.

| File | What it does |
| --- | --- |
| `index.ts` | Registers the operations (`message.create`, `message.create-from-orbit`, `message.get`, `message.list`, `message.withdraw`, `message.open`, `message.set-draft`), the board (`message.board`), the writing dialog (`message.new`), the detail item (`message.item`) and the inbox gift (`message.waiting`) |
| `read.ts` | Scoped reading and paging (`message.list`, `message.get`) enforced strictly by `concernOf`, with live reference resolution and refusal on stale cursors |
| `waiting.ts` | Gives unread messages addressed to the person to `inbox.waiting` so they stand in the Inbox until read and leave once marked read |
| `write.ts` | Checks recipients, privacy and links, saves draft choices on this device, and handles withdrawal. One `sending` key or Orbit `matter` makes one message, even on retry. |
| `compose.ts` | Opens the shared Markdown editor with `draftOf`, restores the recipients, title and days, and reports what is known about delivery without claiming anyone read the message |
| `recipients.ts` | Combines agents on your devices with those seen in messages. You can also choose yourself. If only one agent is known, it is selected for you. |
| `board.ts` | The message board view: day groups, folded *Written by me* and *Put away* groups, filter popover, search (including expired messages), and keyboard actions |
| `item.ts` | The `detail.items` contribution for opening a message in the shared item dialog, with its full Markdown body, linked notes/tasks/decisions, and actions |
| `words.ts` | Bilingual labels, day grouping, Orbit device attribution, and verbatim `asWritten` formatting for legacy notices |
| `old.ts`, `old-format.ts` | Import notices and addresses through `message.old`. [Notify](../notify/old.ts) supplies the current device’s Personal reports and old settings. |

An incomplete or conflicting address keeps the notice hidden. Retrying with a matching address fills in the same record. Only a confirmed recipient sees a Team notice written after the move in the Inbox. Importing it again adds no second entry and starts no agent.

Personal reports are private. Only the owner in a solo workspace can read them. The device copy takes precedence over settings for the same ID. Delivery status and read marks are separate. Orbit leaves the old files untouched and does not put the reports in the new synced settings.

Use “Write a message” on the board or in the command palette (`orbit:message.create`). The first words become the title unless you add one. “Advanced” lets you change how long the message stays on the board (1 to 90 days, default 30). After that you can still find it by search or a link.

Press Ctrl+Enter to send (Command+Enter on Mac). Closing the dialog or restarting Obsidian keeps the draft on this device. A refusal leaves it open for correction. Sending does not start an agent.

Keys in the list: arrows move, Enter opens (and marks read), E puts away or puts back, U toggles read and unread, / focuses search.

### Agent notice example

An agent that wants to notify or tell its person something calls `message.create` once without `to`; the notice appears in the Inbox until read and stays on the board afterwards:

```json
{
  "operation": "message.create",
  "input": {
    "title": "Harbour links checked",
    "text": "All 214 links resolve cleanly.",
    "notes": ["Docs/Harbour guide.md"]
  }
}
```
