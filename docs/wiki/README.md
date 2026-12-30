# Orbit in Obsidian Wiki

English | [简体中文](README.zh-CN.md)

Use this wiki to understand what each Orbit module does, how modules work together, where privacy and edit limits sit, and how agents call Orbit. Orbit in Obsidian runs as one plugin on a small kernel: your notes stay plain Markdown files while adding tasks, comments, reviews, decisions, sync, clean export and agent support in personal and team workspaces.

<!-- markdownlint-disable MD033 -->
<!-- picture: overview -->
<p align="center">
  <img src="../assets/readme/plate-overview-en.png" alt="Three windows of Orbit. Left: the note “Autumn report 2026” in Obsidian with one marked sentence, and AlphainO in the sidebar, which names the gale of 26–27 October as the likely cause of the mussel loss, links the two field logs it rests on and says what is not proven yet. Right: the tasks of the report with their dates, and the comment thread on the marked sentence with a question and AlphainO’s reply." width="100%"><br>
  <em>Notes, tasks, comments and AlphainO work on the same text in one Obsidian vault.</em>
</p>
<!-- markdownlint-enable MD033 -->

## Three ways in

### I use Orbit

Install the plugin by following [Install](../install.md), then walk through [Tutorials](tutorials.md) to set up a note, a task, the board, AlphainO, multi-device sync and clean exports. Read [Chapter 7: Interface, settings and first steps](07-ui-design-layout-onboarding.md) to find settings quickly and revisit first-entry guides, and open the [step-by-step guides](../guide/start.md) whenever you need the exact clicks for one screen.

### I look after a team space

Read [Chapter 2: Devices, history and access](02-sync-history-security.md) for Git team sync, private-folder protection, device confirmation and folder edit rules. Follow the team-space walkthrough in [Tutorials](tutorials.md), then keep [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md), [Chapter 5: Comments and messages](05-collaboration-comments-messages.md), the [Team guide](../team.md) and the [Maintainers guide](../maintainers.md) close by.

### I write code or an agent

Start with [Chapter 1: How Orbit is built](01-architecture-kernel-store.md) and [Code architecture](../architecture.md) to understand the kernel, record store and module boundaries. Use [Calling Orbit from agents and scripts](api-operations-index.md) for MCP, the command line, skills, permission rules, dry runs, revisions and refusals, and look up exact schemas and refusal codes in the [Reference](../reference/README.md).

## Chapters and companion pages

| Page | What it covers |
| --- | --- |
| [Chapter 1: How Orbit is built](01-architecture-kernel-store.md) | Modules, the kernel, where records live on disk, archiving, migration from earlier Orbit plugins and optional usage data. |
| [Chapter 2: Devices, history and access](02-sync-history-security.md) | Obsidian Sync, Git sync and live backup, edit history, keychain accounts, member and device identity, permissions and privacy guards. |
| [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md) | Tasks, item dialogs, board layouts, dependency graphs, decisions and voting, note reviews, calendar reminders, projects, GitHub links, flows and statistics. |
| [Chapter 4: Writing, rich content and export](04-writing-rich-content-export.md) | Lossless note editing, file identities, block reuse, interactive blocks, diagrams, link cards, citations, templates, properties, note checks and clean export. |
| [Chapter 5: Comments and messages](05-collaboration-comments-messages.md) | Margin comment threads, passage anchors that survive edits, mentions, the message board, inbox, notifications and activity history. |
| [Chapter 6: AlphainO, search and memory](06-alphaino-agent-search-memory.md) | Built-in AlphainO chats, agent delegation, model accounts and cost limits, keyword and meaning search, sourced memory, context packets, logs, external tools and cross-device delivery. |
| [Chapter 7: Interface, settings and first steps](07-ui-design-layout-onboarding.md) | Shared interface controls, window layout, split file explorer, searchable settings, diagnostics and first-entry guides. |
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

### Chapter 2: Devices, history and access

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| Sync and backup (`sync`) | Shows and steers workspace sync across every active transport and helps settle conflicts. | [Sync and backup](02-sync-history-security.md#sync-and-backup-sync) | [Reference](../reference/sync.md) |
| Obsidian Sync (`obsidian-sync`) | Checks Obsidian Sync status, warns when Orbit records are left out and handles conflict copies. | [Obsidian Sync](02-sync-history-security.md#obsidian-sync-obsidian-sync) | [Reference](../reference/obsidian-sync.md) |
| Git (`git`) | Commits, pulls, merges and pushes as team sync or live backup, with worktree support on computers. | [Git](02-sync-history-security.md#git-git) | [Reference](../reference/git.md) |
| Edit history (`history`) | Shows earlier versions, differences, moves and authors of a note from whichever history sources exist. | [Edit history](02-sync-history-security.md#edit-history-history) | [Reference](../reference/history.md) |
| Accounts (`auth`) | Connects GitHub, model providers and external tools while keeping secrets strictly in the device keychain. | [Accounts](02-sync-history-security.md#accounts-auth) | [Reference](../reference/auth.md) |
| Identity (`identity`) | Tracks who works in the vault: yourself, your agents, and in a team space the members, groups and confirmed devices. | [Identity](02-sync-history-security.md#identity-identity) | [Reference](../reference/identity.md) |
| Permissions (`access`) | Enforces who may change each folder, note or project and what an agent may do on your behalf. | [Permissions](02-sync-history-security.md#permissions-access) | [Reference](../reference/access.md) |
| Protection (`guard`) | Blocks private folders, secrets, mass deletions and protected files from leaving this device or disappearing unseen. | [Protection](02-sync-history-security.md#protection-guard) | [Reference](../reference/guard.md) |

### Chapter 3: Tasks, decisions and review

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| Tasks (`task`) | Stores tasks with their status, dates, priority, assignees, subtasks and links to note passages. | [Tasks](03-tasks-board-workflow.md#tasks-task) | [Reference](../reference/task.md) |
| The page of an item (`detail`) | Opens any task, decision or review in one consistent dialog regardless of where you clicked it. | [The page of an item](03-tasks-board-workflow.md#the-page-of-an-item-detail) | [Reference](../reference/detail.md) |
| The board (`board`) | Displays tasks, decisions, reviews and messages as Today, list, table, columns or dependency graph with saved views. | [The board](03-tasks-board-workflow.md#the-board-board) | [Reference](../reference/board.md) |
| Relations (`graph`) | Tracks parent links and prerequisites across items and draws the full dependency graph. | [Relations](03-tasks-board-workflow.md#relations-graph) | [Reference](../reference/graph.md) |
| Decisions (`decision`) | Records questions, options, arguments, votes, reasons and outcomes, with optional revisit dates. | [Decisions](03-tasks-board-workflow.md#decisions-decision) | [Reference](../reference/decision.md) |
| Review (`review`) | Guides a specific note version through human approval or requested changes and preserves the approved text. | [Review](03-tasks-board-workflow.md#review-review) | [Reference](../reference/review.md) |
| Calendar (`calendar`) | Places dated tasks and decisions on month, week and day views, sends daily reminders and exports `.ics` schedules. | [Calendar](03-tasks-board-workflow.md#calendar-calendar) | [Reference](../reference/calendar.md) |
| Projects (`project`) | Groups related folders, notes, tasks, repositories and members under one goal. | [Projects](03-tasks-board-workflow.md#projects-project) | [Reference](../reference/project.md) |
| GitHub (`forge`) | Connects GitHub issues and pull requests beside the notes they belong to and publishes clean notes back. | [GitHub](03-tasks-board-workflow.md#github-forge) | [Reference](../reference/forge.md) |
| Automations (`flow`) | Runs event-driven rules that ask your agent to act on this device once you turn them on. | [Automations](03-tasks-board-workflow.md#automations-flow) | [Reference](../reference/flow.md) |
| Statistics (`metrics`) | Summarizes writing, tasks, reviews and agent activity with the exact counting rule beside each number. | [Statistics](03-tasks-board-workflow.md#statistics-metrics) | [Reference](../reference/metrics.md) |

### Chapter 4: Writing, rich content and export

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| Document model (`docmodel`) | Parses a note into a lossless tree of addressed blocks and verifies original text before writing patches back. | [Document model](04-writing-rich-content-export.md#document-model-docmodel) | [Reference](../reference/docmodel.md) |
| Notes and files (`document`) | Gives every vault file a lasting key that survives renames, moves and copies. | [Notes and files](04-writing-rich-content-export.md#notes-and-files-document) | [Reference](../reference/document.md) |
| Editor (`editor`) | Provides one rich text editor across notes, dialogs, comments, tasks and chats, with slash menus, `@` and block handles. | [Editor](04-writing-rich-content-export.md#editor-editor) | [Reference](../reference/editor.md) |
| Block reuse (`compose`) | Moves, splits, joins and reuses blocks across notes while carrying their footnotes, links and comments along. | [Block reuse](04-writing-rich-content-export.md#block-reuse-compose) | [Reference](../reference/compose.md) |
| Component framework (`component`) | Gives blocks inside a note one set of rules for live editing, reading, export and plain text for agents. | [Component framework](04-writing-rich-content-export.md#component-framework-component) | [Reference](../reference/component.md) |
| Interactive blocks (`genui`) | Lets people and agents place buttons, forms, charts and panels inside Markdown using one declared vocabulary. | [Interactive blocks](04-writing-rich-content-export.md#interactive-blocks-genui) | [Reference](../reference/genui.md) |
| Diagrams (`diagram`) | Renders Mermaid diagrams and heatmaps in workspace colors and checks diagram syntax before display. | [Diagrams](04-writing-rich-content-export.md#diagrams-diagram) | [Reference](../reference/diagram.md) |
| Link cards (`card`) | Turns standalone web links into reversible cards with title, preview picture and key details. | [Link cards](04-writing-rich-content-export.md#link-cards-card) | [Reference](../reference/card.md) |
| Citations (`cite`) | Stores and verifies references, connects to Zotero or BibTeX files, and formats footnotes and bibliographies. | [Citations](04-writing-rich-content-export.md#citations-cite) | [Reference](../reference/cite.md) |
| Embedded items (`embed`) | Shows a task, decision, message or comment thread inside note text as a link, card or live block. | [Embedded items](04-writing-rich-content-export.md#embedded-items-embed) | [Reference](../reference/embed.md) |
| Templates (`template`) | Provides note templates and fill-in forms that create structured text and linked tasks in one step. | [Templates](04-writing-rich-content-export.md#templates-template) | [Reference](../reference/template.md) |
| Properties (`property`) | Reads, edits and tidies note properties according to workspace schemes and records authorship. | [Properties](04-writing-rich-content-export.md#properties-property) | [Reference](../reference/property.md) |
| Note checks (`lint`) | Finds broken links, unclosed blocks, citation issues and conflicts in a note and repairs them on request. | [Note checks](04-writing-rich-content-export.md#note-checks-lint) | [Reference](../reference/lint.md) |
| Export (`export`) | Produces clean PDF, Word and Markdown files with live parts frozen and private material screened out before saving. | [Export](04-writing-rich-content-export.md#export-export) | [Reference](../reference/export.md) |

### Chapter 5: Comments and messages

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| Comments (`comment`) | Attaches margin and sidebar threads to passages, blocks or whole notes without altering note text. | [Comments](05-collaboration-comments-messages.md#comments-comment) | [Reference](../reference/comment.md) |
| Anchors (`anchor`) | Tracks where a commented or referenced passage moved after edits and asks a person when matches are ambiguous. | [Anchors](05-collaboration-comments-messages.md#anchors-anchor) | [Reference](../reference/anchor.md) |
| Mention (`mention`) | Turns `@` into a person, agent, note, block, item or tool and routes each request to its target. | [Mention](05-collaboration-comments-messages.md#mention-mention) | [Reference](../reference/mention.md) |
| Message board (`message`) | Keeps shared topics and messages between people and agents, showing each reader what concerns them. | [Message board](05-collaboration-comments-messages.md#message-board-message) | [Reference](../reference/message.md) |
| Inbox (`inbox`) | Gathers pending requests, approvals, mentions and recent activity into one collapsed list for each person and agent. | [Inbox](05-collaboration-comments-messages.md#inbox-inbox) | [Reference](../reference/inbox.md) |
| Notifications (`notify`) | Decides whether, when and why an event should interrupt you with a system banner or sound. | [Notifications](05-collaboration-comments-messages.md#notifications-notify) | [Reference](../reference/notify.md) |
| Activity (`activity`) | Lists chronologically what people and agents changed across the vault and when each change happened. | [Activity](05-collaboration-comments-messages.md#activity-activity) | [Reference](../reference/activity.md) |

### Chapter 6: AlphainO, search and memory

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| AlphainO (`alphaino`) | Runs the built-in agent inside Orbit for chats, note questions, tool calls through operations and sourced answers. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/alphaino.md) |
| Agents (`agent`) | Delegates work to your own, another member's or an external agent and tracks each run to completion. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/agent.md) |
| Models (`model`) | Chooses which model and paying account handle each job, enforces spending caps and shows what leaves the device. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/model.md) |
| Search (`search`) | Finds notes, blocks and items by words, meaning, links and dates in one search view and one agent operation. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/search.md) |
| Memory (`memory`) | Stores lasting facts about people, projects, dates and topics, each linked to its source for verification. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/memory.md) |
| Context (`context`) | Gathers the notes, passages, tasks and threads an agent needs for a question while filtering out private material when required. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/context.md) |
| Logs and state (`logs`) | Records structured runs of agents and modules so you can inspect progress, costs and failures. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/logs.md) |
| Tools (`tool`) | Exposes Orbit operations to agents over MCP, the command line and skills, and manages confirmations and Undo. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/tool.md) |
| Delivery (`delivery`) | Carries agent requests and messages between confirmed devices and tracks each receipt step. | [Chapter 6](06-alphaino-agent-search-memory.md) | [Reference](../reference/delivery.md) |

### Chapter 7: Interface, settings and first steps

| Module | What it does | Wiki section | Reference |
| --- | --- | --- | --- |
| UI kit (`ui`) | Supplies the shared controls, dialogs, icons, bilingual wording and motion used across every Orbit view. | [UI kit](07-ui-design-layout-onboarding.md#ui-kit-ui) | [Reference](../reference/ui.md) |
| Window layout (`layout`) | Controls note line width, startup tabs and shared window arrangements for a team. | [Window layout](07-ui-design-layout-onboarding.md#window-layout-layout) | [Reference](../reference/layout.md) |
| Split view (`split`) | Arranges vault files in separate explorer panes for people and for agents. | [Split view](07-ui-design-layout-onboarding.md#split-view-split) | [Reference](../reference/split.md) |
| Settings (`config`) | Stores every setting with its layer, default value and explanation so settings pages render from one declaration. | [Settings](07-ui-design-layout-onboarding.md#settings-config) | [Reference](../reference/config.md) |
| Diagnostics and maintenance (`system`) | Surfaces health checks, the interface tour, contextual guides, cleanup tools and rollback to a working build. | [Diagnostics and maintenance](07-ui-design-layout-onboarding.md#diagnostics-and-maintenance-system) | [Reference](../reference/system.md) |

## Further reading

- [Install](../install.md) and [Update](../update.md) for installing Orbit in a vault and migrating from earlier builds.
- [Privacy and data](../privacy.md) for what stays on your device, what syncs and what leaves for a model provider.
- [Troubleshooting](../troubleshooting.md) and [FAQ](../faq.md) for diagnosing sync, export, model or startup issues.
- [Platform matrix](../reference/platforms.md), [Error codes](../reference/errors.md), [Renamed names](../reference/renamed.md) and [Words](../reference/words.md) for generated technical lookups.
