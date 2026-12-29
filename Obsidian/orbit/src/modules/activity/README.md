# Activity

English | [简体中文](README.zh-CN.md)

Activity shows what has happened in the vault, newest first: to notes, tasks, comments, decisions, reviews and projects, by the person, his other devices, his agents and, in a team, by others. It asks for nothing and counts nothing. Whoever knows of something says so through the point `activity.happened` ([contract](../../contracts/activity.ts)). Activity itself keeps two records, both only on the device: when the person last looked (`activity.here`), and which notes have changed (`activity.notes`), because an edit of a note is no act of Orbit.

| File | What it does |
| --- | --- |
| `acts.ts` | Reads the acts of the log through `Archive.past` and names each change with the event that its module declares. Where several events fit, a state that was reached comes before a field that was changed |
| `records.ts` | Shows imported task changes with their original author and time, using the record snapshot only when there is no matching history entry |
| `old.ts` | Reads Team and Personal task history and the recognized Personal device’s private note log. Reports unreadable records and leaves the sources in place |
| `notes.ts` | Hears of every file that changes. Once the writing has paused for 30 seconds, it notes which note it was, when, and where the change came from, and never a word of it. At the start it finds by the time of each file what has changed while Obsidian was closed |
| `commits.ts` | What Git knows of the notes: in a team what others have committed, and for everybody what is older than the record of this device. It asks Git only while somebody reads that far |
| `things.ts` | What a line is about: its title, its place, whether it is private, whether it concerns the person, and what a press opens |
| `merge.ts` | One order for several sources, pages without a line twice or lost, one line for several changes, and what an open page has read so far |
| `index.ts` | The operations `activity.list`, `activity.mark-seen`, `activity.open` (with command and `activity.link`). A tab that was open when Obsidian closed comes back at the next start with its filters. |
| `page.ts` | The page with its filters, its groups and the marks of the visit |

To let a module take part, give a `HappenedSource`. `read` answers from a given place back, later `at` first and then `line` from z to a, and starts nothing before somebody asks. No other source may use the same `line` for something else. `since` says from when on nothing is missing. `reached` says how far the source has read when it found nothing on the way. A source that fails or is slow is named above the list and holds up none of the others; the page then asks again and waits for the slow one.

What somebody did to one item on one day is one line, named after what says the most and still holds. Five and more items to which he did the same in one go are one line as well. Such a line opens to each of them. An agent that calls `activity.list` gets the same lines, or every single one with `each`, and nothing that is private.

Live edits are grouped by note, day and author. The device keeps up to 120 days and 10,000 entries. `activity.take-over` keeps each Personal note change separately under its original date and path so that retrying the import neither duplicates it nor changes a live edit. Only the person on that device can see those entries. When the log is full, the remaining entries stay in the original file.

In a team this device only knows that a change has come in. Where Git can be read, the commits say who made it, and what no commit explains stands as “Another device”. An author whom Orbit doesn’t know stands as `git:` and the name he gave Git. If Git fails, the page names it in words and shows what the device has noted; alone, where Git isn’t set up, there is nothing older to tell and nothing is said. Whoever asks by itself, such as notify, leaves out `git`, and no program starts. A change of properties alone makes no line where Git shows both texts; the record of the device can’t tell it from any other edit, because it holds no text.

In a team the page leaves out what the person did with his own hands until he turns on “Include what I did” or chooses who (`asksFor`). Alone everything stands there. `since` is where the record begins; `partial` says that something hasn’t arrived yet and may belong anywhere in the list.

New is what has come to this device since the last visit, also if it was made earlier. The marks go when the person leaves after the page was in sight for five seconds with nothing filtered out, or at once with “Mark everything as seen”.

Keys in the list: arrows move, Enter opens, Right and Left open and fold a line that stands for several, / searches.
