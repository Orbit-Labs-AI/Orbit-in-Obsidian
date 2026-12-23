---
added: 2026-12-04
updated: 2026-12-23
origin: agent
status: review
---

# Orbit in Obsidian Complete Feature Catalog

English | [简体中文](../../zh-CN/orbit-collab/features.md)

> [!NOTE]
> This catalog is written for everyday readers and team members using Orbit in Obsidian. It organizes every capability across **Orbit in Obsidian Team** and **Orbit in Obsidian Personal** by functional domain, including entry points, key settings, and data ownership. Items tagged `0.1.0-dev.20 Upgrade` reflect the upgrades landing in `0.1.0-dev.20`, and every module entry is cross-verified directly against suite source code.

## 1. Product Overview & Dual-Edition Comparison

### Core Design Philosophy

Orbit in Obsidian is a local-first collaboration and personal knowledge suite built natively for desktop Obsidian. Four principles govern the entire suite:

- **Plain text and local-first speed**: Every note stays a standard Markdown file on disk. Opening, editing, creating tasks, and leaving margin comments work offline at full local speed with no remote server dependency.
- **One unified collaboration store**: Team Edition centralizes all collaboration records inside `Collaboration/` at the vault root (`Agent/collaboration/` in Layout 1), while Personal Edition consolidates everything inside a single `Orbit/` folder. Human prose stays clean with strictly seven canonical frontmatter properties—never hidden plugin metadata or inline HTML markers.
- **Clear separation between human prose and agent state**: Everyday human notes stay separated from English agent documentation, configuration, and collaboration logs. AI agents participate through a controlled local request bridge with audit attribution and folder-permission enforcement.
- **Modular, low-coupling design**: Each plugin owns a focused domain while sharing one UI system and capability bus. Disabling any optional plugin degrades cleanly without crashing peer plugins.

### Team vs. Personal Edition Feature Matrix

Both editions share the same UI craft and core engines while tailoring storage and workflows for multi-member Git teams versus zero-config solo use:

| Domain | Orbit in Obsidian Team | Orbit in Obsidian Personal |
| --- | --- | --- |
| Prerequisites | Desktop Obsidian + local Git repo + GitHub noreply email | Desktop Obsidian only—zero Git, zero accounts, zero network required |
| Data location | Collaboration records in `Collaboration/`; team rules in `Tools/obsidian/` | Single `Orbit/` folder (tasks, comments, choice logs, history, caches) |
| Sync & conflicts | **Orbit Sync** background pull/push, word & structured 3-way merge, protected paths | User's own sync tool (Obsidian Sync, iCloud, Git, or local-only) |
| Folder navigation | **Orbit Split View** three-pane layout with review filters & folder permission guards | **Orbit Split View** three-pane & unified views with archiving and change undo |
| Task management | **Orbit Board** 6 tabs, 4 task views, tasks kept in members' notes, dependencies & Message Board | **Orbit Board** solo 4 views (List / Table / Kanban / Whiteboard) + personal tasks |
| Inbox & analytics | **Orbit Notify** team to-do queue, deduplicated Git feed, 6-dimension 12-widget stats | **Orbit Notify** due reminders, local change feed & personal writing stats |
| Margin comments | **Orbit Comments** multi-member discussions, structure selection, Git history tracking | **Orbit Comments** solo reading notes & 3-source history (Git / Sync / File Recovery) |
| Decisions & options | **Orbit Decisions** decentralized single/multi-choice votes, quorum & tie-breaking | **Choice Log** single-user option records, rationale & review reminders (no voting) |
| Document lifecycle | 12-provider reference graph, transactional archive/delete/restore, auto attachment manifest | Single-user Git-free lifecycle & auto attachment manifest (`0.1.0-dev.20 Upgrade`) |
| Rich content & export | **Diagrams** + **Orbit Cards** + standalone **Orbit PDF** (`0.1.0-dev.20 Upgrade`) | Offline **Diagrams** & standalone **Orbit PDF** built in; optional **Orbit Cards** |
| GitHub projects | **Orbit Projects** binds team folders to repos, PR/Issue review, sanitized Note-to-PR | Optional network add-on **Orbit Projects** for personal repositories |
| AI agent bridge | Full team bridge (identity, reviews, permissions, decisions, lifecycle, sync) | Personal bridge (solo tasks, comments, choice log, lifecycle, local queries) |

### Personal Edition Modular Architecture (6 Offline Core + 2 Optional Network)

To deliver full suite maturity for solo users without sacrificing offline privacy or zero-account simplicity, `0.1.0-dev.20 Upgrade` organizes Personal Edition into **6 offline core plugins + 2 optional network add-ons**, all storing data under one `Orbit/` folder:

- **Offline core plugins (installed by default, zero network calls)**:
	- **Orbit Personal (`orbit-personal`)**: Solo runtime hosting the local task store, self-review queue, due reminders, single-user comments and structure selection, three-source history tracking, Git-free document lifecycle, automatic attachment manifest, Choice Log, text-width slider, and Personal Agent Bridge.
	- **Orbit Board (`orbit-board`)**: Personal task workspace supporting List, Table, Kanban Board, and Whiteboard layouts.
	- **Orbit Notify (`orbit-notify`)**: Right-sidebar reminder inbox, local document change stream, and personal writing statistics dashboard.
	- **Orbit Split View (`orbit-split-explorer`)**: Three-pane and unified file explorer with classification rules, drag-and-drop archiving, and operation undo.
	- **Diagrams (`orbit-diagrams`)**: Offline adaptive diagram theming, zoomable Full View, heatmaps, and folder-tree blocks.
	- **Orbit PDF (`orbit-pdf`)**: Standalone WYSIWYG paginated preview and PDF export plugin that runs without requiring `orbit-personal` and installs cleanly into any Team or Personal vault.
- **Optional network plugins (opt-in when network access is desired)**:
	- **Orbit Projects (`orbit-projects`)**: Connects personal vault folders to GitHub repositories for Issue/PR review and Note-to-PR publishing.
	- **Orbit Cards (`orbit-tweet-card`)**: Renders X (Twitter), GitHub, and general web URLs as locally cached, drag-resizable preview cards.

---

## 2. Identity, Properties, Permissions & Onboarding (Orbit Identity)

**Orbit Identity** is the foundation of Team Edition. It maps each person's local Git identity into shared member profiles, avatar colors, canonical note properties, folder permissions, and the collaboration event store.

### GitHub Member Recognition, Aliases & Avatar Colors

- **Local Git-only attribution**: Reads the vault repository's `git config user.email` on startup and accepts only GitHub noreply addresses (`<id>+<login>@users.noreply.github.com` or `<login>@users.noreply.github.com`). There is no manual actor-switching or impersonation fallback. A valid new member automatically registers a member card on startup or refresh.
- **Aliases and automatic folder renaming**: Click your status-bar chip (`Orbit · <alias>`) or run `Orbit Identity: Edit my alias` to change the display name teammates see. Old aliases keep resolving to your GitHub login everywhere. Saving a new alias automatically renames your managed member and weekly folders via Obsidian's link-updating rename API; if a rename must wait, the status bar displays **Folders pending** and retries automatically.
- **Deterministic avatars and `@` completion**: Each member receives a locally generated initials/character avatar and stable color shared across badges, mentions, and comment underlines—zero remote avatar fetches. Typing `@` in notes or embedded comment composers suggests members by prefix match (`@login`, `@alias`, `@{alias with spaces}`) plus broadcast mentions (`@all`, `@所有人`, `@everyone`). Clicking a member pill opens their Board view; clicking a broadcast pill opens your own mentions.
- **Optional roster reference**: Configuring `rosterSource` to a Markdown table reads backtick-quoted GitHub logins from the first column as roster suggestions without ever registering other people or inferring team roles.

### Canonical Document Properties & Automatic Attribution

- **Strict seven-property standard**: Human pages carry strictly seven YAML properties—`added`, `updated`, `Author`, `Owner`, `Agent`, `Reviewer`, `Types`. Plugin workflow state lives outside note frontmatter in the unified collaboration store and review banner, never adding an eighth property (`OC-36 B`).
- **Silent provenance-gated attribution**:
	- New Human-area notes created inside Obsidian and verified as untracked by Git automatically receive `added`, `updated`, `Author`, and `Owner` in canonical order; new Agent-area notes receive dates only. A note that you start while Obsidian is still loading receives them a few seconds later, also if you have given it its title by then. If Orbit cannot add them, its status names the note.
	- Editing a Human note's body text adds you to `Author` and updates `updated` to today after a 3-second quiet window. If you undo or delete back to the starting body within the same editing episode, the added author and date roll back cleanly without polluting your undo stack or interrupting IME composition.
	- Anyone allowed to edit a note can add or remove contributors directly in the `Author` property row via avatar remove badges on each avatar's top-right corner, a click on an avatar to choose again, and the round `+` multi-select member picker, which shows every member in the same colour as the field.
- **Creation and normalization commands**:
	- `Orbit Identity: Create attributed Markdown note` (plus optional folder context-menu entry): picks title, existing folder, and co-authors before writing and never overwrites an existing note.
	- `Orbit Identity: Normalize document properties` and `Orbit Identity: Normalize all document properties`: folds legacy fields, enforces canonical key order and Obsidian block-list formatting, and leaves body text and missing dates untouched; vault-wide application is restricted to maintainers in one commit.

### Folder Owners, Edit Permissions & Guardrails

- **Folder responsibility matrix**: Maintainers assign folder owners, editable scopes (all members, owners only, or chosen members), and duties via `Orbit Identity: Owners and permissions of this note` (`<Tools>/obsidian/access.json`). Teams can embed a live ` ```orbit-access ` block on their responsibility page.
- **Per-note priority and restrictions**: Via `Orbit Identity: Set document priority and permission`, file/editor context menus, or the status-bar dot badge, editors set priority and note owners can tighten per-note edit access. The setting is shared, not written into the note: it holds on every member's device, on Board and for agents, and stays with the note through a restart, a rename and a hand-over; after a rename, a new note under the old name starts without it. If someone changed it while the dialog was open, saving asks to review the new values first. While Orbit is still reading these settings, a note that others might not be allowed to edit stays read-only for them.
- **Advisory vs. enforced modes**: In default advisory mode, restricted notes display an inline banner ("Owned by … · You do not have edit permission") with an **Ask to edit** button that creates a Board task for the first owner. When a maintainer enables **Enforce the rules**, restricted notes open read-only, Orbit Split View blocks edits/moves/deletes inside them, Orbit Sync holds unauthorized changes locally, and Orbit Projects blocks publishing them.
- **Folder edit history**: The **Edit history** tab inside **Owners and permissions** groups Git commits under a folder into per-member editing sessions with line counts and direct diff views.

### Readable Text-Width Controls

- **Device-independent status-bar slider**: When Obsidian's **Readable line length** is enabled, a compact status-bar slider adjusts note width from `0` to `100` (`700 px` to `1700 px`, `10 px` per step). Clicking the number or double-clicking the slider resets to the team default. Each device saves its own width locally (`orbit-identity-text-width`) so laptop and ultrawide screens never fight.
- **Per-note override**: Setting optional frontmatter key `editor-width` (`0–100`) applies only to panes showing that note; **Diagrams** automatically watches text-column width and resizes diagrams to fit.
- **Commands and team defaults**: `Orbit Identity: Make text wider`, `Orbit Identity: Make text narrower` (5 steps each), and `Orbit Identity: Reset text width`; maintainers share slider visibility, default width, and slider length via team settings.

### Getting Started Guide & Interactive Tour

- **Role-aware onboarding checklist**: Open via `Orbit Identity: Open the getting started guide` or Identity settings. For members who joined within 24 hours or someone initializing a vault without maintainers yet, the guide opens automatically once after first sync and stays quiet once closed. Checklist steps (identity, sync, notification banner test, tour, first task, first comment) check themselves off automatically and link to the team's `guidePage` when configured.
- **Live interface tour**: `Orbit Identity: Show me around: a tour of the interface` highlights real controls step-by-step across Split View, Board, Notify, Comments, and Decisions, with try-it action buttons, automatic skipping of disabled plugins, and per-device progress persistence.

### Store Hosting, Diagnostics & Cache Maintenance

- **Unified central collaboration store (`0.1.0-dev.20 Upgrade` / `OC-36 B`)**: **Orbit Identity** is the sole host for the shared event journal (`Journal`), task workspace, observation history (`HistoryStore`), rename tracker (`PathMoves`), and document lifecycle service. Team storage remains strictly inside Layout 2's five top-level groups (`team/`, `records/`, `log/`, `state/`, `reports/`), where each page's priority, permission, editors and assignees are kept at `Collaboration/records/tasks-db/` (tasks themselves stay in the members' notes; each device appends to a file of its own per month, so there are no Git merge conflicts). Since `0.1.0-dev.23` Identity reads and writes them through one document store, and every plugin follows it: a page's restriction holds after a restart, a rename and a hand-over, and on every member's device.
- **Cross-device `AccountState` and managed member folders**: Read watermarks, archived to-dos, snooze timers, and onboarding progress write per device under `state/accounts/` and fold newest-wins (LWW) with zero Git conflicts. Managed member folders, personal board links, and weekly folders are provisioned automatically under `memberRoot` / `weeklyFolder` and tracked via binding markers so handwritten folders are never adopted by name.
- **One-step cache cleanup and history packing**: `Orbit Identity: Rebuild caches and clean up` previews and removes stale local installer backups, old temp files, other-login snapshots, and migrated reminder files while keeping shared records intact; maintainers also receive a shared cleanup pass for obsolete snapshots and 180-day inactive device files, alongside monthly packing of settled events and history older than 30 days.
- **Sanitized global diagnostics and performance telemetry**: `app.orbitDiagnostics` aggregates errors, warnings, and slow-operation spans across all suite plugins, strips sensitive note prose, tokens, and emails, appends monthly JSONL files under `Collaboration/log/diagnostics/YYYY-MM/<login>--<device>.jsonl`, and prunes logs older than three months automatically.

---

## 3. Auto Sync, Smart Merging & Safety Guardrails (Orbit Sync)

**Orbit Sync** automates every background Git operation for a team vault so concurrent writing, folder moves, and shared configuration updates converge across devices in seconds without manual Git commands.

### Background Pull, Commit & Push

- **Automated sync loop**: Smoothly takes over background syncing from Obsidian Git, running periodic stage, commit, pull, and push cycles. A compact status-bar chip reflects live health (Synced, Syncing, Conflicts, Paused, Needs attention) and opens a popover with **Sync now**, **Pause/Resume**, and recent sync activity.
- **Quiet background operation**: Routine syncs never trigger intrusive popups. Transient network errors retry with backoff; only actionable situations (merge conflicts, mass-deletion holds, filename collisions, or permission holds) surface in the status bar, sync popover, and Notify inbox.
- **Explicit pause API**: Maintainers and agents pause Orbit Sync before bulk file moves, property migrations, or manual commits and resume afterward so large changes land as one clean commit.
- **Orbit's own bulk work arrives whole**: Archives, deletions, restores, clean-ups and store moves wait until sync has stopped and let it go on when they are done, so teammates never receive half of a change. A pause you set stays yours, sync waits while Orbit finishes an interrupted archive, deletion or restore, and two Obsidians on one vault folder take turns.

### Three-Way Word-Level & Structured Merging

When two members edit the same file concurrently, Orbit Sync applies format-aware merging instead of crude line conflicts:

- **Word-level 3-way Markdown merging**: Pairs the lines of both versions first, then merges word by word inside a line that both of you edited (mixed Chinese and English included). A new item stays exactly as it was written and stays under its heading or item. When both changed the same words, or the lines cannot be told apart for certain, your text stays and a conflict record keeps the other version.
- **Canonical YAML property merging**: Reconciles frontmatter keys cleanly—for instance, simultaneous edits by two teammates merge both new `Author` entries and the latest `updated` date conflict-free.
- **Structured JSON and JSONL merging**: Merges diagnostics logs, whiteboard coordinates, explorer histories, and structured store files by line union or timestamp semantics rather than brittle line diffs.
- **Atomic writes with zero conflict markers**: Writes merged output atomically via temp-and-rename and never leaves raw Git `<<<<<<<` markers inside human Markdown files.

### Conflict Resolution Cards & Non-Disruptive Live Editor Updates

- **Visual conflict cards**: True overlapping edits store the remote variant in `Collaboration/state/conflicts/` and display clean side-by-side resolution cards in the editor and Notify's **Conflicts & Escalations** section—letting you pick **Keep mine**, **Take theirs**, **Keep both**, or edit manually and mark resolved. You can settle neighbouring passages in either order, even if you deleted a line that a teammate edited. If the same line appears in two sections, the card checks its position and surrounding text so that only the right copy changes. A choice reaches the note in every view and changes only what the conflict was about: a file that somebody changed afterwards stays as it is, and the card says so. A deleted file goes to the trash. Only members who may edit the file can settle its conflict; the card tells the others who is in charge.
- **Undo-safe live editor patching**: Incoming remote changes to an open note apply through non-history CodeMirror 6 transactions that preserve cursor position, scroll anchor, and your `Cmd/Ctrl+Z` undo stack. What you type, what a pull brings and what another plugin writes at the same moment all stay, in every pane and canvas card that shows the note. While an input method is composing, only the pane waits; it follows as soon as you have finished.

### Team Settings Sync, Workspace Defaults & Protected Paths

- **Live team settings distribution**: Maintainers declare per-plugin sharing policies (`shared` with device-local exceptions in `local`) in `Tools/obsidian/sync.json`. Updated settings propagate and apply live via `onExternalSettingsChange` with no Obsidian reload; managed fields display the maintainer label and stay locked on member devices.
- **Workspace and right-sidebar defaults**: Maintainers share baseline sidebar structure (`Tools/obsidian/layout.json`). By default, each device adds **Orbit Notify** and **Orbit Comments** to the right sidebar once, alongside bell and comment ribbon icons on the left; closed defaults stay closed, actively used core panes stay kept, and **Apply team layout** restores the baseline anytime.
- **Maintainer-authoritative protected paths**: Core team files (`protection.json`, `access.json`, `sync.json`, `projects.json`) trust only maintainer commits. `0.1.0-dev.20 Upgrade` extends the same maintainer-only authority to the repository root `.gitattributes` (`OC-34 B`); unauthorized local edits are safely parked under `.git/orbit-sync/kept/` instead of pushed. A damaged rules file, or one from a newer version, opens nothing: the last readable version stays in force until a maintainer repairs it.

### Private Folder Auto-Sorting & Sync Safety Guards

- **Automatic `私有/` isolation**: Orbit Sync maintains managed `.gitignore` rules so `私有/` (and matching private folder names) plus plugin caches never enter Git history or reach teammates, and sorts marked private files out of shared paths.
- **Mass-deletion guardrail**: Holds suspicious deletions, including a collaboration folder dragged out of place or a single shared record that Orbit did not remove itself. Other work can still sync. **Restore the files** brings the missing originals back. When you restore a page, its discussions and votes return for everyone without a separate deletion prompt.
- **Case and Unicode path collision halt**: On case-insensitive macOS/Windows filesystems, if a pull discovers two paths differing only in letter case or Unicode normalization, Orbit Sync halts the pull immediately and names the colliding paths until a maintainer removes one (`OC-33 A`), preventing silent overwrites.
- **Local hold for unauthorized edits**: Under enforced edit rules, a member's local changes inside a restricted folder, or in a note that its owner restricted, are held safely under `.git/orbit-sync/` rather than discarded, letting the member discard or request permission without losing work.

---

## 4. Document Lifecycle, Change History & Automatic Attachment Manifest (Document Lifecycle)

Notes rarely stand alone—each document links to tasks, decisions, reviews, comments, mentions, backlinks, and embedded media. The **Document Lifecycle** subsystem makes archiving, deleting, restoring, renaming, and tracking attachments atomic, previewable, and reversible.

### 12-Provider Reference Graph & Archive Impact Dialog

- **Suite-wide 12-provider impact scan**: Before archiving or deleting a note, Orbit scans twelve cross-plugin reference providers: Markdown backlinks, embedded images and attachments, linked tasks (including subtasks and source links), related decisions, review records, comment threads, `@` mentions, pending notifications, project bindings, whiteboard card references, managed folder maps, and active change anchors.
- **Interactive impact dialog**: Triggered from the file context menu (**Archive with what belongs to it…**), multi-select menu, or `Orbit Identity: Archive this document with what belongs to it`. Affected records appear grouped by kind with per-item, per-group, and select-all controls so you decide exactly what archives alongside the note and what stays behind.

### Transactional Archive, Delete, Restore & Rename Tracking

- **Dated archive folders with recorded origin**: Confirmed archive actions move selected notes and chosen exclusive attachments into dated archive folders (such as `Archive/YYYY-MM/`) while recording original paths and related actions in lifecycle logs, immediately removing archived files from every plugin's active scan scope.
- **One-step full restore**: Right-click an archived note or folder (**Restore with what went with it…**) or run `Orbit Identity: Restore this archived document with what went with it` to preview every item returning to its original location and restore the entire bundle in one confirmation.
- **Retry and dangling-reference settlement**: Every lifecycle operation receives a unique operation ID supporting interrupted retries (`lifecycle.retry`) and dangling-reference cleanup (`lifecycle.settle` / `lifecycle.collect`).
- **Cross-commit rename tracking (`PathMoves`)**: A device-local Git move index (`moves-index`) paired with document lifecycle records keeps comments, edit timelines, reviews, and task links attached even when notes move or rename outside Obsidian. A note that is cut and pasted elsewhere within the hour counts as moved on every device, and a link to a note that reuses an earlier note's name never jumps to that earlier note, nor to a different note that a colleague had under the same name. Orbit rewrites a stored link only when it is certain which note is meant. While it is still reading the commits of a pull, or Git does not answer, a task shows the link as it was saved, and nothing is rewritten.

### Document Change History View (ChangesView)

- **Session-grouped revision timeline**: Open from any note's menu, header action, or Notify's standalone **Changes** section to inspect revision episodes by author, timestamp, added/removed line counts, and readable text diffs.
- **Flexible diff display**: Toggle **Inline vs. Side-by-side** diff mode and **Include properties (YAML frontmatter)**; preferences save per device.
- **Comment version markers and read watermarks**: Annotates each historical revision where a margin comment was originally written and tracks per-account "last seen" marks so you immediately see what changed since your last visit.

### Automatic Attachment Manifest & Broken-Link Detection

- **Live attachment registry (`LifecycleMonitor`)**: Watches note creations, renames, archives, deletions, and embed edits in the background to keep `registries.json` synchronized automatically with every attachment and its referencing notes—no manual manifest bookkeeping.
- **Archived and deleted link chips**: Active notes referencing an archived or deleted note/attachment display clear inline status chips ("Archived" / "Deleted") so authors spot broken references immediately or jump straight to restore the target.
- **Health and activity inspection**: `lifecycle.health` and `lifecycle.log` expose unsettled references, orphaned attachments, and recent lifecycle audit entries on demand.

### Personal Edition Git-Free Single-User Lifecycle

- **`0.1.0-dev.20 Upgrade`**: Brings lightweight Git-free document lifecycle management to Personal Edition—delivering pre-archive impact checks, linked task/comment archiving, automatic attachment manifests, broken-link chips, and one-step restoration backed entirely by local logs inside `Orbit/`.

---

## 5. Three-Pane Folder Navigation & Workspace Organization (Orbit Split View)

**Orbit Split View** (formerly Split Explorer) replaces Obsidian's single long file tree with a structured multi-pane explorer designed for large team vaults and tidy personal workspaces alike.

### Three-Pane Split Layout & Unified View

- **Three dedicated panes**:
	- **Top pane (Pinned Reference)**: Keeps high-frequency reference areas (such as company, team, and handbook folders) always anchored in view.
	- **Middle pane (Domain Switcher)**: Features a compact 26 px horizontally scrollable icon bar at the top for instant switching between product, project, or functional areas without endless tree scrolling; right-click any pane for quick pane display controls.
	- **Bottom pane (Agent & Tooling Area)**: Isolates English agent specs, memory, tools, collaboration storage, and attachments from everyday human writing.
- **Instant unified view toggle**: Switch seamlessly between the three-pane layout and a unified single-tree view whenever you prefer browsing everything together.

### Classification Rules, Review Filters & Hidden Files

- **Declarative classification rules (`.split-explorer`)**: Configure pane assignments, folder ordering, section labels, and icons via settings or `.split-explorer` rules; Orbit Sync shares team rules automatically.
- **Built-in quick filter toggles**: Toolbar switches filter directly to **Pending review** documents or show/hide `日志/` (logs) and `Agent 文档/` (agent drafts) subfolders with one click.
- **Controlled hidden-file visibility**: Optionally display dot-prefixed configuration files and folders (`.obsidian`, `.gitattributes`) when troubleshooting while keeping them out of the way during normal writing.

### Safe Drag-and-Drop, Batch Archiving & Change History Undo

- **Link-preserving drag and drop**: Moving notes or folders across panes always routes through Obsidian's internal rename API so wikilinks and relative links stay valid, triggering lifecycle impact prompts whenever items drag into an archive folder.
- **Multi-select batch operations**: Select multiple files or folders to move, archive, or restore in a single step.
- **JSONL explorer history and undo**: Every move, rename, or reorganization appends to a per-device monthly JSONL history log (`Collaboration/log/explorer/` in Team, `Orbit/` in Personal), allowing step-by-step inspection and safe undo.

### Team Guard Integration & Third-Party Plugin Compatibility

- **Permission-aware guards**: Orbit Split View asks Orbit Identity whether you may change a page or folder when you start an action, and again right before it writes. This covers dragging, cut and paste, archiving, renaming, new notes, files dropped in from outside, Undo and Restore; moving a folder counts for everything inside it. While the rules only remind, you see one reminder per action. Once they are enforced, a refused action changes nothing and names the people to ask. The tooltip of a folder shows who is in charge there.
- **Right after Obsidian starts**: a new note waits a few seconds until your account and the rules are known; other changes ask you to try again in a moment. In a team's vault you cannot move files in the lists or create notes while Orbit Identity is turned off, and the message says so.
- **Review badges and quick actions**: Folders and files holding pending agent reviews display subtle status badges and direct context-menu shortcuts into the review workflow.
- **Ecosystem compatibility**: Works smoothly alongside Iconic folder icons/colors, Git status indicators, and native Obsidian file-menu actions.

---

## 6. Task Board & Freeform Whiteboard (Orbit Board)

**Orbit Board** pulls checkboxes, structured tasks, agent reviews, team votes, `@` mentions, and announcements across the entire vault into one fast workspace with multiple views and dependency mapping.

### Six Workspace Tabs & Related-to-Me Focus

Team Edition organizes the Board into six focused tabs (Personal Edition streamlines to solo tabs):

- **Related to me**: Surfaces everything waiting on your action right now, with per-category counts kept in strict 1:1 parity with **Orbit Notify** (`OC-37 B`).
- **Tasks**: Combines structured tasks, opted-in whole-note tasks (`orbit_kind: document-task`), and scanned Markdown checkbox candidates.
- **Reviews**: Lists every agent page in Pending review, Changes requested, Revised, or Approved state with direct links to prose and review feedback.
- **Decisions**: Aggregates open, closed, and archived team votes with direct voting and audit details.
- **Mentions**: Collects `@you` mentions and optional broadcast mentions across notes and comments. Converting a mention into a task pins a block ID at the source when possible. If a teammate converts it first, **Ctrl+Enter** (**Cmd+Enter** on Mac) leaves your text in the dialog. If you choose **Open the created task**, select **Undo** within ten seconds to return to your draft.
- **Message board (Posts)**: Hosts team announcements and broadcast posts filterable by kind and state.

### Four Task Layouts: List, Table, Kanban Board & Whiteboard

Switch between four task visualizations inside the **Tasks** tab at any time:

- **List view**: Collapsible groups by status, assignee, priority, project, or ungrouped—compact and fast for daily triage.
- **Table view**: Configurable columns and order (priority, labels, project, due date, assignees, created, updated) with clickable ascending/descending column sorting for planning meetings.
- **Kanban Board view**: Columns by workflow status (To do, In progress, In review, Done, plus optional Backlog and Canceled) with smooth drag-and-drop status transitions.
- **Whiteboard view**: Freeform 2D spatial canvas for arranging task cards and visualizing blocking/dependency edges. Card coordinates store per device without merge conflicts, and any selection exports on demand to a native Obsidian `.canvas` snapshot.

### Where Tasks Live, Embedded Detail Views & Dependencies

- **Where tasks live**: A task has one home. A new task is a block in the task note of its first assignee (`任务与待办.md` in that member's folder), which Orbit maintains and you edit on the Board; a whole-note task and a checkbox stay in the note where they were written. Text that you add to a task note yourself is never rewritten. There is no second copy of a task that could go out of date: the menu entry **Migrate personal tasks to database** of `0.1.0-dev.20` to `dev.22`, which wrote one that nothing read, is gone.
- **Assigning tasks in restricted folders**: If a teammate already has a task note managed by Orbit, folder rules alone do not stop you assigning them a task or using **Ask to edit**. You can still edit only the tasks you have permission to change. After a sync, Orbit Identity checks the note as it saves your changes. You can edit or reorder tasks without waiting for another scan. When two people change the assignees, **Load the latest values** takes the entire saved list and keeps your input in fields nobody else changed.
- **Changing the same task at the same time**: If a teammate changes something else about a task while your change is being saved, Orbit keeps both. People, labels, prerequisites and related tasks take what each of you adds or removes. If your teammate changes the very field you are changing, Orbit keeps theirs and tells you, so you can look again. A change that still waits to be saved is never written under another account.
- **Leaving the whiteboard**: Closing the Board triggers a save. If saving fails, Orbit retries under the original account while the plugin runs. If a teammate moved a card in the meantime, Orbit keeps their position and tells you, even after **Tidy layout**. Other cards still save. Obsidian waits up to three seconds on quit. If you see a save warning, check the account and wait for the save before quitting.
- **In-Board embedded detail panels (`0.1.0-dev.20 Upgrade` / `OC-39`)**: Clicking any task or decision card inside Board—or opening one from **Orbit Notify**—opens a rich embedded detail panel directly inside Board rather than dumping you onto a raw Markdown line. Edit title, description, status, assignees, priority, due date, labels, parent/subtasks, blocking dependencies (with cycle detection), linked notes, and embedded comment threads in one place.
- **Full task graph**: Supports parent-child hierarchies, multi-edge `blocks` / `blockedBy` dependencies, multiple linked documents, source-passage backlinks, and full field-change history.

### Scan Scope, Filtering, Sorting & Device-Local View Preferences

- **Configurable scan scope**: Open **More actions (⋯) → Scan scope…** to define watched and excluded vault folders (protected private and archive folders are always excluded; capped at 5,000 files and 1 MiB per file).
- **Multi-dimensional filters and shared views**: Combine filters on status, priority, assignees, labels, project, and due date; adjust comfortable/compact density and Done/Canceled visibility; save reusable team views as shared collaboration records.
- **Team defaults vs. personal device views**: Maintainers push baseline defaults via **Display → Save as team default**, while each member's layout, filters, sorts, and folded groups persist device-locally (`orbit-board-view:<login>`) so devices never overwrite each other.

### Message Board, Period Archiving & Personal Edition Board

- **Period archiving of completed tasks**: Periodically rolls older completed tasks into archived period views to keep active boards crisp and fast.
- **Team Message Board**: Publishes pinned or routine team announcements that automatically flow into every teammate's **Orbit Notify** inbox.
- **Personal Edition Board**: Shares all four task layouts and embedded detail panels without team-only controls, connected directly to the solo `Orbit/` task store.

---

## 7. Notification Inbox, Team Activity & 6-Dimension Stats (Orbit Notify)

**Orbit Notify** serves as your right-sidebar action inbox and team radar—combining personal to-dos, live team progress, and calibrated analytics without noisy popups.

### Board-Aligned Inbox Sections & To-Do Actions

- **Unified high-cohesion inbox (`0.1.0-dev.20 Upgrade` / `OC-38 B`)**: Backed by one shared state model with Board, grouping incoming items cleanly by urgency and meaning:
	- **Conflicts & Escalations**: Sync merge conflicts, permission holds, suite release notices, and actionable alerts pinned at the top.
	- **Board-aligned action queues**: Covers **Tasks**, **Reviews**, **Decisions**, **Mentions**, **Discussions (comment replies)**, and **Notices (Message Board posts)** with strict 1:1 badge count parity against **Orbit Board · Related to me** (`OC-37 B`).
	- **Progress**: Tracks status updates on watched items and GitHub PR review requests.
	- **Changes**: Kept as a standalone section listing recently modified watched notes; clicking any entry opens **ChangesView** directly.
- **Fast triage actions**: Expand context inline, **Mark read**, **Snooze**, **Archive to-do**, or **Mark all read**; repeated events in the same thread or time window fold automatically to prevent inbox fatigue.

### Native OS Banners, Cross-Device State & Precise Routing

- **Configurable native desktop banners**: Delivers native OS notifications for high-priority events (with a privacy switch controlling body previews and a built-in test button to verify OS permissions). Routine background syncs never trigger banners.
- **Conflict-free cross-device read state**: Read watermarks, archived to-dos, snooze timers, and Bulletin visit timestamps sync across all your devices through per-device `AccountState` files with newest-wins folding—never causing Git conflicts.
- **Precise target routing**: Clicking tasks or decisions jumps directly to their in-Board detail panels (`OC-39`), clicking comments focuses the exact anchored note passage, and clicking document changes opens **ChangesView**. Choose per device whether links open in the current tab, a new tab, or a split pane.
- **Notices and release announcements**: Message Board posts and maintainer-committed suite release records (`releases/`) arrive in every member's inbox with direct upgrade notes.

### Full-Screen Team Activity Bulletin & Git Activity Feed

- **Full-screen Bulletin view**: Opens as a dedicated workspace tab (optionally auto-opened at startup) presenting a filterable, groupable team timeline of Git commits, note updates, comments, task moves, and decision milestones.
- **Smart Git activity deduplication**: Scans local Git history while filtering out internal store housekeeping commits, mechanical reformatting, and duplicate merges so only meaningful prose and collaboration changes surface, each linking straight to its diff.

### 6-Dimension Team Activity & 12-Widget Stats Dashboard

Inside **Orbit Notify**'s Statistics tab, a built-in analytics dashboard turns local vault history into clear visual insight with zero external BI tools:

- **Six calibrated activity dimensions**: Measures meaningful writing output, editing participation, comment interaction, task execution, review feedback, and decision participation while filtering bulk pastes, auto-generated files, and bot churn.
- **Twelve visualization widgets**: Includes contribution heatmaps, daily trend line/bar charts, member leaderboards, folder contribution breakdowns, collaboration word clouds, review turnaround times, task completion and backlog trends, comment resolution metrics, decision participation rates, active streaks, and custom period comparisons.
- **Customizable layout and local cache**: Reorder and resize widgets freely and filter by time window, member, or folder. Daily aggregates cache locally in `.gitignore`-protected `stats-cache/days-v1.json` for instant reloads with incremental updates.

### Personal Edition Inbox & Local Activity Feed

- **Git-free local activity feed**: In Personal Edition, **Orbit Notify** tracks local note saves, task updates, and Choice Log review dates without requiring Git, producing a clean daily change log and personal reminder queue.
- **Personal writing and completion metrics**: Reuses the same SVG charting engine for daily writing heatmaps, active hours, task completion trends, and top folder breakdowns—stored entirely on your device.

---

## 8. Margin Comments, Structure Selection & History-Following Anchors (Orbit Comments)

**Orbit Comments** brings modern document-margin discussions to plain Markdown without injecting comment syntax or HTML tags into your notes—and keeps threads anchored even as prose evolves.

### Text-Range Comments, Multi-Block Structure Selection & Entry Points

- **Inline passage commenting**: Select any text in Live Preview or Reading View and start a thread via the floating action button, editor context menu, header button, or shortcut. Supports `@` member completion, Markdown formatting, and automatic unsent-draft persistence per device and account.
- **Multi-block structure selection (`Mod+Shift+K`)**: Press `Mod+Shift+K` to select and comment on fifteen complete Markdown block kinds (headings, paragraphs, ordered/unordered list items, blockquotes, code fences, diagram blocks, tables, callouts, math blocks, horizontal rules, embeds, footnotes, link cards, HTML blocks, and frontmatter). Hold `Shift` to extend across adjacent blocks and use arrow keys to grow to enclosing sections or shrink back, with exact anchor alignment between Live Preview and Reading View.

### Margin Note Rail, Right Sidebar & Foldable Quotes

- **Two complementary reading surfaces**:
	- **Editor margin rail**: Displays sticky-note comment cards beside their anchored paragraphs on wider screens, with configurable margin width and auto-fold controls so prose stays uncluttered.
	- **Right Comments sidebar**: Toggle anytime via the left ribbon speech-bubble icon to browse all open and resolved threads on the current note (with per-device/per-account Show Resolved preference)—ideal on narrow screens or long reviews.
- **Safe quote rendering and long-quote folding**: Each thread displays the quoted passage safely escaped against nested markup; long or multi-block quotes fold neatly with one-click expansion.
- **Complete thread lifecycle**: Reply in threaded conversations, edit your own posts, delete via content-free reversible receipts, **Resolve / Reopen** threads, and jump directly to anchored passages.

### Cross-Version History Tracking & Detached-Anchor Recovery

Plain-text notes change constantly; Orbit Comments runs a multi-stage anchor engine so discussions follow revisions reliably:

- **Tiered adaptive re-anchoring**: Re-locates comments across edits and moves using exact offsets, context fingerprints (`C1–C7`), structural block cues (`E1–E4`), and relocation heuristics (`R1–R3`), caching locations locally and sharing lightweight device anchor hints (`anchors/`) so teammates land on the same passage.
- **Historical checkpoints and manual reattachment**: When a quoted passage is heavily rewritten or removed, the thread never vanishes silently—it marks itself as needing reattachment, preserves the original excerpt with a jump link to the exact revision snapshot in **ChangesView**, and lets you select a new passage to reattach in one click.

### Review Integration, Emoji Reactions & Agent Identity Badges

- **Agent review loop**: Connects seamlessly with the review callout banner on agent-authored pages—reviewers leave margin comments and submit **Changes requested**, agents inspect comment threads and mark **Revised**, and reviewers confirm **Approved** with full timeline history.
- **Lightweight emoji reactions**: React to individual comments with emoji instead of posting "+1" noise.
- **Three-part Agent badges**: Comments posted by AI agents through the bridge display explicit Agent identity tags (agent label, harness name, and model name) so humans immediately distinguish teammate remarks from agent feedback.

### Personal Edition Three-Source History & Self-Review Comments

- **Git-free three-source history tracking**: In Personal Edition, anchor tracking automatically uses Git commits when present and gracefully falls back to Obsidian Sync version history or native File Recovery snapshots when no Git repo exists.
- **Self-review and study annotations**: Capture reading reflections, open questions, and revision reminders in page margins and work through unresolved threads systematically from **Orbit Notify**.

---

## 9. Team Decisions & Personal Choice Log (Orbit Decisions / Choice Log)

When a team needs a clear, auditable call—or when a solo user wants to remember why a key choice was made—Orbit provides **Orbit Decisions** in Team Edition and the single-user **Choice Log** in Personal Edition.

### Inline Vote Creation & Embedded Ballot Cards

- **Two zero-friction creation paths**:
	- Type `/投票` (or invoke the create-decision command) inside any note to fill in the question, context, options, single/multi-choice mode, and deadline, immediately inserting a live ballot codeblock.
	- Select an existing bulleted or numbered list in your note and choose **Convert list to vote** from the context menu to turn list items directly into ballot options.
- **Embedded live ballot cards**: Decision codeblocks render in both Reading View and Live Preview as interactive cards displaying option vote bars, participant avatars, countdown, status badge, and direct vote buttons—also aggregated centrally in **Orbit Board · Decisions**.

### Format 2 Voting Rules, Quorum & Tie-Breaking

**Orbit Decisions** tallies votes from append-only decentralized journal events so offline ballots converge deterministically after sync:

- **Quorum, grace periods, and auto-extension**: Configure minimum voter participation (quorum), closing deadlines, and grace windows; votes approaching deadline without quorum or after late edits can auto-extend under explicit rules so major decisions never slip through unnoticed.
- **In-place revision with re-review prompts (Format 2)**: Revising option text or decision context before close records a clean diff and flags existing votes for re-confirmation, prompting voters to check the updated wording.
- **Explicit tie-breaking**: If the top options tie at close, the decision escalates automatically to the designated team tie-breaker (`team.json`), who settles the tie via an immutable `tiebreak` flag recorded in the audit log.

### Decision Review, In-Place Revision & Cross-Linking

- **Embedded detail panel (`0.1.0-dev.20 Upgrade` / `OC-39`)**: Opening a decision from an inline card, Board, or Notify launches a unified detail view combining context, per-option rationales, full revision and voting history, and an embedded discussion thread.
- **Decision lineage and archiving**: Link superseded or related decisions to trace how policy evolved over time; closed decisions can be archived as read-only and tucked into a separate folded group.

### Personal Edition Choice Log (Single-User Option Records)

- **Purpose-built for solo thinking (`0.1.0-dev.20 Upgrade`)**: Personal Edition excludes all voting, quorum, majority, and tie-breaking language, offering instead a focused **Choice Log** stored under `Orbit/data/choices/`.
- **Capture the "why" behind your choices**: Each entry records the context, candidate options with pros and cons, the chosen path, reasoning at the time, and an optional **review reminder date** that resurfaces in Personal **Orbit Notify** so you can revisit whether the choice still holds up months later.

---

## 10. GitHub Project Workspace & Note-to-PR Publishing (Orbit Projects)

**Orbit Projects** bridges knowledge-base design documents and engineering repositories so you can browse repos, review pull requests, triage issues, and publish vetted specifications directly inside Obsidian.

### Zero-Config GitHub Authentication & Credential Safety

- **Automatic local credential reuse**: In default auto mode, **Orbit Projects** matches your vault's GitHub identity to your existing local GitHub CLI (`gh auth login`) or Git credential helper—no manual token pasting required.
- **Flexible auth and enterprise support**: Also supports interactive GitHub Device Flow sign-in, Personal Access Tokens (PAT), and self-hosted GitHub Enterprise Server (GHES). Tokens and API endpoints stay strictly device-local and never enter shared settings or Git commits.

### Smart Vault-Folder to Repository Binding

- **Folders as live project workspaces**: Maintainers bind any vault folder (such as `Projects/ExampleApp`) to one or more GitHub repositories via folder context menus or the Projects view (stored in `<Tools>/obsidian/projects.json`).
- **Smart repository matching & multi-repo workspaces (`0.1.0-dev.20 Upgrade`)**: Suggests matching GitHub repositories automatically from local workspace checkouts, folder names, and existing note links; opening any note inside a bound folder connects you straight to its linked engineering context.

### Repository Overview, Issue & Pull Request Review

- **Repository dashboard and filtered lists**: Inspect repository metadata, branches, labels, open Issues, and Pull Requests in one dedicated tab with fast filters for state, author, reviewer, label, milestone, and search query.
- **Progressive-disclosure detail view & code review (`0.1.0-dev.20 Upgrade`)**: Displays PR and Issue details in clean progressive layers—headline status, checks, description, and primary actions upfront, with expandable commit lists, file diffs, and inline review discussions rendered through a safe XSS-hardened GFM pipeline.
- **Inline actions and vault backlinks**: Comment, manage labels and assignees, open or close Issues/PRs, submit PR reviews directly from Obsidian, and see reverse-links to every vault note referencing `#number`.

### Sanitized Note-to-PR Publishing

- **Automated sanitization pipeline**: Publishing a note strips internal team properties, rewrites or validates internal vault links, packages referenced images cleanly, and presents a full preview and diff before touching the remote repository.
- **One-click branch and PR creation**: Creates a clean branch, commits the vetted Markdown, and opens a GitHub Pull Request directly. Notes locked by enforced folder permissions automatically block unauthorized external publishing.

### Local Cache Acceleration, Suite Links & Optional Personal Mode

- **Instant cached views with ETag refresh**: Persists repository lists, cards, and inbox snapshots locally under `snapshots/` so tabs open immediately and refresh quietly in the background via GraphQL and HTTP ETag conditional requests.
- **Deep suite integration**: PR review requests assigned to you feed directly into **Orbit Notify**; pasted GitHub links render as rich **Orbit Cards** using Projects' credentials and cache; Issues and PRs link smoothly with Board tasks.
- **Optional Personal add-on (`0.1.0-dev.20 Upgrade`)**: Personal Edition users can opt into **Orbit Projects** with personal GitHub credentials to connect coding repos with solo notes—zero team plugins required.

---

## 11. Adaptive Diagrams, Smart Link Cards & PDF Export (Diagrams / Orbit Cards / Orbit PDF)

These three content plugins work effortlessly inside the suite while also standing strong on their own, turning notes into publication-ready architecture specs, curated link libraries, and clean PDF deliverables.

### Adaptive Diagram Engine, Heatmaps & Folder Trees (Diagrams)

- **Dual-engine compatibility (`OC-17` preserved)**: Seamlessly themes and sizes diagrams across both Obsidian `1.15+` Pele and slim, lazy-loaded Obsidian `1.14` Mermaid—loading renderer assets only when a note actually contains diagram blocks so plain notes stay instant.
- **Theme-aware styling and live width adaptation**: Adapts node strokes, contrast, and palette cleanly across light and dark themes and automatically reflows diagram dimensions whenever the note's text-column width changes (including **Orbit Identity**'s text-width slider).
- **Zoomable Full View & 2× PNG copy**: Every diagram offers a one-click **Copy image** action in both its corner toolbar and its full-screen modal (alongside smooth wheel zoom, drag pan, fit-to-screen, and reset controls), and repairs Obsidian's right-click **Copy image** for embedded SVG, WebP, GIF, AVIF, BMP, and TIFF images by rasterizing them to crisp 2× PNGs.
- **Vault-native visualization blocks**: Supports ` ```heatmap ` activity heatmap blocks and ` ```orbit-folders ` live folder-tree blocks with clean declarative syntax.
- **Syntax validation API (`api.check`)**: Exposes deterministic syntax checking so humans and AI agents verify diagram blocks before publishing.

### X, GitHub & Web Preview Cards (Orbit Cards)

- **Three rich link card formats**: Automatically transforms standalone or formatted URLs in Reading View and Live Preview into crisp preview cards:
	- **X (Twitter) cards**: Renders author avatar, verification badge, post text, media thumbnails, timestamp, and engagement metadata.
	- **GitHub cards**: Detects repository, Issue, and Pull Request links and reuses **Orbit Projects**' local credentials and cache to show live Open/Merged/Closed status, labels, and summaries—even for private repos.
	- **General web cards**: Extracts title, summary, favicon, and Open Graph cover imagery for clean reference embeds.
- **Smart paste and drag resizing**: Converts pasted URLs into cards on demand and lets you resize card width via `|N` syntax or by dragging the card edge directly.
- **Local cache, offline toggle, and SSRF guard (`OC-09 A`)**: Caches metadata locally in `cache.json` with a device-local offline switch. General web fetches enforce strict SSRF protection, blocking loopback, private LAN, link-local, and reserved benchmark ranges (including `198.18.0.0/15`) by default while leaving X and GitHub API channels unaffected.

### WYSIWYG Paginated Preview & PDF Export (Orbit PDF)

- **True WYSIWYG paginated export**: Opens a live paginated preview inside Obsidian showing exact page breaks, paper sizes (A4, Letter, and more), margins, headers/footers, and scaling—faithfully rendering tables, syntax-highlighted code, callouts, diagrams, and link cards before exporting to PDF.
- **Standalone operation (`0.1.0-dev.20 Upgrade` / `OC-25`)**: Decoupled from `orbit-personal`, **Orbit PDF** ships built into Personal Edition's offline core and installs independently into Team Edition or any standard Obsidian vault.

---

## 12. Shared UI System, One-Step Installer & Agent Bridge (Orbit Core / Installer / Bridge)

Beneath the individual plugins, a shared UI kit, a verified cross-platform installer, and a deterministic local Agent Bridge give the entire suite one coherent feel and first-class AI workflow support.

### Unified Visual Tokens, UI Components & Bilingual Interface

- **Consistent design system**: Every plugin shares unified design tokens (color, typography, radii, elevation, spacing) and layered CSS (`@layer orbit-tokens, orbit-primitives, orbit-plugin`), delivering identical controls, segmented bars, toolbars, modal layouts, date and member pickers, virtualized lists, timelines, diff views, keyboard row navigation, and six pure-SVG chart types across every view. Every kit-drawing plugin stays self-contained with its own `tokens.css` (so standalone plugins render cleanly on their own), while **Diagrams** and **Orbit Cards** carry zero Kit CSS bytes.
- **Built-in Simplified Chinese and English UI**: Bilingual dictionaries cover `shared`, `collab`, and `personal` domains with English source keys and Simplified Chinese translations. The suite defaults to natural Simplified Chinese with a device-local **Language** setting (`Settings → Orbit Identity` in Team, `Orbit Personal` in Personal) that refreshes commands and views live without changing stored paths or protocol fields. `0.1.0-dev.20 Upgrade` wires each plugin to register only its required shared UI translation slices at load—eliminating cross-plugin locale bloat and missing translations while preserving strict Personal wording boundaries.
- **Snappy responsiveness**: Optimistic update ledgers, skeleton loading states, keyed incremental lists, and single-file incremental index snapshots keep large vaults with thousands of notes and tens of thousands of events responsive.

### Cross-Platform One-Step Installer & Checksum Verification

- **Double-click installation with zero CLI friction**: Download `orbit-installer-macos-linux.zip` (macOS/Linux) or `orbit-installer-windows.zip` (Windows) from the release page, unzip, and double-click **Install-Orbit.command** (macOS) or **Install-Orbit.cmd** (Windows), or run `./install.sh` (Linux). Built-in graphical folder pickers (macOS JXA, Linux Tkinter, Windows WinForms) pair with automatic discovery of Obsidian's known vaults.
- **Edition isolation and safety guarantees**:
	- Verifies every downloaded archive against release `SHA256SUMS` before writing, enforces zip path-traversal checks, preserves existing plugin settings, requires no administrator privileges, and rolls back cleanly on any failure; `0.1.0-dev.20 Upgrade` adds concurrent asset downloads and direct tag resolution beyond GitHub's single-page release cap.
	- `editions.mjs` declares the Team (10 plugins) and Personal (6 offline core + 2 optional network add-ons) manifests with mutual-exclusion guards to prevent mixed installations. Refuses accidental overwrites on Orbit Sync-managed team vaults unless a maintainer passes `--team-vault` (`-TeamVault` on Windows), and never uninstalls plugins from a team vault.
	- Supports CLI flags for `--edition collab|personal`, `--with-network` (adds the 2 optional network plugins to Personal's default 6 offline core plugins), `--vault`, `--version`, `--pre`, `--dry-run`, `--offline`, `--downgrade`, `--yes`, and `--uninstall`, using `GITHUB_TOKEN`, `GH_TOKEN`, or signed-in GitHub CLI for private releases.

### Local Agent Collaboration Bridge Overview

To make human-agent teamwork reliable and auditable, Orbit exposes a deterministic local CLI bridge (`orbit-core/node/agent.mjs`, supporting `auto`, `collab`, and `personal` modes) so AI coding agents interact through validated plugin services with explicit field allowlists and permission enforcement instead of hand-editing internal store files:

- **Identity, members, and permissions**: `identity.get`, `member.list` / `member.setAlias` / `member.folders`, `team.get` / `team.set`, `access.get` / `access.check` / `access.set` / `access.remove`.
- **Documents, properties, and reviews**: `document.create` / `document.update`, `document.author` / `document.authors` / `document.owner` / `document.reviewers`, `document.normalize` / `document.normalizeAll`, `review.list` / `review.timeline` / `review.request` / `review.revised`.
- **Tasks, workspace, and history**: `workspace.query` / `workspace.scan` / `workspace.canvas`, `task.create` / `task.update` / `task.toggle` / `task.accept` / `task.link` / `task.unlink`, `board.layout.get` / `board.layout.set`, `history.query` / `history.compact`.
- **Margin comments and structure selection**: `comment.query` / `comment.threads` / `comment.thread` / `comment.capture` / `comment.select` / `comment.add` / `comment.post` / `comment.reply` / `comment.edit` / `comment.resolve` / `comment.state` / `comment.reattach` / `comment.open` / `comment.react` / `comment.reactions` (15 operations).
- **Decisions**: Full 12-operation `decision.*` API covering creation, listing, detail lookup, voting, option revision, closing/archiving, and tie-breaking.
- **Document lifecycle and archiving**: `lifecycle.impact` / `lifecycle.scan` / `lifecycle.collect` / `lifecycle.retry` / `lifecycle.settle` / `lifecycle.health` / `lifecycle.log`, `document.archive` / `document.delete` / `document.restore`.
- **Reminders, store maintenance, and diagnostics**: `reminders.list` / `reminders.ack` / `reminders.open`, `journal.receipts` / `journal.restore` / `journal.capacity` / `journal.held` / `journal.cold` / `journal.thaw` / `journal.compact`, `store.status` / `store.catalog` / `store.migrate`, `maintenance.status` / `maintenance.clean`, `diagnostics.recent` / `diagnostics.stats` / `diagnostics.flush`.
- **Personal Edition bridge**: `orbit-personal` provides 22+ solo bridge operations spanning personal tasks, comments, Choice Log entries, single-user lifecycle, and local queries.

### Shared Core Runtime & Architectural Guarantees

- **Shared runtime registry and event bus (`0.1.0-dev.20 Upgrade`)**: `app.orbit` capability registration, `change-bus`, and the `Orbit Identity`-hosted shared runtime registry `app.orbit.shared` (`Symbol.for("orbit.shared.v1")`) let dependent Team plugins share the document AST, Git batch pipeline, change-history view, and core UI primitives—dramatically cutting total bundle size and startup memory while keeping standalone and Personal plugins fully self-contained.
- **Single-pass Markdown AST and hardened rendering**: `orbit-core/markdown/doc-ast.js` parses frontmatter (prototype-pollution safe, handling BOM, CRLF, and `...` closers), code/math fences, wikilinks and standard links, and tab-indented task lists in one OID-cached pass, while `safe-markdown.js` blocks tracking pixels, entity-encoded protocol bypasses, unsafe inline CSS, and SVG animation injection uniformly.
- **Persistent Git batch pipeline and task DAG engine**: `orbit-core/node/` resolves trusted Git binaries with isolated environments, replacing repeated subprocess spawns and polling with persistent `cat-file --batch` streams and `fs.watch` across standard repos, Git worktrees, and `reftable` storage; `orbit-core/tasks/task-graph.js` provides Tarjan cycle detection and layered topological layout for tasks and whiteboards.
- **Dual-edition lockstep and build-time gates**: `scripts/sync-orbit-core.mjs` keeps `Obsidian/orbit-core/` byte-identical across Team and Personal branches while build gates enforce zero code comments, pure-ASCII plugin bundles, core boundary isolation, Personal wording guards, and startup budgets.
