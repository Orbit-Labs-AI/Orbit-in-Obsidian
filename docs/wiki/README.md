# Orbit in Obsidian Wiki

English | [简体中文](README.zh-CN.md)

Orbit adds tasks, comments, reviews and the built-in agent AlphainO to your Obsidian vault. Your notes remain Markdown files. Personal and team workspaces use the same plugin.

- New to Orbit? [Install it](../install.md), try the [practical tutorials](tutorials.md) or follow a [step-by-step guide](../guide/start.md). In a personal workspace you can use Obsidian Sync with one-way Git backup.
- Setting up a team? You need Git on a computer. Start with the [team guide](../team.md), then see [maintainer responsibilities](../maintainers.md) and [try a review and vote](tutorials.md#5-a-small-team-space-with-review-and-a-decision).
- Connecting an agent or writing a script? [Use MCP or the command line](api-operations-index.md) on a computer. See [code architecture](../architecture.md) for the boundaries between modules and the kernel.

<!-- markdownlint-disable MD033 -->
<!-- picture: overview -->
<p align="center">
  <img src="../assets/readme/plate-overview-en.png" alt="An autumn survey report beside AlphainO's answer, with links to two field logs. The board lists follow-up tasks, and a comment asks which plots have bare patches." width="100%"><br>
  <em>The comment refers to the marked passage. The reader can check the proposed explanation against the field logs and follow the recount on the board.</em>
</p>
<!-- markdownlint-enable MD033 -->

## Find a module

Choose a module name to read how it works. Its identifier opens the generated [reference](../reference/README.md). Entries marked “index” have no separate reference page.

[Kernel and store](#chapter-1-how-orbit-is-built) · [Sync and access](#chapter-2-devices-history-and-access) · [Tasks and decisions](#chapter-3-tasks-decisions-and-review) · [Writing and export](#chapter-4-writing-rich-content-and-export) · [Comments and messages](#chapter-5-comments-and-messages) · [AlphainO](#chapter-6-alphaino-search-and-memory) · [Interface and settings](#chapter-7-interface-settings-and-first-steps)

### [Chapter 1: How Orbit is built](01-architecture-kernel-store.md)

| Module | What it does | Reference |
| --- | --- | --- |
| [Runtime](01-architecture-kernel-store.md#runtime-runtime) | Starts and stops modules in dependency order for your workspace, platform and settings. | [`runtime`](../reference/runtime.md) |
| [Operations](01-architecture-kernel-store.md#operations-ops) | Declares each operation once and checks, runs and records calls for people and agents. | [`ops`](../reference/ops.md) |
| [Event stream](01-architecture-kernel-store.md#event-stream-events) | Tells modules about saved changes in the order they were made and lets them resume where they stopped. | [`events`](../reference/README.md) (index) |
| [Scheduler](01-architecture-kernel-store.md#scheduler-jobs) | Schedules background work on events, deadlines or requests and limits concurrent work. | [`jobs`](../reference/README.md) (index) |
| [Host adapter](01-architecture-kernel-store.md#host-adapter-host) | Connects Orbit to Obsidian, files, other programs, the network and the device. | [`host`](../reference/README.md) (index) |
| [Store and records](01-architecture-kernel-store.md#store-and-records-store) | Defines where records live, who owns them and how they merge or expire. | [`store`](../reference/store.md) |
| [Archive and delete](01-architecture-kernel-store.md#archive-and-delete-lifecycle) | Archives, trashes and restores files together with their related records. | [`lifecycle`](../reference/lifecycle.md) |
| [Migration](01-architecture-kernel-store.md#migration-transfer) | Imports settings, drafts and records from earlier Orbit plugins once and leaves the originals untouched. Do not keep editing with the old plugins. | [`transfer`](../reference/transfer.md) |
| [Usage data](01-architecture-kernel-store.md#usage-data-telemetry) | If your version includes it and you turn it on, sends totals of usage and errors with basic data about the environment, never note text, titles, paths or names. | [`telemetry`](../reference/telemetry.md) |

### [Chapter 2: Devices, history and access](02-sync-history-security.md)

| Module | What it does | Reference |
| --- | --- | --- |
| [Sync and backup](02-sync-history-security.md#sync-and-backup-sync) | Keeps devices in step, shows where changes have arrived and which conflicts need a decision. | [`sync`](../reference/sync.md) |
| [Obsidian Sync](02-sync-history-security.md#obsidian-sync-obsidian-sync) | Checks whether Obsidian Sync carries Orbit records and saves a separate copy on conflict. | [`obsidian-sync`](../reference/obsidian-sync.md) |
| [Git](02-sync-history-security.md#git-git) | On computers, syncs changes both ways or only backs them up, without pulling remote edits. Also lists worktrees. | [`git`](../reference/git.md) |
| [Edit history](02-sync-history-security.md#edit-history-history) | Compares and restores available versions. Git can identify authors of committed lines. | [`history`](../reference/history.md) |
| [Accounts](02-sync-history-security.md#accounts-auth) | Connects model accounts and keeps API keys in Obsidian Secret Storage. GitHub and other programs connect separately. | [`auth`](../reference/auth.md) |
| [Identity](02-sync-history-security.md#identity-identity) | Tracks you, your devices and agents, plus members, groups and device confirmation in a team. | [`identity`](../reference/identity.md) |
| [Permissions](02-sync-history-security.md#permissions-access) | Checks who may edit folders, notes and records, including agents, and enforces folder rules when enabled. | [`access`](../reference/access.md) |
| [Protection](02-sync-history-security.md#protection-guard) | Checks private files and unexpected deletions in Git sync and backup. Exclude folders separately in Obsidian Sync. | [`guard`](../reference/guard.md) |

### [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md)

| Module | What it does | Reference |
| --- | --- | --- |
| [Tasks](03-tasks-board-workflow.md#tasks-task) | Tracks status, dates, priority, assignees, subtasks, dependencies and links to passages. | [`task`](../reference/task.md) |
| [Item details](03-tasks-board-workflow.md#the-page-of-an-item-detail) | Opens a task, decision or review in the same dialog wherever you select it. | [`detail`](../reference/detail.md) |
| [Board](03-tasks-board-workflow.md#the-board-board) | Shows tasks, decisions and reviews as lists, tables or columns and saves views. Tasks also have Today and a dependency graph. Messages have their own board. | [`board`](../reference/board.md) |
| [Relations](03-tasks-board-workflow.md#relations-graph) | Maps parent links and prerequisites across items, and draws the dependency graph. | [`graph`](../reference/graph.md) |
| [Decisions](03-tasks-board-workflow.md#decisions-decision) | Records a question, options, votes, outcome, reasons and a date to reconsider. | [`decision`](../reference/decision.md) |
| [Reviews](03-tasks-board-workflow.md#review-review) | Tracks requests for changes and human approval of a specific version. Comparison requires both texts. | [`review`](../reference/review.md) |
| [Calendar and reminders](03-tasks-board-workflow.md#calendar-calendar) | Shows tasks and decisions by month or week and reminds you of them. An exported `.ics` file leaves out private entries and does not follow later changes. | [`calendar`](../reference/calendar.md) |
| [Projects](03-tasks-board-workflow.md#projects-project) | Groups folders, notes, tasks, Git repositories and members under one goal. | [`project`](../reference/project.md) |
| [GitHub](03-tasks-board-workflow.md#github-forge) | Links a project's GitHub issues and pull requests to tasks and can publish notes to GitHub. | [`forge`](../reference/forge.md) |
| [Flows and automations](03-tasks-board-workflow.md#automations-flow) | Runs project approval steps or asks your agent to act when an event occurs on this device. | [`flow`](../reference/flow.md) |
| [Project gate guard](03-tasks-board-workflow.md#project-gate-guard-flow-gate) | Checks template rules before task completion, project closure or note publication, even when flows are off. | [`flow-gate`](../reference/flow-gate.md) |
| [Statistics](03-tasks-board-workflow.md#statistics-metrics) | Summarizes writing, tasks, comments, decisions, reviews and agent work with counting rules. | [`metrics`](../reference/metrics.md) |

### [Chapter 4: Writing, rich content and export](04-writing-rich-content-export.md)

| Module | What it does | Reference |
| --- | --- | --- |
| [Document model](04-writing-rich-content-export.md#document-model-docmodel) | Reads Markdown as blocks and checks the original text before applying edits. | [`docmodel`](../reference/docmodel.md) |
| [Notes and files](04-writing-rich-content-export.md#notes-and-files-document) | Keeps comments, tasks and reviews attached to a note when it is moved or renamed, checks file names and sets which folders Orbit scans. | [`document`](../reference/document.md) |
| [Editor](04-writing-rich-content-export.md#editor-editor) | Provides one rich text editor on notes, dialogs, comments, tasks and chats, with local drafts, slash menus and `@` mentions. | [`editor`](../reference/editor.md) |
| [Block reuse](04-writing-rich-content-export.md#block-reuse-compose) | Moves, splits, joins and reuses blocks with their footnotes, links, comments and tasks. | [`compose`](../reference/compose.md) |
| [Component framework](04-writing-rich-content-export.md#component-framework-component) | Defines one set of rules for note components in live editing, reading, export and plain Markdown for agents. | [`component`](../reference/component.md) |
| [Interactive blocks](04-writing-rich-content-export.md#interactive-blocks-genui) | Adds buttons, forms, charts, numbers and a table of contents to Markdown. | [`genui`](../reference/genui.md) |
| [Embedded items](04-writing-rich-content-export.md#embedded-items-embed) | Shows linked tasks, decisions, discussion threads and other items in a note as a link, card or live block. | [`embed`](../reference/embed.md) |
| [Diagrams](04-writing-rich-content-export.md#diagrams-diagram) | Checks and draws Mermaid diagrams, heatmaps and folder maps. | [`diagram`](../reference/diagram.md) |
| [Link cards](04-writing-rich-content-export.md#link-cards-card) | Turns standalone links into cards and back. Fetching previews can reveal your IP address to the site. | [`card`](../reference/card.md) |
| [Citations](04-writing-rich-content-export.md#citations-cite) | Stores and checks references, connects to Zotero or BibTeX, and formats footnotes and bibliographies. | [`cite`](../reference/cite.md) |
| [Templates](04-writing-rich-content-export.md#templates-template) | Fills in notes or sections and creates related tasks from a form. | [`template`](../reference/template.md) |
| [Properties](04-writing-rich-content-export.md#properties-property) | Reads, edits and tidies note properties according to workspace rules and records who changed them. | [`property`](../reference/property.md) |
| [Note checks](04-writing-rich-content-export.md#note-checks-lint) | Finds broken links, incomplete blocks and citation errors and offers repairs where available. | [`lint`](../reference/lint.md) |
| [Export](04-writing-rich-content-export.md#export-export) | Creates PDF, Word and Markdown files with live content fixed at export time. Check links and private content before sharing. | [`export`](../reference/export.md) |

### [Chapter 5: Comments and messages](05-collaboration-comments-messages.md)

| Module | What it does | Reference |
| --- | --- | --- |
| [Comments](05-collaboration-comments-messages.md#comments-comment) | Keeps threads on a note, block, or several passages of one note without changing the note text. | [`comment`](../reference/comment.md) |
| [Anchors](05-collaboration-comments-messages.md#anchors-anchor) | Finds a commented passage again after edits and asks you if several places match. | [`anchor`](../reference/anchor.md) |
| [Mention](05-collaboration-comments-messages.md#mention-mention) | Selects a person, agent, note, block, item or tool with `@`. Sending a request is a separate step. | [`mention`](../reference/mention.md) |
| [Message board](05-collaboration-comments-messages.md#message-board-message) | Keeps shared topics and addressed messages between people and agents, showing each reader what concerns them. | [`message`](../reference/message.md) |
| [Inbox](05-collaboration-comments-messages.md#inbox-inbox) | Collects pending requests, approvals, mentions and recent activity. You can put items away or snooze them. | [`inbox`](../reference/inbox.md) |
| [Notifications](05-collaboration-comments-messages.md#notifications-notify) | Decides when this device alerts you, inside Obsidian or with a system banner. Sound depends on system settings. | [`notify`](../reference/notify.md) |
| [Activity](05-collaboration-comments-messages.md#activity-activity) | Shows what people and agents changed in the vault and when. | [`activity`](../reference/activity.md) |

### [Chapter 6: AlphainO, search and memory](06-alphaino-agent-search-memory.md)

| Module | What it does | Reference |
| --- | --- | --- |
| [AlphainO](06-alphaino-agent-search-memory.md#alphaino-alphaino) | Answers questions about notes and lets you check available sources. | [`alphaino`](../reference/alphaino.md) |
| [Agents](06-alphaino-agent-search-memory.md#agent-agent) | Delegates confirmed requests to agents and tracks progress and replies. | [`agent`](../reference/agent.md) |
| [Models](06-alphaino-agent-search-memory.md#models-model) | Lets you choose a model and account, check who receives data and limit estimated monthly spending on this device. | [`model`](../reference/model.md) |
| [Search](06-alphaino-agent-search-memory.md#search-search) | Finds notes, attachments, tasks and comments by words, links, dates or meaning. | [`search`](../reference/search.md) |
| [Memory](06-alphaino-agent-search-memory.md#memory-memory) | Keeps facts about people, projects, dates and topics. You can add your own. Agents must cite and quote the source. | [`memory`](../reference/memory.md) |
| [Context](06-alphaino-agent-search-memory.md#context-context) | Gathers what an agent may read for a question, from notes, passages, comments or tasks, and checks whether it has changed. | [`context`](../reference/context.md) |
| [Logs and state](06-alphaino-agent-search-memory.md#logs-and-state-logs) | Shows progress, costs and failures for agent and module runs. | [`logs`](../reference/logs.md) |
| [Tools](06-alphaino-agent-search-memory.md#tools-tool) | Lets agents look up operations, make or propose changes, ask for permission and undo changes where possible. | [`tool`](../reference/tool.md) |
| [Remote requests](06-alphaino-agent-search-memory.md#remote-requests-delivery) | Delivers signed requests from shared comments or messages to another device and tracks receipts. | [`delivery`](../reference/delivery.md) |

### [Chapter 7: Interface, settings and first steps](07-ui-design-layout-onboarding.md)

| Module | What it does | Reference |
| --- | --- | --- |
| [UI kit](07-ui-design-layout-onboarding.md#ui-kit-ui) | Supplies shared controls, dialogs, icons, language and appearance. | [`ui`](../reference/ui.md) |
| [Window layout](07-ui-design-layout-onboarding.md#window-layout-layout) | Sets line width, startup tabs, ribbon, status bar and team window layouts. | [`layout`](../reference/layout.md) |
| [Split view](07-ui-design-layout-onboarding.md#split-view-split) | Separates files for people and agents into collapsible panes without moving files. | [`split`](../reference/split.md) |
| [Settings](07-ui-design-layout-onboarding.md#settings-config) | Lets you search settings and check defaults and where each value applies. | [`config`](../reference/config.md) |
| [Diagnostics and maintenance](07-ui-design-layout-onboarding.md#diagnostics-and-maintenance-system) | Provides guided tours, diagnostics, cleanup and recovery options. | [`system`](../reference/system.md) |

## Help and reference

- [Update or migrate](../update.md) · [Privacy and data](../privacy.md) · [Troubleshooting](../troubleshooting.md) · [FAQ](../faq.md)
- [Platform differences](../reference/platforms.md) · [Error codes](../reference/errors.md) · [Previous names and replacements](../reference/renamed.md) · [Glossary](../reference/words.md)
