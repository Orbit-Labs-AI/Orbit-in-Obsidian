# Inbox

English | [简体中文](README.zh-CN.md)

The inbox lists in the right sidebar what waits for a person and goes away when he acts. It owns none of these matters. Each module says through the point `inbox.waiting` ([contract](../../contracts/inbox.ts)) what waits in it; the inbox stores only what was read, put away or put off, plus a device-local cached view for instant open.

| File | What it does |
| --- | --- |
| `entries.ts` | Asks every source, lays the marks over the answers, sorts into one list (due first, then longest waiting), searches, tracks cached views and leaving flushes, and sets one alarm for the next moment at which the clock changes the list |
| `index.ts` | The operations `inbox.list`, `inbox.count-waiting`, `inbox.count-panels`, `inbox.update`, `inbox.save-snapshot`, `inbox.ring` and `inbox.open` (with command, ribbon and `inbox.link`) |
| `mentions.ts` | Filter by note and decision in **More**, optionally omit broadcasts in a team, and keep each conversion error with the affected round until dismissed. Opening a mention does not mark it read |
| `page.ts` | One list with expandable excerpts, a count beside Put away and an inline deadline picker. Show the most urgent notice first, indicate refresh beside the title and save pending changes on leaving. |
| [`task/waiting.ts`](../task/waiting.ts), [`comment/waiting.ts`](../comment/waiting.ts) | What waits in tasks (including `deadline` and edit-sensitive rounds) and in threads |

To let a module take part, give a `WaitingSource`. `read` returns the complete list and writes nothing, and every entry declares `private`. `round` names what makes an entry wait anew: a mark counts for one round only, so a new reply or substantive task edit comes back unread even after the entry was put away, while rank changes do not. `next` is the moment at which the clock alone changes the list. `countForBoard` and `inbox.count-panels` share the panel mapping (`task`, `decision`, `review` including `revise`, `mentions`, `discussions`, `notices`) with the board.

Keys in the list: arrows move, Enter opens, R replies, D sets or changes the due date, E puts away or back, U changes read and unread, S puts off, / searches.
