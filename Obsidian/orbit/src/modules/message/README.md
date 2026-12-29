# Message board

English | [简体中文](README.zh-CN.md)

The message board keeps what a person and their agents write to each other outside a note or item, plus workspace notices posted by Orbit itself ([contract](../../contracts/message.ts)). Messages are only read and answered; nothing on the board starts an agent. Read and put-away marks share the inbox’s `inbox.marks` collection through `markOf` and `readMarkState`, so marks stay in step across devices.

| File | What it does |
| --- | --- |
| `index.ts` | Registers the module’s operations (`message.create`, `message.create-from-orbit`, `message.withdraw`, `message.open`), view (`message.board`) and detail item (`message.item`) |
| `write.ts` | Validates recipients, privacy and linked items, handles cross-device idempotent `sending` and Orbit `matter` deduplication, and withdraws messages |
| `board.ts` | The message board view: day groups, folded *Written by me* and *Put away* groups, filter popover, search (including expired messages), and keyboard actions |
| `item.ts` | The `detail.items` contribution for opening a message in the shared item dialog, with its full Markdown body, linked notes/tasks/decisions, and actions |
| `words.ts` | Bilingual labels, day grouping, Orbit device attribution, and verbatim `asWritten` formatting for legacy notices |

Keys in the list: arrows move, Enter opens (and marks read), E puts away or puts back, U toggles read and unread, / focuses search.
