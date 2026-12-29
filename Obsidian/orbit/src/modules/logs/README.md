# Logs and state

English | [简体中文](README.zh-CN.md)

What Orbit and its agents did, and what stands still right now. The acts of a workspace stay in the store's log. This module keeps only what nobody else does: the errors and refusals of this device, and the trace of each agent run ([contract](../../contracts/logs.ts)).

| File | What it does |
| --- | --- |
| `store.ts` | Writes both logs of this device within their limits and empties them on a press of the person |
| `sanitize.ts` | Takes keys and passwords out of a text, shortens it and gives paths one spelling |
| `state.ts` | `logs.state`: asks every source, puts the most urgent first and names each source that could not answer. A read failure leaves a private incident without the raw error text |
| `kernel-state.ts` | The modules that could not start, each once with those that stand still because of it |
| `read.ts` | Restricts device records to the owner, pages a day by time and ID, and reports when workspace history is unavailable |
| `wire.ts` | Connects error codes, agent run summaries, model usage and current sync status. The kernel does not forward error text |
| `report.ts` | Builds a report of at most 128,000 UTF-8 bytes. Names and contents are separate opt-ins, neither available to agents |
| `index.ts` | The operations. Only the module's own voice writes the two logs; it guards nobody, so a log that can't start takes nothing else with it |
| `page/index.ts` | The view: one line with the title, the switch between Log and State and the day |
| `page/log-view.ts` | The list of one day with Undo on its rows. Search and filters clear independently. On a narrow screen, a collapsed query appears once as a removable chip. Kinds, people, items, neighbouring days, the report and emptying this device's logs stand behind **More** |
| `page/run-detail.ts` | One agent run beside the list from 900 px on, else in its place: the question, one sentence of facts, what it wrote, and folded what it read |
| `page/state-view.ts` | What stands still first, with one button beside it; it only points at the inbox |
| `page/report-dialog.ts` | The report, word for word as it will be copied; names and contents are in it only when ticked |
| `page/here.ts`, `../../ui/logs.ts` | What both sides share: names, steps, Undo and what is said when something fails; the parts that no other page has |

To show what a module has running, waiting, syncing or blocked, give a `StateSource` to the point `logs.state-sources`; [`store/logs-source.ts`](../store/logs-source.ts) is the shortest one. `read` returns all its entries and writes nothing. Records that it looks at refresh the state by themselves. For anything else, name in `changes` the signals after which it is read again; nothing is asked on a clock. Mark an entry `private` if it says something that others must not read: an answer that others see never gets it. `logs.state-changed` tells everybody who shows the state.

What a person has to decide does not belong here. Give it to `inbox.waiting`, so that it waits in one place.

A source that throws or gives something malformed is named in `missing` and written down once in the log of errors; the other sources still answer.

Keys in the log: arrows move, Enter opens, U undoes, R opens the run, Escape closes it, / searches. The page reads only through the operations. To empty the two logs it gets their revisions from the module, never what stands in them.
