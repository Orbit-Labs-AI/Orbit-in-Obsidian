# Orbit reference

English | [简体中文](README.zh-CN.md)

Generated from module contracts, feature lists, settings and glossary. Regenerate with `npm run docs:reference`. Do not edit by hand.

## Reference pages

| Page | Contents |
| --- | --- |
| [What works where](platforms.md) | Platform differences on macOS, Windows, Linux, tablet and phone, and features not yet stated. |
| [Error codes](errors.md) | Kernel refusal codes and operation refusal codes declared in contracts. |
| [What is called differently](renamed.md) | Former command, setting, operation, record, view, link and feature names and what replaced them. |
| [Words](words.md) | Shared interface and internal terms, their meanings, and words to avoid. |

## Modules

| Module | Name | What it does | Needs | Availability | Platforms |
| --- | --- | --- | --- | --- | --- |
| [`access`](access.md) | Permissions | Says who may change a folder, a note or a record, and asks the same rules before a change, an undo or a choice between versions. | [`identity`](identity.md), [`ops`](ops.md) | Always on | 28 all, 6 different |
| [`activity`](activity.md) | Activity | Shows what has happened in the vault, one thing after the other, and marks what is new since your last visit. | `events` | Optional | 11 all, 1 different |
| [`agent`](agent.md) | Agents | Hands a request that the person confirmed to the agent on this device and says truly how far it came. | [`context`](context.md), [`identity`](identity.md), [`ops`](ops.md) | Optional | 15 all, 2 different |
| [`alphaino`](alphaino.md) | AlphainO | The agent that lives in Orbit: reads what the question is about and writes the answer through the chosen model. | [`context`](context.md), [`logs`](logs.md), [`model`](model.md), [`ops`](ops.md) | Optional | 12 all, 2 different |
| [`anchor`](anchor.md) | Anchors | Finds the passage of a comment again after the text has changed. | [`docmodel`](docmodel.md), [`history`](history.md) | Optional | 11 all, 1 different |
| [`auth`](auth.md) | Accounts | Connects model providers and keeps the keys in the keychain. | `host`, [`identity`](identity.md) | Optional | 11 all, 2 different |
| [`board`](board.md) | Board | Tasks as Today, list, table and columns. | [`detail`](detail.md), [`task`](task.md) | Optional | 36 all, 5 different |
| [`calendar`](calendar.md) | Calendar and reminders | Puts what has a date on its day, and reminds you in time. | [`identity`](identity.md), [`store`](store.md) | Optional | 11 all, 2 different |
| [`card`](card.md) | Link cards | Recognizes, fetches and caches X, GitHub and web page links as structured cards. | [`docmodel`](docmodel.md) | Optional | 12 all, 12 different |
| [`cite`](cite.md) | Citations | References are kept once, cited after a few letters, and listed at the end of the note in a way that reads well without Orbit. | [`docmodel`](docmodel.md) | Optional | 16 all, 1 different |
| [`comment`](comment.md) | Comments | Keeps threads on a note, block, passage or several notes. | [`identity`](identity.md), [`store`](store.md) | Optional | 23 all, 3 different |
| [`component`](component.md) | Component framework | Turns a few lines in a note into something to look at, press and fill in. | [`docmodel`](docmodel.md) | Always on | 10 all |
| [`compose`](compose.md) | Block reuse | Moves, splits, joins and reuses text across notes; footnotes, links, threads and tasks go along. | [`docmodel`](docmodel.md), [`document`](document.md) | Optional | 10 all, 3 different |
| [`config`](config.md) | Settings | One entry, one page for each kind, found in one's own words. | [`runtime`](runtime.md), [`store`](store.md) | Always on | 14 all, 2 different |
| [`context`](context.md) | Context | Builds a citable, revision-checked packet for a request from a note, passage, comment or task. Rechecks each file’s location and sharing scope and keeps private passages out of colleagues’ requests. | [`docmodel`](docmodel.md), [`ops`](ops.md), [`search`](search.md) | Optional | 4 all |
| [`decision`](decision.md) | Decisions | Keeps questions to decide with their options, outcome and reason, so that they can be looked up later. | [`detail`](detail.md), [`task`](task.md) | Optional | 37 all |
| [`delivery`](delivery.md) | Remote requests | Ask an agent on one device to answer a shared comment or message and see its receipts. | [`identity`](identity.md), [`store`](store.md), [`sync`](sync.md) | Optional | 7 all |
| [`detail`](detail.md) | Details | Opens any item in one dialog, the same from everywhere. | [`editor`](editor.md) | Optional | 11 all, 2 different |
| [`diagram`](diagram.md) | Diagrams | Draws Mermaid diagrams in the workspace's colors, heatmaps and folder maps, and checks syntax. | [`component`](component.md) | Optional | 13 all, 4 different |
| [`docmodel`](docmodel.md) | Document model | Reads notes as blocks and is the only one that writes into them, exactly where it was meant. | [`runtime`](runtime.md), [`store`](store.md) | Always on | 13 all |
| [`document`](document.md) | Notes and files | Gives a file a lasting key when its sharing scope is known. A private path never goes into a shared key. | [`docmodel`](docmodel.md), [`store`](store.md) | Always on | 9 all, 1 different |
| [`editor`](editor.md) | Editor | Provides one rich text field and device-local drafts for notes, dialogs, comments, tasks, and chats. | [`component`](component.md), [`docmodel`](docmodel.md) | Always on | 8 all, 2 different |
| [`embed`](embed.md) | Embedded items | Lets tasks, decisions, and threads appear directly in a note, with their title and state kept up to date. | [`detail`](detail.md), [`docmodel`](docmodel.md) | Optional | 9 all, 2 different |
| `events` | Event stream | Tells every reader what has been committed, in the order of each device, and lets a reader go on from its last position. | [`runtime`](runtime.md) | — | 2 all |
| [`export`](export.md) | Export | Turns a note into good-looking PDF, Word and Markdown, with live parts frozen. | [`component`](component.md), [`docmodel`](docmodel.md) | Always on | 7 all, 10 different |
| [`flow`](flow.md) | Flows and automations | Versioned flow templates with approval gates, emergency exceptions and declarative rules, beside automations that ask your agent when something happens. | [`access`](access.md), [`agent`](agent.md), [`task`](task.md) | Optional | 6 all |
| [`flow-gate`](flow-gate.md) | Project gate guard | Keeps task completion, project close and note publishing guarded on projects bound to a template, even when the flow interface is switched off. | — | Always on | 1 all |
| [`forge`](forge.md) | GitHub | Read project issues and pull requests, link them to tasks, and publish notes to GitHub. | [`auth`](auth.md), [`document`](document.md), [`identity`](identity.md), [`project`](project.md), [`task`](task.md) | Optional | 34 all, 4 different |
| [`genui`](genui.md) | Interactive blocks | Charts, numbers, contents, buttons and forms in a note, and ways to insert and change them. | [`component`](component.md), [`ops`](ops.md), [`ui`](ui.md) | Optional | 9 all |
| [`git`](git.md) | Git | Uses Git to sync or to keep a separate backup and shows saved states and worktrees. | [`guard`](guard.md), `host`, [`sync`](sync.md) | Optional | 27 different |
| [`graph`](graph.md) | Relations | Knows what belongs to what and what waits for what, and draws it from beginning to end. | [`board`](board.md), [`detail`](detail.md), [`task`](task.md) | Optional | 13 all, 2 different |
| [`guard`](guard.md) | Protection | Keep files private and check unexpected deletions. | `host`, [`ops`](ops.md) | Always on | 8 all, 10 different |
| [`history`](history.md) | History | Shows how a note came to be what it is and brings back what it was. | [`docmodel`](docmodel.md) | Optional | 7 all, 1 different |
| `host` | Host adapter | Is the only door to Obsidian, files, processes, the network, keys and the platform. | `jobs`, [`runtime`](runtime.md) | — | 3 all, 4 different |
| [`identity`](identity.md) | Identity | Who acts here: I, my devices and my agents. | `host`, [`store`](store.md) | Always on | 19 all, 1 different |
| [`inbox`](inbox.md) | Inbox | Lists what waits for you, and remembers what you have read, put away, or snoozed. | [`identity`](identity.md), [`store`](store.md) | Optional | 33 all |
| `jobs` | Scheduler | Runs background work on an event, a deadline or a request, within limits for Git, network, disk and models. | [`runtime`](runtime.md) | — | 3 all, 1 different |
| [`layout`](layout.md) | Window layout | Sets text width, default tabs and team layouts, and customizes the ribbon and status bar. | [`ui`](ui.md) | Optional | 4 all, 4 different |
| [`lifecycle`](lifecycle.md) | Archive and delete | Archives, deletes and restores files together with what belongs to them. | [`document`](document.md) | Optional | 10 all, 1 different |
| [`lint`](lint.md) | Note checks | Lists what is broken in a note and repairs it when you ask. | [`docmodel`](docmodel.md) | Optional | 10 all |
| [`logs`](logs.md) | Logs and state | Shows by program what agents and modules did and where each piece of work stands right now, for both people and agents. | `events`, [`store`](store.md) | Optional | 5 all, 1 different |
| [`memory`](memory.md) | Memory | Keeps what is worth knowing about people, projects, times and more, each with its source, and hands it to your agent when you ask. | [`detail`](detail.md) | Optional | 15 all |
| [`mention`](mention.md) | Mention | Turns an @ into a person, an agent, a note, an item or a tool, and hands requests to agents. | [`docmodel`](docmodel.md), [`identity`](identity.md) | Optional | 16 all, 1 different |
| [`message`](message.md) | Message board | What you and your agents write to each other. | [`detail`](detail.md), [`document`](document.md), [`editor`](editor.md), [`inbox`](inbox.md) | Optional | 21 all |
| [`metrics`](metrics.md) | Statistics | Counts writing, tasks, comments, decisions and reviews, each number with its definition. | `events`, [`store`](store.md), [`ui`](ui.md) | Optional | 39 all, 3 different |
| [`model`](model.md) | Models | Says which model is used, through which account and within which limits. | [`auth`](auth.md), `host` | Optional | 8 all, 2 different |
| [`notify`](notify.md) | Notifications | Tells you with a banner of the system what waits for you while you aren’t looking at Obsidian, and each thing only once. | `events`, [`inbox`](inbox.md) | Optional | 14 all, 6 different |
| [`obsidian-sync`](obsidian-sync.md) | Obsidian Sync | Shows Obsidian Sync status and limits on this device. | `host`, [`sync`](sync.md) | Optional; Personal space | 4 all |
| [`ops`](ops.md) | Operations | Declares every operation once and checks, runs and records each call, whoever makes it. | [`runtime`](runtime.md) | — | 9 all |
| [`project`](project.md) | Projects | Tasks and notes of one goal. | [`detail`](detail.md) | Optional | 11 all, 1 different |
| [`property`](property.md) | Properties | Reads, writes and tidies the properties at the head of a note after the workspace's own scheme. | [`access`](access.md), [`docmodel`](docmodel.md), [`document`](document.md) | Optional | 11 all, 1 different |
| [`review`](review.md) | Reviews | Tracks review rounds on a note by its lasting file key, approves one version, requests changes with a reason, and flags later edits without Git. | [`detail`](detail.md), [`document`](document.md), [`editor`](editor.md) | Optional | 26 all, 2 different |
| [`runtime`](runtime.md) | Runtime | Reads what each module declares and starts or stops modules in the order of their needs, by kind of workspace, platform and choice. | — | — | 9 all |
| [`search`](search.md) | Search | Finds things in notes, attachments, tasks and comments. You and your agents use the same search. | [`docmodel`](docmodel.md), `jobs`, [`model`](model.md), [`store`](store.md) | Optional | 16 all, 6 different |
| [`split`](split.md) | Split view | Lists vault files in collapsible panes separated into Human and Agent sections without moving files on disk. | [`ui`](ui.md) | Optional | 22 all, 4 different |
| [`store`](store.md) | Store and records | Inspect store health, capacity, layout and collection catalog, maintain the store guide note, and permanently erase private records and authorized shared tasks and comments. | `host`, `jobs`, [`runtime`](runtime.md) | Optional | 35 all |
| [`sync`](sync.md) | Sync and backup | Keeps the devices of one vault in step and says truthfully where each file has arrived. | [`docmodel`](docmodel.md) | Optional | 21 all, 11 different |
| [`system`](system.md) | Diagnostics and maintenance | Explains what needs attention and what you can do. | [`runtime`](runtime.md), [`store`](store.md) | Optional | 12 all, 19 different |
| [`task`](task.md) | Tasks | Tasks with state, day, subtasks and what they wait for. | [`anchor`](anchor.md), [`detail`](detail.md) | Optional | 51 all, 1 different |
| [`telemetry`](telemetry.md) | Usage data | Sums up errors and use on this device and sends the sums in the background, never any content, unless it is switched off. | [`config`](config.md), `events`, `host` | Optional | 2 all, 1 different |
| [`template`](template.md) | Templates | Makes notes or parts of notes from templates, asks for the blanks first, makes the tasks along with them, and takes everything back in one step. | [`docmodel`](docmodel.md) | Optional | 13 all |
| [`tool`](tool.md) | Tools | Agents make reversible changes straight away and ask once only when a decision is yours. | [`agent`](agent.md) | Optional | 5 all, 1 different |
| [`transfer`](transfer.md) | Migration | Check legacy plugins and switch to the new Orbit on reload. | [`config`](config.md), `host`, [`store`](store.md) | Always on | 4 all, 9 different |
| [`ui`](ui.md) | UI kit | Orbit's interface and the look of the window. | [`runtime`](runtime.md) | Always on | 17 all, 1 different |
