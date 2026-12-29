# Message board

English | [简体中文](README.zh-CN.md)

The message board keeps what a person and their agents write to each other outside a note or item, plus workspace notices posted by Orbit itself ([contract](../../contracts/message.ts)). Messages are only read and answered; nothing on the board starts an agent. Read and put-away marks share the inbox’s `inbox.marks` collection through `markOf` and `readMarkState`, so marks stay in step across devices.

| File | What it does |
| --- | --- |
| `index.ts` | Registers the operations (`message.create`, `message.create-from-orbit`, `message.get`, `message.list`, `message.withdraw`, `message.open`, `message.set-draft`, `message.confirm-co-sender`, `message.got-it`, `message.ask-people`, `message.end-waiting`), the board (`message.board`), the writing dialog (`message.new`), the note block (`message.block`), the detail item (`message.item`) and the inbox gift (`message.waiting`) |
| `answers.ts` | Registers `message.answers` on `comment.items` so only authorized readers can discuss a message and unauthorized agents always receive `missing` |
| `asking.ts` | Follows `message.withdrawn` and stops active agent requests on this device for the withdrawn message |
| `rules.ts` | Supplies synchronous `access` record rules for messages, co-sender confirmations, Got it acknowledgements, and reply waits |
| `blocks.ts` | Registers the `messages` note block (`message.block`) so each reader sees only their own matching messages and opens one in the detail dialog |
| `read.ts` | Scoped reading and paging (`message.list`, `message.get`) enforced strictly by `concernOf`, with live reference resolution, waiting filters, co-senders, Got it, and refusal on stale cursors |
| `waiting.ts` | Gives active unread messages, reply requests and pending co-sender invitations to `inbox.waiting`, and resolves visible non-expired board messages for `inbox.update` without polluting Inbox lists |
| `write.ts` | Checks recipients, co-senders, reply requests, privacy and links, saves draft choices on this device, records Got it acknowledgements, and handles withdrawal. One `sending` key or Orbit `matter` makes one message, even on retry. |
| `compose.ts` | Opens the shared Markdown editor with `draftOf`, restores the recipients, title and days, and reports what is known about delivery without claiming anyone read the message |
| `recipients.ts` | Discovers solo recipients (your agents and yourself) and team recipients (everyone without agents, members, agents and `agents-of` patterns). |
| `board.ts` | The message board view: Orbit release updates sharing Inbox read marks, day groups, folded *Written by me* and *Put away* groups, waiting and unread filters, search (including expired messages), and keyboard actions |
| `item.ts` | The `detail.items` contribution for opening a message in the shared item dialog, with its full Markdown body, linked notes/tasks/decisions, confirmed co-senders, Got it, waiting status and actions |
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
