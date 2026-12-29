# Inbox

English | [简体中文](README.zh-CN.md)

The inbox lists in the right sidebar what waits for a person and goes away when he acts. It owns none of these matters. Each module says through the point `inbox.waiting` ([contract](../../contracts/inbox.ts)) what waits in it; the inbox stores only what was read, put away or put off.

| File | What it does |
| --- | --- |
| `entries.ts` | Asks every source, lays the marks over the answers, sorts, searches, and sets one alarm for the next moment at which the clock changes the list |
| `index.ts` | The operations `inbox.list`, `inbox.count-waiting`, `inbox.update` and `inbox.open` |
| `page.ts` | The view |
| [`task/waiting.ts`](../task/waiting.ts), [`comment/waiting.ts`](../comment/waiting.ts) | What waits in tasks and in threads |

To let a module take part, give a `WaitingSource`. `read` returns the complete list and writes nothing. `round` names what makes an entry wait anew: a mark counts for one round only, so a new reply comes back unread even after the entry was put away. `next` is the moment at which the clock alone changes the list.

Keys in the list: arrows move, Enter opens, R replies, E puts away or back, U changes read and unread, S puts off, / searches.
