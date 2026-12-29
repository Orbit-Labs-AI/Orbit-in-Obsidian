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
| [`access`](access.md) | Permissions | Checks the same rules before a change, an undo or a choice between versions. | [`identity`](identity.md), [`ops`](ops.md) | Always on | 32 not stated |
| [`activity`](activity.md) | Activity | Shows who changed what and when, people and agents. | `events` | — | — |
| [`agent`](agent.md) | Agents | Hands a request that the person confirmed to the agent on this device and says truly how far it came. | [`context`](context.md), [`identity`](identity.md), [`ops`](ops.md) | Optional | 15 all, 2 different |
| [`alphaino`](alphaino.md) | AlphainO | The agent that lives in Orbit: reads what the question is about and writes the answer through the chosen model. | [`context`](context.md), [`logs`](logs.md), [`model`](model.md), [`ops`](ops.md) | Optional | 12 all, 2 different |
| [`anchor`](anchor.md) | Anchors | Finds the passage of a comment again after the text has changed. | [`docmodel`](docmodel.md), [`history`](history.md) | Optional | 11 all, 1 different |
| [`auth`](auth.md) | Accounts | Connects model providers and keeps the keys in the keychain. | `host`, [`identity`](identity.md) | Optional | 4 all |
| [`board`](board.md) | Board | Tasks as Today, list, table and columns. | [`detail`](detail.md), [`task`](task.md) | Optional | 41 not stated |
| [`calendar`](calendar.md) | Calendar and reminders | Puts what has a date on its day, and reminds you in time. | [`identity`](identity.md), [`store`](store.md) | Optional | 11 all, 2 different |
| [`card`](card.md) | Link cards | Draws a link as a card with title, picture and facts of what it leads to. | `component`, `host` | — | — |
| `cite` | Citations | Keeps references, checks them and formats footnotes and bibliography. | [`docmodel`](docmodel.md), `host`, [`store`](store.md) | — | — |
| [`comment`](comment.md) | Comments | Keeps threads on a note, block, passage or several notes. | [`identity`](identity.md), [`store`](store.md) | Optional | 24 all, 2 different |
| `component` | Component framework | Gives blocks in a note one contract for live view, reading, export and text for agents. | [`docmodel`](docmodel.md), [`ui`](ui.md) | — | 10 not stated |
| [`compose`](compose.md) | Block reuse | Moves, splits, joins and reuses text across notes; footnotes, links, threads and tasks go along. | [`docmodel`](docmodel.md) | Optional | 10 all, 3 different |
| [`config`](config.md) | Settings | One entry, one page for each kind, found in one's own words. | [`runtime`](runtime.md), [`store`](store.md) | Always on | 16 not stated |
| [`context`](context.md) | Context | Builds a citable, revision-checked context packet for a local request from a note, passage, comment or task. | [`docmodel`](docmodel.md), `index`, [`ops`](ops.md) | Optional | 4 not stated |
| [`decision`](decision.md) | Decisions | Keeps questions to decide with their options, outcome and reason, so that they can be looked up later. | [`detail`](detail.md), [`task`](task.md) | Optional | 37 not stated |
| `delivery` | Delivery | Carries a request or message to another device over every way that exists, wakes the addressee and records how far it came. | [`identity`](identity.md), [`store`](store.md), [`sync`](sync.md) | — | 7 not stated |
| [`detail`](detail.md) | Details | Opens any item in one dialog, the same from everywhere. | [`editor`](editor.md) | Optional | 13 not stated |
| [`diagram`](diagram.md) | Diagrams | Draws Mermaid diagrams in the workspace's colors, heatmaps and folder maps, and checks syntax. | `component` | Optional | 15 all, 4 different |
| [`docmodel`](docmodel.md) | Document model | Reads notes as blocks and is the only one that writes into them, exactly where it was meant. | [`runtime`](runtime.md), [`store`](store.md) | Always on | 13 all |
| [`document`](document.md) | Notes and files | Gives a file a lasting key when its sharing scope is known. A private path never goes into a shared key. | [`docmodel`](docmodel.md), [`store`](store.md) | Always on | 10 not stated |
| [`editor`](editor.md) | Editor | Provides one rich text field and local drafts for notes, dialogs, comments, tasks and chats. | `component`, [`docmodel`](docmodel.md) | Always on | 8 all, 2 different |
| [`embed`](embed.md) | Embedded items | Lets tasks, decisions and threads stand in the text of a note, with their title and state always up to date. | [`detail`](detail.md), [`docmodel`](docmodel.md) | Optional | 9 all, 2 different |
| `events` | Event stream | Tells every reader what has been committed, in the order of each device, and lets a reader go on from its last position. | [`runtime`](runtime.md) | — | 2 all |
| [`export`](export.md) | Export | Turns a note into good-looking PDF, Word and Markdown, with live parts frozen. | `component`, [`docmodel`](docmodel.md) | Always on | 7 all, 13 different |
| `flow` | Flows and automation | Runs work through fixed steps and approvals, and rules of the kind: when this happens, do that. | [`decision`](decision.md), [`task`](task.md) | — | — |
| [`forge`](forge.md) | GitHub | Shows issues and pull requests of GitHub beside the notes they belong to. | [`auth`](auth.md), `host` | — | — |
| `genui` | Interactive blocks | Lets people and agents write buttons, forms, charts and panels in Markdown from one declared vocabulary. | `component`, [`ops`](ops.md), [`ui`](ui.md) | — | 9 not stated |
| [`git`](git.md) | Git | Commits, pulls, merges and pushes, as sync method or as live backup, with worktrees. | [`guard`](guard.md), `host`, [`sync`](sync.md) | — | 27 different |
| [`graph`](graph.md) | Relations | Knows what belongs to what and what waits for what, and draws it from beginning to end. | [`board`](board.md), [`detail`](detail.md), [`task`](task.md) | Optional | 13 all, 2 different |
| [`guard`](guard.md) | Protection | Keep files private and check unexpected deletions. | `host`, [`ops`](ops.md) | Always on | 17 not stated |
| [`history`](history.md) | Edit history | Gives versions, differences, moves and authors of a note from whichever source exists. | [`docmodel`](docmodel.md), `host` | — | 7 not stated |
| `host` | Host adapter | Is the only door to Obsidian, files, processes, the network, keys and the platform. | `jobs`, [`runtime`](runtime.md) | — | 4 all, 3 different |
| [`identity`](identity.md) | Identity | Who acts here: I, my devices and my agents. | `host`, [`store`](store.md) | Always on | 20 not stated |
| [`inbox`](inbox.md) | Inbox | Lists what waits for you, and remembers what you have read, put away or put off. | [`identity`](identity.md), [`store`](store.md) | Optional | 33 not stated |
| `index` | Index | Keeps text, properties, links, structure and times of the vault in step with every change. | [`docmodel`](docmodel.md), `jobs`, [`store`](store.md) | — | — |
| `jobs` | Scheduler | Runs background work on an event, a deadline or a request, within limits for Git, network, disk and models. | [`runtime`](runtime.md) | — | 3 all, 1 different |
| [`layout`](layout.md) | Window layout | Manages text width, default and cross-device tabs, non-destructive team sidebar offers, and unified menu, ribbon, and status bar hosts. | [`ui`](ui.md) | Optional | 8 not stated |
| [`lifecycle`](lifecycle.md) | Archive and delete | Archives, deletes and restores files together with what belongs to them. | [`document`](document.md) | Optional | 10 all, 1 different |
| `lint` | Note checks | Lists what is wrong in a note and repairs it on request. | [`docmodel`](docmodel.md) | — | — |
| [`logs`](logs.md) | Logs and state | Shows by program what agents and modules did and where each piece of work stands right now, for both people and agents. | `events`, [`store`](store.md) | Optional | 6 not stated |
| `memory` | Memory | Keeps what is worth knowing about people, projects, times and further themes, each with its source. | [`docmodel`](docmodel.md), `index` | — | — |
| [`mention`](mention.md) | Mention | Turns an @ into a person, an agent, a note, an item or a tool, and hands requests to agents. | [`docmodel`](docmodel.md), [`identity`](identity.md) | Optional | 16 all, 1 different |
| [`message`](message.md) | Message board | Holds topics and messages between people and agents, each seen by whom it concerns. | [`identity`](identity.md), [`store`](store.md) | — | 20 not stated |
| [`metrics`](metrics.md) | Statistics | Counts writing, tasks, comments, decisions and reviews, each number with its definition. | `events`, [`store`](store.md), [`ui`](ui.md) | Optional | 37 all, 3 different |
| [`model`](model.md) | Models | Says which model is used, through which account and within which limits. | [`auth`](auth.md), `host` | Optional | 8 all, 2 different |
| [`notify`](notify.md) | Notifications | Decides whether, when and why somebody is disturbed. | `events`, [`inbox`](inbox.md) | — | — |
| [`obsidian-sync`](obsidian-sync.md) | Obsidian Sync | Shows Obsidian Sync status and limits on this device. | `host`, [`sync`](sync.md) | Optional | 4 not stated |
| [`ops`](ops.md) | Operations | Declares every operation once and checks, runs and records each call, whoever makes it. | [`runtime`](runtime.md) | — | 9 all |
| [`project`](project.md) | Projects | Tasks and notes of one goal. | [`identity`](identity.md), [`store`](store.md) | Optional | 11 all, 1 different |
| [`property`](property.md) | Properties | Reads, writes and tidies the properties at the head of a note after the workspace's own scheme. | [`document`](document.md), [`identity`](identity.md) | Optional | 12 not stated |
| [`review`](review.md) | Reviews | Tracks review rounds on a note by its lasting file key, approves one version, requests changes with a reason, and flags later edits without Git. | [`detail`](detail.md), [`document`](document.md), [`editor`](editor.md) | Optional; Personal space | 26 all, 2 different |
| [`runtime`](runtime.md) | Runtime | Reads what each module declares and starts or stops modules in the order of their needs, by kind of workspace, platform and choice. | — | — | 9 all |
| `search` | Search | Finds notes, blocks and items by words, meaning, links and time, for people on one page and for agents by one operation. | `index` | — | — |
| `semantic` | Semantic index | Cuts notes, PDF, pictures and tables into excerpts and keeps their vectors in step with every change. | `index`, `jobs`, [`model`](model.md) | — | — |
| [`split`](split.md) | Split view | Lists the files in panes for people and agents. | [`ui`](ui.md) | — | 26 not stated |
| [`store`](store.md) | Store and records | Inspect store health, capacity, layout and collection catalog, and maintain the store guide note. | `host`, `jobs`, [`runtime`](runtime.md) | Optional | 30 all |
| [`sync`](sync.md) | Sync and backup | Keeps the devices of one vault in step and says truthfully where each file has arrived. | `host`, [`store`](store.md) | Optional | 32 not stated |
| [`system`](system.md) | Diagnostics and maintenance | Shows what is wrong and helps: diagnostics, guide, updates, clean-up and the last build that worked. | [`runtime`](runtime.md), [`store`](store.md) | — | 29 not stated |
| [`task`](task.md) | Tasks | Tasks with state, day, subtasks and what they wait for. | [`detail`](detail.md) | Optional | 52 not stated |
| [`telemetry`](telemetry.md) | Usage data | Sums up errors and use on this device and sends the sums in the background, never any content, unless it is switched off. | [`config`](config.md), `events`, `host` | — | 3 not stated |
| `template` | Templates | Offers note templates and forms that write text and tasks in one go. | `component`, [`document`](document.md) | — | — |
| `tool` | Tools | Offers Orbit's operations to agents by command line, MCP and skills and brings in outside tools. | [`ops`](ops.md) | — | — |
| [`transfer`](transfer.md) | Migration | Check legacy plugins or switch back on reload. | [`config`](config.md), `host`, [`store`](store.md) | Always on | 4 all, 9 different |
| [`ui`](ui.md) | UI kit | Orbit's interface and the look of the window. | [`runtime`](runtime.md) | Always on | 16 all, 1 different |
