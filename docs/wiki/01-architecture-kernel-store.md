# Chapter 1: How Orbit is built

English | [简体中文](01-architecture-kernel-store.zh-CN.md)

Orbit in Obsidian is one Obsidian plugin in which every feature is a module on a small kernel. This chapter shows what a module is, what the kernel does for every module, where Orbit keeps its records on disk, and how the modules that carry these rules work together. After it, a developer knows where to look in the source, and a person knows what Orbit writes into the vault and what stays on this device.

## What a module is

Every feature belongs to a module, and a module is a part of Orbit that can be switched on and off, with a page of its own in the settings. A module declares its records, operations, settings, events and contributions in `src/contracts/`; its code lives under `Obsidian/orbit/src/modules/`, and the kernel layers live in `Obsidian/orbit/src/kernel/`. Modules never import each other's code. Boundary checks refuse an import from one module folder into another, and allowed imports follow one direction: entry, registry, modules, interface, platform, contracts, kernel, shared.

The kernel is the small part every module stands on. It owns the life of modules, the registry and checks of operations, the single store and event stream, and the scheduler. A module reaches another only through a declared operation, an event, a setting, a contribution point or a service. That is why one interface, the command line, an agent and a note button all call the same operation, and why a change is recorded and announced the same way whoever made it. Direct reads of vault files are allowed only inside the readers named in the boundary script; the [architecture page](../architecture.md) lists the import rules for each layer.

<!-- markdownlint-disable MD033 -->
<!-- picture: architecture-overview -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/architecture-overview-en-dark.svg">
    <img src="../assets/readme/architecture-overview-en-light.svg" alt="Four callers ask for the same change: you on the board, AlphainO, a script, and programs connected through MCP. Their requests join one road with four gates: find the operation, check permission, ask you if it matters, and write it. Each gate can stop the change and say why. Afterwards board, note, inbox and other devices are updated." width="100%">
  </picture><br>
  <em>Whoever asks for a change, it passes the same four gates, and the gate that stops it says why.</em>
</p>
<!-- markdownlint-enable MD033 -->

## Where Orbit keeps its files

Notes and attachments stay ordinary Markdown and asset files in the vault. What Orbit adds lives in one top-level folder, `Orbit-Ob/`, and a few places belong to the device rather than the vault. On this device the file list hides `Orbit-Ob/` until you turn on **Show Orbit's folder of records**.

| What | Where |
| --- | --- |
| Shared records: tasks, comments, decisions, settings and the rest | `Orbit-Ob/log/` |
| Private records | `Orbit-Ob/private/log/` |
| Private attachments | `Orbit-Ob/private/files/<sha256>.bin` |
| Generated readable task copy | `Orbit-Ob/Tasks.md` |
| Generated folder guide | `Orbit-Ob/README.md` |
| Plugin program files | `.obsidian/plugins/orbit/` |
| Device-local state and keys | Obsidian's local storage for the vault, and the system keychain |

Records under `Orbit-Ob/` travel with the vault when Obsidian Sync or Git carries it. Which carrier may carry `Orbit-Ob/private/` is the subject of [Chapter 2](02-sync-history-security.md). Separate folders are not encryption.

The legacy `Orbit/` folder is read once to copy recognized records into `Orbit-Ob/`; the originals stay as backups. Before sharing a vault, exclude the private folders from the copy and from its history. Device-local state includes the device identifier, unsent drafts, local caches, the local record image, the author identifier, the device key and local recovery copies. The local image, drafts and keys stay outside the vault and are not synced. Model keys live in the system keychain.

## The modules of this chapter

| Module | What it does | Can it be switched off | Read more |
| --- | --- | --- | --- |
| [Runtime (`runtime`)](#runtime-runtime) | Starts and stops modules in the order of their needs and keeps their readiness and services in view. | No; part of the kernel | [Make Orbit fit you](../guide/settings.md) |
| [Operations (`ops`)](#operations-ops) | Declares every operation once and checks, runs and audits each call, whoever makes it. | No; part of the kernel | [When something is wrong](../guide/trouble.md) |
| [Event stream (`events`)](#event-stream-events) | Tells every reader what has been committed, in the order of each device, and lets it go on from where it stopped. | No; part of the kernel | [See what was done](../guide/done.md) |
| [Scheduler (`jobs`)](#scheduler-jobs) | Runs background work on an event, a deadline or a request, within shared limits. | No; part of the kernel | [Let something happen by itself](../guide/automate.md) |
| [Host adapter (`host`)](#host-adapter-host) | Is the only door to Obsidian, files, processes, the network, keys and the platform. | No; part of the kernel | [Keep your computers in step](../guide/devices.md) |
| [Store and records (`store`)](#store-and-records-store) | Keeps every collection of records with one owner, place, merge rule and lifetime, and handles health and permanent erasure. | Yes | [When something is wrong](../guide/trouble.md) |
| [Archive and delete (`lifecycle`)](#archive-and-delete-lifecycle) | Archives, deletes and restores notes together with the tasks, decisions and attachments that belong to them. | Yes | [Keep files in order](../guide/files.md) |
| [Migration (`transfer`)](#migration-transfer) | Switches from earlier Orbit plugins and carries their records over once, with checks on device versions. | No; always on | [Come from an earlier Orbit](../guide/earlier.md) |
| [Usage data (`telemetry`)](#usage-data-telemetry) | Counts use and errors on this device and sends daily sums, never content. | Yes | [Privacy and data in Orbit in Obsidian](../privacy.md) |

## How they work together

You press **Done** on a task in the board. The task is open, its description is not empty, and its subtasks are all finished.

```mermaid
sequenceDiagram
    participant P as You
    participant Ops as Operations
    participant Store as Store
    participant Events as Event stream
    participant View as Board and note
    participant B as Second device

    P->>Ops: Press Done on a task
    Ops->>Ops: Find task.finish, check right and version
    Ops->>Store: Commit one act
    Store-->>Events: task.finished
    Events-->>View: Apply the change
    View-->>P: Task shows Done
    P->>Ops: Press Undo
    Ops->>Store: Append reverse act
    Store-->>Events: task.updated
    Events-->>View: Task is open again
    B->>B: Press Done while offline
    B-->>Store: Sync brings its own log file
    Store->>Store: Merge field by field
```

The press calls the declared operation `task.finish`. `ops` finds the declaration, validates the input and asks the gate whether you may finish this task; only a person can, while an agent may submit it for acceptance and stop there. The task's revision that you saw travels with the call, so a task changed since the board drew it is refused rather than overwritten. The change then goes into one act. The store stages it, checks that no newer value covers the same fields, writes it into the log file of this device and closes the act with its count and checksum. If Obsidian dies before that commit, the act is either wholly there or not there at all.

A committed act announces `task.finished` on the event stream. The board and the task block shown in a note hold live queries, so both redraw; Activity, the inbox and statistics hear the same event. Pressing **Undo** in the message calls `ops.undo` with the act's identifier. Orbit checks the head of every touched field again and appends a reverse act that restores the earlier state. A field changed by someone since is left alone and reported as kept. Erased records refuse undo.

Now suppose the same press happens on a second device that has been offline. That device writes its own act into its own folder under `Orbit-Ob/log/`, so the two devices never write the same file. When the second device syncs, the records are read from both logs and merged field by field. Both acts set the status to done, so they agree and nothing needs a choice; had one device reopened the task instead, both values would stay until a person chose. An undo of the first press also leaves the newer value in place, because the head of the field no longer names its act.

## Runtime (`runtime`)

Nobody opens a page for the runtime. It belongs to the kernel and reads what every module declares, then keeps the needed modules running. A person meets it in **Features** in Orbit settings, where each module has a switch, and in the waiting state shown while storage or a needed module is still starting.

### Starting and waiting

At load the runtime registers commands and views at once, then queues heavier setup until the window layout is ready. An embedded worker is unpacked on its first request, including on phones without native gzip streams. A module starts only after the modules it needs. When one of those is missing or has not started, other tabs stay usable while writes wait. Services and contributions are published as soon as they are declared, and later changes reach readers on the next frame. When Obsidian closes, registered save hooks run and queued store writes flush within a bounded wait of up to three seconds.

A window that opens during startup waits for storage instead of writing into a store that is not open. If a module that a view needs has not started, the view shows a waiting state and writes wait while other tabs keep working. The shared engines serve the file list, comments, text width and projects in a personal and in a team workspace, so there are no separate builds for the two.

Readiness is tracked for local storage and every module as starting, ready, failed or stopped, and each use checks it first. A service claim belongs to one provider, so a duplicate claim is refused. An older instance can be disposed without removing its replacement, and a contribution that arrives after its provider was replaced or its subscriber stopped is ignored.

### Switching a module off

Under **Features** a switch turns a regular module off for this device, for this person or for the team, and the message names the modules that stopped with it. **Undo** in that message turns them back on. What is off leaves nothing running, and its records stay readable. Agents may switch ordinary modules with Undo; protection and agent modules need a person's press. A module that failed to start shows why on its own row, and a module that needs another says which one is off.

In a personal workspace the runtime hides other members, the roster, sign-in and team governance, and runs the same modules as in a team. Team evidence or an unreadable store selects Team mode; if team files arrive while a personal session runs, vault writes pause and Orbit restarts in Team mode with local drafts intact.

### What an agent can do

An agent uses the same switch operation as a person. Its fields and refusals are in the [runtime reference](../reference/runtime.md).

| Purpose | Operations |
| --- | --- |
| Switch a module on or off | `runtime.switch-module` |

## Operations (`ops`)

Every button in the window, command in the palette, request from the command line and call from an agent passes through one registry in `ops`. Nobody opens a page for it. A person meets it in the **Undo** message after an action and in every refusal that says why an action did not run.

### How a call is checked

An operation is declared once with its input fields, the rights it needs and the records it writes. A call is checked against the declared fields and unknown fields are refused. A refusal carries a stable code, a message in both languages and structured detail. The window, the command line, a tool and a button in a note take the same checks, and each caller's reads stay separate. Before a button is drawn and again when it is pressed, the same verdict says whether an action is ready, refused or allowed with a message.

A write that needs a preview first gets a sealed plan. The plan belongs to the device, the Obsidian session and the run that showed it, and lasts at most one hour; a plan that is missing, expired or changed is refused as `plan-changed`. An agent's plan waits in the question list. One press in the window approves up to 50 questions, checks each plan separately and records each approval in the right log. A creation plan is used once, even if its record is later deleted.

Audited writes record who began and who finished them, and an agent's runs keep the agent's name on every act, record and event. A repeated request with the same key counts once, and a call interrupted halfway is checked in the log before Orbit reports it as missing or uncertain.

For a shared answer, private records, counts, approvals and receipts stay out, and omitted items are explained on this device. Once a run has read a private record, its later external calls stop and its writes stay in private records and in notes that only the same person reads.

### What Undo keeps

**Undo** takes back one change. Before reversing it, Orbit checks the target again. Any field that somebody changed since stays as it is and is reported as kept; if the record is gone or a new reply or thread exists, that part also stays. A person may undo their agent's work, and an agent may undo only its own. An undo chooses an operation available in this workspace and still passes the same access checks.

In a personal workspace there are no team roles. The same checks enforce the local protection rules and the explicit delegation a person gave an agent, and imported maintainer receipts stay readable without showing maintainer controls.

### What an agent can do

Parameters, refusal codes and the exact rules of each call are in the [operations reference](../reference/ops.md).

| Purpose | Operations |
| --- | --- |
| Approve waiting plans (person only) | `ops.agree` |
| Choose between competing values | `ops.resolve-conflict` |
| Take back a change | `ops.undo` |

## Event stream (`events`)

The event stream has no page either. It is how one committed change reaches everything that should react to it: the board redraws, a task shown in a note updates, and Activity, the inbox and statistics learn that something happened. The stream follows the committed order of each device's log; nothing polls for changes.

### What an event names

Events are declared on the collection they come from: a creation, a change to named fields, a move to a given state, a deletion or a restoration. A delivered event names its source collection, the kind of change and the fields it touched. An event is announced only after its act is committed, so a listener never hears about a change that could still be rolled back.

A reader keeps its last position and continues from it after a restart or a module reload, so no committed event is lost because a view was closed. A record that arrives before the acts it refers to keeps its last coherent state and is marked incomplete until the missing acts arrive.

Changes to files, records, Git and settings are batched, and a subscriber hears only about the path prefixes it asked for.

### Followers and live views

A follower is work that must survive a restart. It keeps its place in the stream and runs once the event it waits for has arrived, so a retry or a cleanup that began before a reload is not lost.

Live views use the same stream: a board or a task block in a note redraws when a record it shows changes, without asking again. A view subscribes while it is open and stops when it closes; a view that opens later starts from the records as they stand.

### Alone and in a team

In a personal workspace, change events come only from enabled transports and local services, and the stream carries local record and readiness events without team status. A team space adds team status and sync state on the same stream. A change that arrives from another device behaves like a local one: the board redraws and counters update when the act is applied.

### Signals on this device

Around records, the kernel also announces host signals: a file in the vault changed, the form of the window or the online state changed, a page or theme changed, a view is leaving, or an operation ended. These signals stay on this device, and a listener is told that an operation ended after the operation has answered, without its calls flowing back to it.

### What an agent can do

The module declares no operations. Modules subscribe in their own code, and the delivery rules are listed in the [reference index](../reference/README.md).

## Scheduler (`jobs`)

The scheduler runs background work on an event, a deadline or a request, within limits for Git, network, disk and models. It is one scheduler for all modules and has no page. People see it at work in sync, backups, reminders, indexing and agent work that continues after a restart.

### Lanes and keys

Work is queued into lanes with different limits: urgent work runs at once, later lanes run a small number of jobs at a time, and long work yields in slices so typing and scrolling stay responsive. Redraws with the same key are merged into one frame, reads and writes are kept apart, and a hidden tab defers its rendering until it becomes visible.

A key names shared state: two jobs with the same key wait for each other and never run at once. A job that would wait on itself is refused as a loop. A job that shows no sign of life for a minute ends with its time limit expired, while work that keeps reporting activity may go on longer.

The lanes exist so that a slow export or an indexing pass does not hold up a reminder or a redraw that a person is waiting for. A failed background or frame callback is reported without stopping unrelated work, and an alarm cancelled because its module was switched off is ignored.

### Alarms and Git

Git child processes share a queue whose slots callers can release or cancel, and that budget applies only when Git sync, backup or history is enabled. A phone or tablet runs no Git child processes at all, and a mobile vault is synced by Obsidian Sync or shared folders.

An alarm scheduled by an agent rings under that agent's name. An alarm meant for one of the person's devices is taken by another of them only after ten minutes, so the device the person is using rings first. Modules that declare alarms schedule them at startup and after the computer wakes, and an alarm that already rang is remembered so the same device never rings it twice.

### How a module asks for work

A module asks for work through its own context: a job runs at once or in a lane, once under a key, after a delay, at a time, or on a minute tick. Stopping a module cancels the jobs and alarms it owns.

### When Obsidian quits

When Obsidian quits, Orbit drains pending work with a bounded wait and cuts off a stuck start or close after five seconds.

### What an agent can do

The scheduler declares no operations. Modules ask it for work in their own code; the [reference index](../reference/README.md) lists the modules and the [architecture page](../architecture.md) shows where the scheduler sits.

## Host adapter (`host`)

The host adapter is the only door from Orbit to Obsidian, the files of the vault, the network, processes, keys and the platform. Nobody opens a page for it. A module that reads or writes a file, opens a window or asks for a key declares a host service and goes through it. A host service must be declared by the module that asks for it.

### The device and its limits

Startup checks that the web view has the features the kernel needs before loading any module, so an old phone WebView fails with a clear message instead of a half-loaded plugin. Windows of one app share one kernel, and a second window that wants the same local store waits for a browser lock.

### What survives a crash

Every vault path and physical path is checked before a read or write, against traversal, symbolic links that lead outside the vault and protected folders. Writes to one path are queued and staged under a hidden name beside their destination, then put in place in one step, so a reader never sees half a file. Where flushing a folder is not supported, Orbit keeps a local recovery copy until the next start and checks it; another folder-flush error is retried once before a save is reported as failed.

A local copy of every new log file is checked on the next start. A missing file is restored; a damaged file is replaced only when the copy matches the digest in its name, and otherwise both are kept and reported. A reply from the command line is published by rename outside the vault; if none comes within the wait, Orbit looks for the original operation for a minute more before treating the result as unknown.

### Network and requests

Network requests and child processes stay disabled by default until a person enables a feature that needs them. A public HTTPS page or picture is fetched without credentials. On a computer every address and redirect is checked. On a phone each address needs a fresh press, and the page says which checks this device cannot make.

When a write times out, the caller is warned not to repeat it blindly because its outcome is unknown, and cleanup waits so a late reply can still be collected. The command line accepts a local JSON request of up to 1 MiB after the vault path and the staged request copy are verified, and writes the reply in one step; it exists only on a computer. Links with `obsidian://orbit` open only declared read-only views and items in the named vault, and `obsidian://orbit-board` addresses for tasks, decisions, choices, review notes and panels keep working.

### What stays on this device

What belongs to the device stays outside the vault: the local record image, drafts, author identifier and device key are kept in Obsidian's storage for the vault, and model keys in the system keychain. The host also gives private files their checks: a private write in a team Git vault waits until Git can prove the private folder is ignored, untracked and absent from history.

### What an agent can do

The host declares no operations of its own. Operations request its services through their declarations; no generated reference page exists for it, see the [reference index](../reference/README.md).

## Store and records (`store`)

Every record of Orbit lives in the store: tasks, comments, decisions, reviews, settings, anchors and the rest. A person meets it under **Maintenance** in **Store items needing attention**, and in the **Erase for good** dialog. Its generated page is the [store reference](../reference/store.md).

A record belongs to a collection with an owner, a place, a merge rule and a lifetime. Shared records are kept in `Orbit-Ob/log/` as an append-only event log written one file per device. Each change is an act that names its author, operation, time and request digest, and it is written into a file named for the device and a writer run. A closing line holds the count and checksum of the acts in that file; it may also carry the device's key and signature, which decide in a team whether a record counts as its author's ([Identity](02-sync-history-security.md#identity-identity)). Private records use the same format in `Orbit-Ob/private/log/`, and a private attachment lives in `Orbit-Ob/private/files/<sha256>.bin`.

A write goes through a transaction: Orbit checks the changes together, stages them and commits or rolls back the whole set, refusing a stale revision. A published act stays valid as long as its complete bytes can be read; if verification fails, the result is reported as uncertain rather than as success. Two devices never write the same file, because each device has its own folder and each run its own writer name.

Merge works field by field. Two edits to different fields both stand; two different values for one field stay side by side until a person chooses. Competing creations under one request key stay together as one record, with the other values offered for a choice. A locked file is never read as empty: loading retries after one second, then backs off up to five minutes, and tries again on the next file event. A damaged or newer-format record is held aside with its reason and author instead of blocking the store, and loads by itself once it can be read.

<!-- markdownlint-disable MD033 -->
<!-- picture: store-merge -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/store-merge-en-dark.svg">
    <img src="../assets/readme/store-merge-en-light.svg" alt="One task is changed on two devices apart. The laptop, offline, changes the status and the due date; the phone adds a tag and changes the due date too. After they meet both hold the same: status and tag are joined, and the two due dates are shown for a person to choose." width="100%">
  </picture><br>
  <em>Changes to different fields are joined by themselves; where both devices changed the same field, both values are kept until somebody chooses.</em>
</p>
<!-- markdownlint-enable MD033 -->

**Maintenance** shows whether records are ready, what waits for acts that have not arrived, what was held aside and how close an active log is to its limit. Closing decisions and resolving comments stay possible when a log reaches its warning. If the device will never sync again, open the affected item, choose **Stop waiting** and confirm. Every device then shows later changes without the missing ones, and the item stays marked incomplete. An agent needs approval.

Every record that you may erase has **Erase for good…** at the end of its **More** menu, apart from Delete, which only moves things to the trash.

Permanent erasure starts with a preview and a person's press. **Preview erasing for good** lists the records, their exact revision, dependents, attachments, local copies and the external places Orbit cannot reach. **Erase for good** writes an erase act, rewrites this device's own log files while keeping untouched signatures, removes unreferenced private attachments and scrubs copies from local images, drafts, cached inbox views, completion reports, indexes, request receipts, kept versions and the places this device remembered in passages. A scheduled erasure waits under **Scheduled erasures** and runs after the undo window, which is at most 30 days; undoing the change, editing a target or adding a dependent cancels it. Only the author or a verified maintainer may erase a shared record, including a shared passage; alone, the person on this device may erase any record. Erasing a comment for good also erases the passage of the note that it quoted once nothing else points at it; a passage another item still points at, or a shared one you may not erase, stays and the preview lists it.

Deleting a comment or decision writes a receipt that hides its records, so removing the receipt restores everything. Unsent drafts are saved on input by account and target, and the device identifier names files while keeping earlier per-plugin identifiers as aliases. A local record image lets a tab show its saved view at once, before newly arrived log files are scanned.

### What an agent can do

Parameters and refusal codes are in the [store reference](../reference/store.md).

| Purpose | Operations |
| --- | --- |
| Check the store and its layout | `store.status`, `store.catalog`, `store.layout` |
| Write the folder guide note | `store.ensure-readme` |
| Preview an erasure, read its status, cancel a scheduled one | `store.erase-preview`, `store.erase-status`, `store.cancel-erase` |
| Erase for good, now or on a schedule (person only) | `store.erase`, `store.schedule-erase` |
| Go on without a lost change | `store.stop-waiting` |

## Archive and delete (`lifecycle`)

Archive and delete is the module of the file menu. **Archive** takes a finished note out of the way while keeping it readable, and **Delete with its tasks…** removes it; **Restore** brings either one back. Every one of them begins with a preview of what goes with the file and where it will go.

<!-- markdownlint-disable MD033 -->
<!-- picture: vault-care -->
<p align="center">
  <img src="../assets/readme/plate-vault-care-en.png" alt="Four windows. Top left: the trash with six deleted tasks, their state and a date. Top right: the dialog “Switch Orbit plugins”, which says that Orbit is running and the old plugins are off but kept, with the details of four legacy plugins unfolded. Bottom left: the maintenance page; version and store are fine, and below them stand Tidy for the properties of notes and Clear for the GitHub copies on this device. Bottom right: the log of today; each line says what was done, by AlphainO or by the person, and when." width="100%"><br>
  <em>What you delete waits in the trash and can be restored, old plugins stay as they are, and maintenance and the log say how Orbit is doing.</em>
</p>
<!-- markdownlint-enable MD033 -->

The preview shows the **Selection**, the destination under **Move to** or the **Deletion method**, and the tasks and attachments that travel in **What goes with it**. Clearing a box keeps that item where it is, and links from other notes stay as written. If the file, its records, the available copies or Obsidian's trash setting change after the preview, the action stops and the preview is marked outdated. A file changed after confirmation is not moved.

Archiving a folder or several files is one act, and one undo takes it back. An archive folder of the same name is joined, and a name taken in the destination gets the date. Exclusive attachments move with their notes; attachments that no note uses can be listed and then archived or deleted. Deleting keeps one verified copy on this device for 30 days when a copy can be made, and restore uses that copy or the archive record. Each move checks the current content first; a refused file stays pending without holding back its siblings.

The approved selection and its edits are saved as one act before the first file moves. If Obsidian is interrupted in the middle, only the device that began continues and it never applies a move twice. The destination of each renamed member and its deletion copy are written down before the file is touched. When a file moves, disappears or returns outside Orbit, a check notices it and runs once at each start. **Items and files to decide about** lists items without their note, stopped moves, duplicate notes, unused attachments and expired archived files; each one waits for whoever may decide about it.

The settings under **Archive, trash and attachments** hold **Archive folder**, **Archive retention period** and **Attachment manifests**. A value of 0 for the retention period keeps archived files without a reminder. In a personal workspace the preview omits other members and team references, and findings are reported to the person. On a phone or tablet, restoring a file over 20 MB depends on the selected Obsidian trash setting.

### What an agent can do

Archive, delete and restore need a person's confirmation; an agent may prepare the preview and read what became of a move. Parameters and refusals are in the [archive and delete reference](../reference/lifecycle.md).

| Purpose | Operations |
| --- | --- |
| Preview what follows a file | `lifecycle.impact`, `lifecycle.open` |
| Archive, delete or restore | `lifecycle.archive`, `lifecycle.delete`, `lifecycle.restore` |
| See a result or try again | `lifecycle.result`, `lifecycle.retry`, `lifecycle.list-moves` |
| Decide about items without their note | `lifecycle.list-finds`, `lifecycle.settle` |

## Migration (`transfer`)

Migration takes over from the Orbit plugins of earlier versions. It is always on. A person meets it while an earlier Orbit plugin is still enabled: the status bar shows **Orbit is asleep. Check the switch**, and **Review legacy plugins** opens the **Switch Orbit plugins** dialog.

### Before the switch

At startup Orbit checks the active plugin list before it starts its kernel, views or writers. While an earlier Orbit plugin is enabled or live, Orbit stays asleep; Obsidian Git alone does not put it to sleep. The dialog shows the active earlier plugins, which settings and drafts exist on disk and which reader or sync requirement is missing. **Switch and reload** is offered only after every reader is registered, sync is ready, nothing is waiting to be sent and the plugin list stays local. The press keeps a safety copy of the plugin list on this device, replaces the list in one step and reloads Obsidian. Earlier plugin folders, settings and shortcuts stay in place.

If an earlier plugin list arrives while Orbit is awake, Orbit stops at once; because the old plugins are not loaded yet, neither version runs until Obsidian reloads, and a lasting message offers to reload it.

**Details** inside the dialog lists shortcut entries that cannot move by themselves, naming the earlier command and where its action lives now, or warning when two commands share one shortcut. Earlier settings, layouts, tabs and outgoing queues that stay in place are named without quoting their contents.

### What comes over

With Orbit awake, **Check only** counts the earlier records and **Import records** writes them once with their original author and date; **Stop import** pauses, and a new check continues without duplicating records. Source files are never changed. The import runs only on request; it does not follow later edits made by an old plugin.

When team members import the same shared note before syncing, Orbit uses the same key on each device if the path matches and neither copy has a key yet. Existing keys stay in use. Private notes keep separate keys that cannot be inferred from the path.

Old Markdown task lists, quarterly archived task notes, legacy task fields and damaged thread histories are read one by one; an unreadable note is set aside with its path, line and reason while its last known tasks stay usable. **Needs review** lists what needs a look, and **Reviewed, leave unchanged** dismisses one remark without editing the old file. Recognized records in `Orbit/` are copied once into `Orbit-Ob/` while the originals stay as backups; a collision keeps both versions and says where to look.

**Import old drafts on this device** recovers unsent comments, replies and drafts for the current account after a person's press, leaves newer text in place and never sends the queue. Migration also records each device's Orbit build and the format it can read, and checks for a compatible device of every member before a team format upgrade; a store upgrade also waits for recently active devices. On a phone or tablet the plugin switch uses Obsidian's own plugin list, and records arrive by sync from a computer. In a personal workspace device identifiers stay local and the team format check is hidden. A device report counts only after the device is confirmed as one member's, and devices silent for more than 180 days are listed separately.

### What an agent can do

Starting an import or recovering drafts is person-only; an agent may read progress, stop a run and dismiss nonprivate remarks. Parameters and refusals are in the [migration reference](../reference/transfer.md).

| Purpose | Operations |
| --- | --- |
| Inspect earlier plugins and progress | `transfer.inspect`, `transfer.open`, `transfer.status`, `transfer.list-remarks` |
| Check device builds and format readiness | `transfer.list-devices`, `transfer.check-format` |
| Stop an import or dismiss a remark | `transfer.stop`, `transfer.update-remark` |
| Bring old records or drafts over (person only) | `transfer.start`, `transfer.retry` |

## Usage data (`telemetry`)

Usage data counts on this device how often each operation runs, how long it takes and which errors occur, then sends a summary of each finished day. It never sends note text, titles, file paths, names, prompts or comments. The community build contains no sender, no setting and no address for usage data. A build check refuses a community package that carries the sender. The sender reads the vault size class from the index the host already keeps, so it never walks the files to count notes.

In a build that includes the sender, the switch is **Send usage data** under Maintenance. It is off by default, and Orbit counts and sends nothing until the first page has shown the switch and a person turns it on. In the current source, the receiver address is loopback (`http://127.0.0.1:8411`), so it can only reach a listener on this same computer and sends nothing to a remote server.

### What is counted

Switching **Send usage data** off stops a current request at once and clears what was not sent. Counts live in a device-only record as one row per UTC day and version. A day is closed once, its flags are recalculated after a definite rejection and it is retried within a day. A delivery never follows a redirect, and the cleared record is saved before another delivery starts. A receipt records the counts that a reply acknowledges.

A request cut off before a reply leaves its day marked **May have arrived**, because Orbit cannot know whether the server received it.

### What was sent

**See what was sent** lists each message of the last 30 days with its state: **Still counting**, **Waiting to be sent**, **Sent**, **May have arrived** or **Not taken by the server**. Opening a day shows the registered operation and module names with counts and duration buckets. **Message body** expands the exact message, read-only and ready to copy. An agent that changes the switch must ask the person first.

### Alone and in a team

The module behaves the same in a personal and in a team workspace, and its setting follows the person across devices. The receiver's build description and source map are shipped separately and only when requested. The exact fields of a message, its retry limit and the list of provider hosts are in [Privacy and data in Orbit in Obsidian](../privacy.md).

### What an agent can do

Parameters and refusals are in the [usage data reference](../reference/telemetry.md).

| Purpose | Operations |
| --- | --- |
| Read what was sent and what waits | `telemetry.list-messages` |
| Keep the counts on this device | `telemetry.save` |

## Related pages

- [Architecture of Orbit in Obsidian](../architecture.md): source layers, import rules and boundary checks for developers.
- [Chapter 2: Devices, history and access](02-sync-history-security.md): how records reach other devices, how conflicts are settled and who may change what.
- [Chapter 7: Interface, settings and first steps](07-ui-design-layout-onboarding.md): settings pages, module switches, diagnostics and the guide reader.
- [Reference index](../reference/README.md): every declared operation, field, setting and refusal code, generated from the code.
- [Privacy and data in Orbit in Obsidian](../privacy.md): what is stored where and what may leave this device.
