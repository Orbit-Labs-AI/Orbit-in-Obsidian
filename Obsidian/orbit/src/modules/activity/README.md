# Activity

English | [简体中文](README.zh-CN.md)

Activity shows what has happened in the vault, newest first: to tasks, comments, decisions, reviews and projects, by the person, his other devices, his agents and, in a team, by others. It asks for nothing and counts nothing. It keeps no log. Whoever knows of something says so through the point `activity.happened` ([contract](../../contracts/activity.ts)). The only record of its own is when the person last looked, and that stays on the device.

| File | What it does |
| --- | --- |
| `acts.ts` | Reads the acts of the log through `Archive.past` and names each change with the event that its module declares. Where several events fit, a state that was reached comes before a field that was changed |
| `records.ts` | Tells when records that were brought over from the old version were made and last changed, at their own time. In a vault that was never moved it does nothing |
| `things.ts` | What a line is about: its title, its place, whether it is private, whether it concerns the person, and what a press opens |
| `merge.ts` | One order for several sources, pages without a line twice or lost, one line for several changes, and what an open page has read so far |
| `index.ts` | The operations `activity.list`, `activity.mark-seen` and `activity.open` (with command and `activity.link`) |
| `page.ts` | The page with its filters, its groups and the marks of the visit |

To let a module take part, give a `HappenedSource`. `read` answers from a given place back, later `at` first and then `line` from z to a, and starts nothing before somebody asks. No other source may use the same `line` for something else. `since` says from when on nothing is missing. `reached` says how far the source has read when it found nothing on the way. A source that fails or is slow is named above the list and holds up none of the others; the page then asks again and waits for the slow one.

What somebody did to one item on one day is one line, named after what says the most and still holds. Five and more items to which he did the same in one go are one line as well. Such a line opens to each of them. An agent that calls `activity.list` gets the same lines, or every single one with `each`, and nothing that is private.

In a team the page leaves out what the person did with his own hands until he turns on “Include what I did” or chooses who (`asksFor`). Alone everything stands there. `since` is where the record begins; `partial` says that something hasn’t arrived yet and may belong anywhere in the list.

New is what has come to this device since the last visit, also if it was made earlier. The marks go when the person leaves after the page was in sight for five seconds with nothing filtered out, or at once with “Mark everything as seen”.

Keys in the list: arrows move, Enter opens, Right and Left open and fold a line that stands for several, / searches.
