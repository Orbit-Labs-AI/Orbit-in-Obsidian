# Orbit in Obsidian Wiki

English | [简体中文](README.zh-CN.md)

Orbit in Obsidian is one Obsidian plugin built as modules on a small kernel. Your notes stay plain Markdown files, while the plugin adds tasks, comments, reviews, decisions, sync, clean export and agent support in either a personal workspace or a team workspace. This wiki explains what each module does, how modules work together, where the limits lie, and how outside agents call Orbit.

<!-- PLATE: overview -->

## Three ways in

### I use Orbit

Install the plugin by following [Install](../install.md), then walk through [Tutorials](tutorials.md) to set up a note, a task, the board, AlphainO, multi-device sync and clean exports. Read [Chapter 7: Interface, layout, settings and onboarding](07-ui-design-layout-onboarding.md) to find settings quickly and revisit first-entry guides, and open the [step-by-step guides](../guide/start.md) whenever you need the exact clicks for one screen.

### I look after a team space

Read [Chapter 2: Sync, history, identity and security](02-sync-history-security.md) for Git team sync, private-folder protection, device confirmation and folder edit rules. Follow the team-space walkthrough in [Tutorials](tutorials.md), then keep [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md), [Chapter 5: Comments and messages](05-collaboration-comments-messages.md), the [Team guide](../team.md) and the [Maintainers guide](../maintainers.md) close by.

### I write code or an agent

Start with [Chapter 1: How Orbit is built](01-architecture-kernel-store.md) and [Code architecture](../architecture.md) to understand the kernel, record store and module boundaries. Use [Calling Orbit from agents and scripts](api-operations-index.md) for MCP, the command line, skills, permission rules, dry runs, revisions and refusals, and look up exact schemas and refusal codes in the [Reference](../reference/README.md).

## Chapters and companion pages

| Page | What it covers |
| --- | --- |
| [Chapter 1: How Orbit is built](01-architecture-kernel-store.md) | Modules, the kernel, where records live on disk, archiving, migration from earlier Orbit plugins and optional usage data. |
| [Chapter 2: Sync, history, identity and security](02-sync-history-security.md) | Obsidian Sync, Git sync and live backup, edit history, keychain accounts, member and device identity, permissions and privacy guards. |
| [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md) | Tasks, item dialogs, board layouts, dependency graphs, decisions and voting, note reviews, calendar reminders, projects, GitHub links, flows and statistics. |
| [Chapter 4: Writing, rich content and export](04-writing-rich-content-export.md) | Lossless note editing, file identities, block reuse, interactive blocks, diagrams, link cards, citations, templates, properties, note checks and clean export. |
| [Chapter 5: Comments and messages](05-collaboration-comments-messages.md) | Margin comment threads, passage anchors that survive edits, mentions, the message board, inbox, notifications and activity history. |
| [Chapter 6: AlphainO, search and memory](06-alphaino-agent-search-memory.md) | Built-in AlphainO chats, agent delegation, model accounts and cost limits, keyword and meaning search, sourced memory, context packets, logs, external tools and cross-device delivery. |
| [Chapter 7: Interface, layout, settings and onboarding](07-ui-design-layout-onboarding.md) | Shared interface controls, window layout, split file explorer, searchable settings, diagnostics and first-entry guides. |
| [Tutorials](tutorials.md) | Step-by-step walkthroughs from a fresh vault to tasks, AlphainO, two-device sync, clean export, a team space and an external agent. |
| [Calling Orbit from agents and scripts](api-operations-index.md) | How operations, MCP, the command line, skills, approvals, dry runs, revisions, idempotency keys, refusals and events work from outside Orbit. |
| [Step-by-step guides](../guide/start.md) | Short task-focused guides that also open inside Orbit for individual screens and actions. |
| [Reference](../reference/README.md) | Generated module contracts, platform differences, error codes, renamed names and shared vocabulary. |
| [Code architecture](../architecture.md) | Source layers, automatic import boundary checks, privacy-checked vault readers and desktop isolation. |

## All modules by chapter

### Chapter 1: How Orbit is built

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| Runtime (`runtime`) | Reads module declarations and starts or stops modules in dependency order by workspace kind, platform and settings. | [Runtime](01-architecture-kernel-store.md#runtime-runtime) | [Reference](../reference/runtime.md) |
| Operations (`ops`) | Declares each operation once and checks, runs and records every call regardless of who starts it. | [Operations](01-architecture-kernel-store.md#operations-ops) | [Reference](../reference/ops.md) |
| Event stream (`events`) | Delivers committed changes in per-device order and lets readers resume from their last position. | [Event stream](01-architecture-kernel-store.md#event-stream-events) | [Reference index](../reference/README.md) |
| Scheduler (`jobs`) | Runs background work on events, deadlines or requests within limits for Git, network, disk and models. | [Scheduler](01-architecture-kernel-store.md#scheduler-jobs) | [Reference index](../reference/README.md) |
| Host adapter (`host`) | Serves as the sole doorway to Obsidian, files, processes, network calls, the keychain and platform services. | [Host adapter](01-architecture-kernel-store.md#host-adapter-host) | [Reference index](../reference/README.md) |
| Store and records (`store`) | Keeps every record collection behind one interface with declared ownership, placement, merge rules and retention. | [Store and records](01-architecture-kernel-store.md#store-and-records-store) | [Reference](../reference/store.md) |
| Archive and delete (`lifecycle`) | Archives, trashes and restores notes together with the records that belong to them. | [Archive and delete](01-architecture-kernel-store.md#archive-and-delete-lifecycle) | [Reference](../reference/lifecycle.md) |
| Migration (`transfer`) | Brings settings, device keys and recognized records over once from earlier Orbit plugins without altering originals. | [Migration](01-architecture-kernel-store.md#migration-transfer) | [Reference](../reference/transfer.md) |
| Usage data (`telemetry`) | Aggregates anonymous error and usage counts on this device and sends only content-free totals when turned on. | [Usage data](01-architecture-kernel-store.md#usage-data-telemetry) | [Reference](../reference/telemetry.md) |

### Chapter 2: Sync, history, identity and security

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| Sync (`sync`) | Shows and steers workspace sync across every active transport and helps settle conflicts. | [Chapter 2](02-sync-history-security.md) | [Reference](../reference/sync.md) |
| Obsidian Sync (`obsidian-sync`) | Checks Obsidian Sync status, warns when Orbit records are left out and handles conflict copies. | [Chapter 2](02-sync-history-security.md) | [Reference](../reference/obsidian-sync.md) |
| Git (`git`) | Commits, pulls, merges and pushes as team sync or live backup, with worktree support on computers. | [Chapter 2](02-sync-history-security.md) | [Reference](../reference/git.md) |
| Edit history (`history`) | Shows earlier versions, differences, moves and authors of a note from whichever history sources exist. | [Chapter 2](02-sync-history-security.md) | [Reference](../reference/history.md) |
| Accounts (`auth`) | Connects GitHub, model providers and external tools while keeping secrets strictly in the device keychain. | [Chapter 2](02-sync-history-security.md) | [Reference](../reference/auth.md) |
| Identity (`identity`) | Tracks who works in the vault: yourself, your agents, and in a team space the members, groups and confirmed devices. | [Chapter 2](02-sync-history-security.md) | [Reference](../reference/identity.md) |
| Permissions (`access`) | Enforces who may change each folder, note or project and what an agent may do on your behalf. | [Chapter 2](02-sync-history-security.md) | [Reference](../reference/access.md) |
| Protection (`guard`) | Blocks private folders, secrets, mass deletions and protected files from leaving this device or disappearing unseen. | [Chapter 2](02-sync-history-security.md) | [Reference](../reference/guard.md) |

### Chapter 3: Tasks, decisions and review

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| Tasks (`task`) | Stores tasks with their status, dates, priority, assignees, subtasks and links to note passages. | [Chapter 3](03-tasks-board-workflow.md) | [Reference](../reference/task.md) |
| Details (`detail`) | Opens any task, decision or review in one consistent dialog regardless of where you clicked it. | [Chapter 3](03-tasks-board-workflow.md) | [Reference](../reference/detail.md) |
| Board (`board`) | Displays tasks, decisions, reviews and messages as Today, list, table, columns or dependency graph with saved views. | [Chapter 3](03-tasks-board-workflow.md) | [Reference](../reference/board.md) |
| Relations (`graph`) | Tracks parent links and prerequisites across items and draws the full dependency graph. | [Chapter 3](03-tasks-board-workflow.md) | [Reference](../reference/graph.md) |
| Decisions (`decision`) | Records questions, options, arguments, votes, reasons and outcomes, with optional revisit dates. | [Chapter 3](03-tasks-board-workflow.md) | [Reference](../reference/decision.md) |
| Reviews (`review`) | Guides a specific note version through human approval or requested changes and preserves the approved text. | [Chapter 3](03-tasks-board-workflow.md) | [Reference](../reference/review.md) |
| Calendar and reminders (`calendar`) | Places dated tasks and decisions on month, week and day views, sends daily reminders and exports `.ics` schedules. | [Chapter 3](03-tasks-board-workflow.md) | [Reference](../reference/calendar.md) |
| Projects (`project`) | Groups related folders, notes, tasks, repositories and members under one goal. | [Chapter 3](03-tasks-board-workflow.md) | [Reference](../reference/project.md) |
| GitHub (`forge`) | Connects GitHub issues and pull requests beside the notes they belong to and publishes clean notes back. | [Chapter 3](03-tasks-board-workflow.md) | [Reference](../reference/forge.md) |
| Flows and automation (`flow`) | Moves work through structured steps and approvals and runs event-driven rules. | [Chapter 3](03-tasks-board-workflow.md) | [Reference](../reference/flow.md) |
| Statistics (`metrics`) | Summarizes writing, tasks, reviews and agent activity with the exact counting rule beside each number. | [Chapter 3](03-tasks-board-workflow.md) | [Reference](../reference/metrics.md) |

### Chapter 4: Writing, rich content and export

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| Note structure (`docmodel`) | Parses a note into a lossless tree of addressed blocks and verifies original text before writing patches back. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/docmodel.md) |
| File register (`document`) | Gives every vault file a lasting key that survives renames, moves and copies. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/document.md) |
| Editor (`editor`) | Provides one rich text editor across notes, dialogs, comments, tasks and chats, with slash menus, `@` and block handles. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/editor.md) |
| Block reuse (`compose`) | Moves, splits, joins and reuses blocks across notes while carrying their footnotes, links and comments along. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/compose.md) |
| Component framework (`component`) | Gives blocks inside a note one shared contract for live editing, reading, export and plain text for agents. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/component.md) |
| Interactive blocks (`genui`) | Lets people and agents place buttons, forms, charts and panels inside Markdown using one declared vocabulary. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/genui.md) |
| Diagrams (`diagram`) | Renders Mermaid diagrams and heatmaps in workspace colors and checks diagram syntax before display. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/diagram.md) |
| Link cards (`card`) | Turns standalone web links into reversible cards with title, preview picture and key details. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/card.md) |
| Citations (`cite`) | Stores and verifies references, connects to Zotero or BibTeX files, and formats footnotes and bibliographies. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/cite.md) |
| Embedded items (`embed`) | Shows a task, decision, message or comment thread inside note text as a link, card or live block. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/embed.md) |
| Templates (`template`) | Provides note templates and fill-in forms that create structured text and linked tasks in one step. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/template.md) |
| Properties (`property`) | Reads, edits and tidies note properties according to workspace schemes and records authorship. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/property.md) |
| Note checks (`lint`) | Finds broken links, unclosed blocks, citation issues and conflicts in a note and repairs them on request. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/lint.md) |
| Export (`export`) | Produces clean PDF, Word and Markdown files with live parts frozen and private material screened out before saving. | [Chapter 4](04-writing-rich-content-export.md) | [Reference](../reference/export.md) |

### Chapter 5: Comments and messages

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| Comments (`comment`) | Attaches margin and sidebar threads to passages, blocks or whole notes without altering note text. | [Chapter 5](05-collaboration-comments-messages.md) | [Reference](../reference/comment.md) |
| Anchors (`anchor`) | Tracks where a commented or referenced passage moved after edits and asks a person when matches are ambiguous. | [Chapter 5](05-collaboration-comments-messages.md) | [Reference](../reference/anchor.md) |
| Mentions (`mention`) | Turns `@` into a person, agent, note, block, item or tool and routes each request to its target. | [Chapter 5](05-collaboration-comments-messages.md) | [Reference](../reference/mention.md) |
| Message board (`message`) | Keeps shared topics and messages between people and agents, showing each reader what concerns them. | [Chapter 5](05-collaboration-comments-messages.md) | [Reference](../reference/message.md) |
| Inbox (`inbox`) | Gathers pending requests, approvals, mentions and recent activity into one folded list for each person and agent. | [Chapter 5](05-collaboration-comments-messages.md) | [Reference](../reference/inbox.md) |
| Notifications (`notify`) | Decides whether, when and why an event should interrupt you with a system banner or sound. | [Chapter 5](05-collaboration-comments-messages.md) | [Reference](../reference/notify.md) |
| Activity (`activity`) | Lists chronologically what people and agents changed across the vault and when each change happened. | [Chapter 5](05-collaboration-comments-messages.md) | [Reference](../reference/activity.md) |

### Chapter 6: AlphainO, search and memory

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| AlphainO (`alphaino`) | Runs the built-in agent inside Orbit for chats, note questions, tool calls through operations and sourced answers. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/alphaino.md) |
| Agents (`agent`) | Delegates work to your own, a colleague's or an external agent and tracks each run to completion. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/agent.md) |
| Models (`model`) | Chooses which model and paying account handle each job, enforces spending caps and shows what leaves the device. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/model.md) |
| Search (`search`) | Finds notes, blocks and items by words, meaning, links and dates in one search view and one agent operation. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/search.md) |
| Memory (`memory`) | Stores lasting facts about people, projects, dates and topics, each linked to its source for verification. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/memory.md) |
| Context (`context`) | Gathers the notes, passages, tasks and threads an agent needs for a question while filtering out private material when required. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/context.md) |
| Logs and state (`logs`) | Records structured runs of agents and modules so you can inspect progress, costs and failures. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/logs.md) |
| Tools (`tool`) | Exposes Orbit operations to agents over MCP, the command line and skills, and manages confirmations and Undo. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/tool.md) |
| Delivery (`delivery`) | Carries agent requests and messages between confirmed devices and tracks each receipt step. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/delivery.md) |

### Chapter 7: Interface, layout, settings and onboarding

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| UI kit (`ui`) | Supplies the shared controls, dialogs, icons, bilingual wording and motion used across every Orbit view. | [Chapter 7](07-ui-design-layout-onboarding.md) | [Reference](../reference/ui.md) |
| Window layout (`layout`) | Controls note line width, startup tabs and shared window arrangements for a team. | [Chapter 7](07-ui-design-layout-onboarding.md) | [Reference](../reference/layout.md) |
| Split view (`split`) | Arranges vault files in separate explorer panes for people and for agents. | [Chapter 7](07-ui-design-layout-onboarding.md) | [Reference](../reference/split.md) |
| Settings (`config`) | Stores every setting with its layer, default value and explanation so settings pages render from one declaration. | [Chapter 7](07-ui-design-layout-onboarding.md) | [Reference](../reference/config.md) |
| Diagnostics and maintenance (`system`) | Surfaces health checks, the interface tour, contextual guides, cleanup tools and rollback to a working build. | [Chapter 7](07-ui-design-layout-onboarding.md) | [Reference](../reference/system.md) |

## Further reading

- [Install](../install.md) and [Update](../update.md) for installing Orbit in a vault and migrating from earlier builds.
- [Privacy and data](../privacy.md) for what stays on your device, what syncs and what leaves for a model provider.
- [Troubleshooting](../troubleshooting.md) and [FAQ](../faq.md) for diagnosing sync, export, model or startup issues.
- [Platform matrix](../reference/platforms.md), [Error codes](../reference/errors.md), [Renamed names](../reference/renamed.md) and [Words](../reference/words.md) for generated technical lookups.
