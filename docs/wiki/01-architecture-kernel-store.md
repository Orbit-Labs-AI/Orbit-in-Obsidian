# Chapter 1: How Orbit is built

English | [简体中文](01-architecture-kernel-store.zh-CN.md)

Orbit in Obsidian is one plugin for personal and team workspaces. When you finish a task on the board, the same task in a note updates too. Both views use one record. The kernel checks who can change it, saves it and tells the views when to update.

## What a module is

A module provides a set of related features, such as edit history or sync. In Orbit settings, open **Features** to switch most modules on or off. A locked switch marks a built-in feature that must stay on. Kernel services have no switches or settings pages of their own.

Modules share the kernel's operation registry, store, event stream and scheduler. A button in a note, the command line and an agent can request the same operation. Modules communicate through declared operations, events, settings, services and contribution points, without importing each other's code.

<!-- markdownlint-disable MD033 -->
<!-- picture: architecture-overview -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/architecture-overview-en-dark.svg">
    <img src="../assets/readme/architecture-overview-en-light.svg" alt="A due date change from the board, AlphainO, a script or an MCP client goes through the same checks. Orbit stops if the module is off, permission or confirmation is missing, or the task has changed." width="100%">
  </picture><br>
  <em>Changing a due date from the board or through an agent runs the same checks. If a check fails, Orbit explains why.</em>
</p>
<!-- markdownlint-enable MD033 -->

Under `Obsidian/orbit/`, modules declare records, operations, settings, events and contributions in `src/contracts/`. Implementations live in `src/modules/` and the kernel in `src/kernel/`. Register a module in `src/modules/index.ts` to run it. A contract or a `features.ts` entry alone does not start it.

[Architecture](../architecture.md) lists the imports each layer allows. Boundary checks also restrict direct vault reads to designated readers.

## Where Orbit keeps its files

Notes and attachments remain ordinary files. Orbit keeps its records in `Orbit-Ob/` at the vault root. To see the folder in this device's file list, turn on **Show Orbit's folder of records**.

| What | Where |
| --- | --- |
| Shared records: tasks, comments, decisions, settings and the rest | `Orbit-Ob/log/` |
| Private records | `Orbit-Ob/private/log/` |
| Private attachments | `Orbit-Ob/private/files/<sha256>.bin` |
| Generated readable task copy | `Orbit-Ob/Tasks.md` |
| Generated folder guide | `Orbit-Ob/README.md` |
| Plugin program files | `.obsidian/plugins/orbit/` |
| [Device data and keys](#what-stays-on-this-device) | Outside the vault, in local storage and Obsidian's secret storage |

Before sharing a vault, check the [private folders and history](02-sync-history-security.md#protection-guard) in the copy you plan to share. For records in the old `Orbit/` folder, see [Migration](#migration-transfer).

## The modules of this chapter

| Service or module | What it does | Can you turn it off? | Guide |
| --- | --- | --- | --- |
| [Runtime (`runtime`)](#runtime-runtime) | Starts and stops modules in dependency order and tracks their status. | No; part of the kernel | [Make Orbit fit you](../guide/settings.md) |
| [Operations (`ops`)](#operations-ops) | Checks, runs and audits calls from people, agents and tools. | No; part of the kernel | [When something is wrong](../guide/trouble.md) |
| [Event stream (`events`)](#event-stream-events) | Reports committed changes in device order and lets subscribers resume. | No; part of the kernel | [See what was done](../guide/done.md) |
| [Scheduler (`jobs`)](#scheduler-jobs) | Runs background work on an event, a deadline or a request, within shared limits. | No; part of the kernel | [Let something happen by itself](../guide/automate.md) |
| [Host adapter (`host`)](#host-adapter-host) | Controls access to Obsidian, files, processes, the network and keys. | No; part of the kernel | [Keep your computers in step](../guide/devices.md) |
| [Store and records (`store`)](#store-and-records-store) | Saves, merges and checks records and handles permanent erasure. | Yes | [When something is wrong](../guide/trouble.md) |
| [Archive and delete (`lifecycle`)](#archive-and-delete-lifecycle) | Archives, deletes and restores notes together with the tasks, decisions and attachments that belong to them. | Yes | [Keep files in order](../guide/files.md) |
| [Migration (`transfer`)](#migration-transfer) | Switches from earlier Orbit plugins and carries their records over once, with checks on device versions. | No; always on | [Come from an earlier Orbit](../guide/earlier.md) |
| [Usage data (`telemetry`)](#usage-data-telemetry) | In builds with this option, sends daily counts of usage and errors if enabled. | Yes | [Privacy and data in Orbit in Obsidian](../privacy.md) |

## How they work together

On the board, you select **Done** for an open task with a description and no unfinished subtasks. You notice you picked the wrong task and select **Undo**.

```mermaid
sequenceDiagram
    participant P as You
    participant Ops as Operations
    participant Store as Store
    participant Events as Event stream
    participant View as Board and note

    P->>Ops: Mark task done
    Ops->>Ops: Check permission and task revision
    Ops->>Store: Save the new status
    Store-->>Events: Task finished
    Events-->>View: Refresh the task
    View-->>P: Show Done and offer Undo
    P->>Ops: Undo
    Ops->>Store: Reverse the change if still current
    Store-->>Events: Task updated
    Events-->>View: Show the open task
```

The board calls `task.finish` with the revision you saw. Orbit checks the input and your rights. Only a person can finish a task; an agent can submit it for acceptance. If the task has changed, Orbit refuses to overwrite it. Otherwise the store commits the change as a unit, so even a crash cannot leave a partly updated task.

After the commit, `task.finished` notifies the board, the task block in the note, Activity, the inbox and statistics. **Undo** calls `ops.undo` with the change ID. Orbit checks the affected fields and records a new change reversing the original one.

What if you also marked the task done on another device while offline? When the two completion records sync, their statuses agree. If the other device's change is now the latest for that field, undoing yours leaves the task done. [Store and records](#store-and-records-store) explains what happens when the values differ.

## Runtime (`runtime`)

The runtime starts modules in dependency order. In **Features**, a module that cannot start names the missing dependency or explains the failure. A view that opens too early waits for storage or a required module before allowing writes. Other tabs remain usable.

### Starting and waiting

Orbit registers commands and views immediately and defers heavier work until the window layout is ready. It unpacks an embedded worker on first use, even on phones without native gzip streams. On quit, save hooks run and Orbit waits up to 3 seconds for queued store writes.

Before use, Orbit checks whether local storage and each module are starting, ready, failed or stopped. Each service has one provider. Orbit rejects duplicate registrations, keeps a replacement when its predecessor closes and ignores late contributions from replaced providers or to closed subscribers. Declarations are available immediately; later updates arrive on the next frame.

### Switching a module off

A switch can apply to this device, your account or the team. Disabling a module stops its work but keeps its records readable. The message lists dependent modules that also stopped. **Undo** turns them back on.

Personal and team workspaces use the same file list, comments, text width controls and projects. Personal workspaces hide team members, sign-in and administration. If Orbit detects team records or cannot read the store, it treats the workspace as a team workspace. If team files arrive during personal use, Orbit pauses vault writes and restarts in that workspace, preserving local drafts.

### What an agent can do

Agents can switch ordinary modules with undo. Only a person can switch protection or agent modules. See the [runtime reference](../reference/runtime.md).

| Purpose | Operations |
| --- | --- |
| Switch a module on or off | `runtime.switch-module` |

## Operations (`ops`)

The operations registry applies the same checks to calls from the interface, commands, tools and agents. You see the result when an action offers **Undo** or Orbit explains why it could not proceed.

### How a call is checked

Each operation declares its inputs, required rights and affected records. Orbit keeps callers' reads separate and rejects unknown fields. It checks availability before displaying a button and again when you press it. An action may be ready, ready with a warning or unavailable. A refusal includes a stable code, bilingual message and structured details.

If a write needs confirmation, the preview fixes exactly what you can approve. It is valid only on this device, in this Obsidian session and for this run, for at most 1 hour. A missing, expired or altered plan returns `plan-changed`. A creation plan works once, even if the record is later deleted.

Agents' proposals wait in the question list. You can approve up to 50 at once. Orbit checks each plan separately and logs each approval.

For audited writes, Orbit records who started and finished each call. Every change, record and event from an agent identifies the agent. Reusing a request key does not repeat the change. After an interruption, Orbit checks the log before reporting a missing or uncertain result.

Answers intended for sharing omit private records and their counts, approvals and receipts. Orbit explains the omissions on this device. Once a run reads private data, it can no longer call external services or write outside private records and notes readable only by the same person.

### What Undo keeps

Orbit rechecks access and uses an operation available in this workspace. It preserves and reports fields changed since, skips missing records and protects new replies and threads. Permanent erasure cannot be undone. You can undo your agent's work; an agent can undo only its own.

In a personal workspace, Orbit checks local protection rules and the authority you explicitly gave the agent. Imported receipts for changes by maintainers stay readable without team controls.

### What an agent can do

Parameters, refusal codes and the exact rules of each call are in the [operations reference](../reference/ops.md).

| Purpose | Operations |
| --- | --- |
| Approve waiting plans (person only) | `ops.agree` |
| Choose between competing values | `ops.resolve-conflict` |
| Take back a change | `ops.undo` |

## Event stream (`events`)

The event stream reports committed changes in the order each device recorded them. A collection declares which events it produces: creation, field edits, state changes, deletion and restoration. Each event identifies the collection, the change and the fields affected.

If a record arrives before a change it depends on, Orbit shows its last consistent state and marks it incomplete until the missing change arrives.

Orbit batches file, record, Git and settings changes. Subscribers can limit notifications to paths with specific prefixes.

### What resumes after a restart

Work such as a cleanup or a retry saves its position in the stream and resumes there after a restart or module reload. A live view behaves differently: the board and task blocks subscribe while open, update without polling and stop listening when closed. Reopening a view shows current records without replaying old events.

Local and synced changes update views and counters alike. Personal workspaces receive local record and readiness events and updates from enabled sync methods. Team workspaces also receive team status.

### Signals on this device

Host signals report vault file changes, window size or layout, connectivity, page and theme changes, views closing and operations ending. They stay on this device. Listeners hear about completed operations after the caller gets a reply, without triggering a notification loop.

Modules subscribe in code. The event stream exposes no operations to agents.

## Scheduler (`jobs`)

The scheduler starts background jobs on request, on an event or at a deadline. Sync, backups, reminders, indexing and agent work share limits on Git, network, disk and model use.

### Lanes and keys

Urgent jobs run first. Other queues limit concurrency and split long jobs into short steps so indexing or exporting does not delay typing, scrolling or reminders. Orbit separates reads from writes, combines redraws with the same key in one frame and defers drawing hidden tabs.

Jobs that share a key run one at a time. Orbit rejects a job that would wait for itself. A job times out after 1 minute without a sign of progress; work that reports progress can continue. A failed job or redraw is reported without stopping unrelated work.

### Alarms and Git

Git processes share a queue only when Git sync, backup or history is enabled. Callers can cancel or release their slots. Phones and tablets run no Git processes; see [sync options](02-sync-history-security.md).

Modules schedule alarms at startup and after wake. An alarm set by an agent runs under its name. If an alarm should run on just one of your devices, another device waits 10 minutes before taking over from a recently active one. Each device remembers which alarms have fired to avoid repeats.

Modules can queue work, start it immediately, run it once per key, delay it, schedule it for a specific time or run it every minute. Stopping a module cancels its jobs and alarms. On quit, Orbit waits for pending work but cuts off a stalled startup or shutdown after 5 seconds. Agents cannot call the scheduler directly.

## Host adapter (`host`)

Modules must declare which host services they need to access Obsidian, vault files, windows, the network, processes or keys.

### The device and its limits

Orbit checks the WebView before loading modules and explains any missing capabilities. Windows of one app share a kernel. A second window trying to open the same local store waits for a browser lock.

### What survives a crash

Before reading or writing, Orbit checks vault and physical paths for protected folders and routes outside the vault, including symbolic links. Writes to the same path queue up. Orbit stages each file under a hidden name beside its destination and replaces it in one step. If the system cannot flush a folder to disk, Orbit keeps a local recovery copy to check at startup. Other flush errors get one retry before Orbit reports failure.

At startup, Orbit checks local copies of new log files and restores missing files. It replaces a damaged file only if the copy matches the digest in its name. Otherwise it keeps both and reports the problem.

### Network and requests

Network access and child processes require an enabled feature that uses them. Orbit fetches public HTTPS pages and images without credentials. Computers check each address and redirect. Phones require your approval for each address and explain which checks are unavailable.

On computers, the command line accepts local JSON requests up to 1 MiB after checking the vault path and staged copy. Orbit publishes the reply by renaming a file outside the vault. If the reply times out, it delays cleanup and checks the original operation for another minute. An unknown result does not mean the write failed. Check before retrying.

Links beginning with `obsidian://orbit` open only declared read-only views and items in the named vault. Earlier `obsidian://orbit-board` links to tasks, decisions, choices, review notes and panels still work.

### What stays on this device

Outside the vault, Obsidian keeps the device and author IDs, device key, local caches, recovery copies and a snapshot of the records. The snapshot lets a tab open before Orbit scans new logs. Unsent drafts are saved as you type, by account and target. Model keys go in Obsidian's secret storage. None of these local copies sync.

In a team workspace, private writes wait until Git confirms the private folder is ignored, untracked and absent from history. Agents use host services only through declared operations.

## Store and records (`store`)

The store groups tasks, comments, decisions, reviews, settings and anchors into collections. Each collection declares its owner, storage location, merge rule and retention period. Under **Maintenance**, open **Store items needing attention** to check the records.

### How changes are saved

Each device writes its own log files, identified by device and writing session. Earlier per-plugin device IDs remain aliases. Shared and private records use the same format in [separate folders](#where-orbit-keeps-its-files). Each change records the author, operation, time and a digest of the request.

One file can contain several batches. The last line of each batch gives its count and checksum and may include a key ID and device signature. In a team, [Identity](02-sync-history-security.md#identity-identity) checks the signature and device before granting author rights.

Orbit checks revisions, stages related edits and commits or rolls them back together. A batch including its final line must fit within 5,000,000 bytes or the sync method's smaller limit. Orbit splits oversized batches and refuses a single change too large to fit. If it cannot verify a published write, it reports the result as uncertain.

### When devices disagree

Orbit merges independent changes field by field. In the example below, the new status and tag both apply. The two devices chose different due dates, so Orbit keeps both until someone chooses. Concurrent creations with the same request key produce one record with any competing values available for comparison.

<!-- markdownlint-disable MD033 -->
<!-- picture: store-merge -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/store-merge-en-dark.svg">
    <img src="../assets/readme/store-merge-en-light.svg" alt="For the same calibration task, the laptop sets the status to In progress and the due date to January eighth. The phone adds the Fieldwork tag and sets January sixth. Both devices now show the status, tag and two dates." width="100%">
  </picture><br>
  <em>Only the due date needs a decision.</em>
</p>
<!-- markdownlint-enable MD033 -->

### When a record is missing

A locked file is not empty. Orbit retries after 1 second, increases the interval to at most 5 minutes and tries again on the next file event. Damaged or newer-format records wait separately with the author and reason. Orbit loads them automatically when readable.

**Maintenance** shows whether records are ready, which changes have not arrived, which records were set aside and how close an active log is to its limit. A capacity warning still allows closing decisions and resolving comments. If the device that holds a missing change will never sync again, open the affected item, choose **Stop waiting** and confirm. Every device then shows later changes without the missing ones, and the item stays marked incomplete. An agent needs your approval to do this.

### Deleting and erasing

Delete moves items to the trash. For a comment or decision, a deletion receipt hides the related records. Removing the receipt restores them. **Erase for good…** appears separately at the end of **More** for eligible records. You cannot undo a completed erasure.

Only a person can confirm erasure. Shared tasks, comments, threads, quoted passages and mention links require the author or a verified maintainer. In a personal workspace you can erase eligible records of your own. **Preview erasing for good** lists the exact versions, dependent records, attachments, local copies and external locations Orbit cannot reach.

**Erase for good** records the erasure and rewrites this device's logs, preserving unaffected signatures. It removes unreferenced private attachments and clears copies from local snapshots, drafts, inbox caches, completion reports, indexes, request receipts, saved versions and remembered passage locations. Erasing a comment can also erase its stored quotation, not the note text. The preview identifies quotations that must stay because other items use them or you lack permission.

**Scheduled erasures** wait until the undo period ends, at most 30 days. In **Deleted**, choose **Schedule erasure…** on a private chat, review its messages and confirm the 1-hour delay. Before the deadline, open **Store and records** in **Maintenance** and choose **Cancel erasure**. Canceling leaves the chat in Deleted. Undoing the deletion, editing a target or adding a dependent also cancels the scheduled erasure.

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

In the file menu, **Archive** moves a note out of the way but keeps it readable. **Delete with its tasks…** removes it. **Restore** brings back an archived note or a recoverable deleted file. Each action starts with a preview.

<!-- markdownlint-disable MD033 -->
<!-- picture: vault-care -->
<p align="center">
  <img src="../assets/readme/plate-vault-care-en.png" alt="Trash lists deleted tasks with dates and status. Switch Orbit plugins shows the older plugins still installed but disabled. Maintenance reports storage health, and the log identifies each change by author and time." width="100%"><br>
  <em>Check the trash for deleted tasks and the log for who made a change.</em>
</p>
<!-- markdownlint-enable MD033 -->

Check **Selection**, **Move to** or **Deletion method**, and the tasks and attachments under **What goes with it**. Clear a checkbox to leave an item in place. Links from other notes stay as written. Changes to the file, records, available copies or Obsidian's trash setting invalidate the preview. Orbit checks again before moving each file.

One undo reverses the entire archive action, even for a folder or several files. Orbit merges identically named archive folders and adds a date to conflicting file names. Attachments used only by those notes move with them. You can list, archive or delete unused attachments separately. When possible, Orbit keeps a verified copy of a deleted file on this device for 30 days. Restore uses that copy or the archive record.

Orbit records the approved selection before moving anything and records each destination and deletion copy before touching the file. Only the initiating device resumes an interrupted move, without repeating completed steps. A file that cannot move stays pending while the rest proceed.

Orbit checks for files moved, removed or restored outside Orbit, including at startup. **Items and files to decide about** lists records missing their note, interrupted moves, duplicate notes, unused attachments and expired archives for an authorized person to resolve.

Under **Archive, trash and attachments**, set **Archive folder**, **Archive retention period** and **Attachment manifests**. A retention period of 0 keeps files without reminders. Personal previews omit team references and report issues only to you. On phones and tablets, restoring files over 20 MB depends on Obsidian's trash setting.

### What an agent can do

Archive, delete and restore need a person's confirmation; an agent may prepare the preview and read what became of a move. Parameters and refusals are in the [archive and delete reference](../reference/lifecycle.md).

| Purpose | Operations |
| --- | --- |
| Preview what follows a file | `lifecycle.impact`, `lifecycle.open` |
| Archive, delete or restore | `lifecycle.archive`, `lifecycle.delete`, `lifecycle.restore` |
| See a result or try again | `lifecycle.result`, `lifecycle.retry`, `lifecycle.list-moves` |
| Decide about items without their note | `lifecycle.list-finds`, `lifecycle.settle` |

## Migration (`transfer`)

Before starting the kernel, views or writers, Orbit checks for earlier Orbit plugins. If one is enabled or running, the status bar says **Orbit is asleep. Check the switch**. Obsidian Git alone does not trigger this pause. Run **Review legacy plugins** to open **Switch Orbit plugins**.

### Before the switch

The dialog lists active plugins, existing settings and drafts, and any missing readers or sync requirements. **Switch and reload** requires all readers to be registered, sync to be ready, nothing left to send and the plugin list to stay local. Orbit backs up that list on this device, replaces it in one step and reloads Obsidian. Old plugin folders, settings and shortcuts stay in place.

If a list enabling old plugins arrives later, Orbit stops immediately. Neither version runs until you follow the persistent prompt to reload Obsidian.

**Details** maps shortcuts that need manual changes to their new commands and flags conflicts. It lists old settings, layouts, tabs and unsent queues left untouched without displaying their contents.

### Importing records and drafts

At startup, Orbit copies recognized records from `Orbit/` to `Orbit-Ob/`, leaving the originals as backups. It skips completed copies, retries deferred files on later starts and identifies both versions of any conflicting file. If no records can be verified, restore a readable copy and reload Orbit.

For a manual import, **Check only** counts old records. **Import records** preserves authors and dates without changing the source. **Stop import** pauses the work; checking again resumes without duplicates. Orbit does not track later edits by old plugins.

When team members import the same shared note before syncing, Orbit uses the same key on each device if the path matches and neither copy has a key yet. Existing keys stay in use. Private notes keep separate keys that cannot be inferred from the path.

Orbit reads old Markdown task lists, quarterly archives, earlier task fields and damaged thread histories individually. For an unreadable note it reports the path, line and reason and keeps the last known tasks available. In **Needs review**, **Reviewed, leave unchanged** dismisses a remark without editing the file.

**Import old drafts on this device** recovers unsent comments, replies and drafts for the current account. It preserves newer text and never sends queued messages. Phones and tablets use Obsidian's own plugin list and receive records by sync from a computer.

### Before upgrading the record format

Orbit records each device's build and readable format. Only devices confirmed as belonging to a member count. Devices silent for more than 180 days appear separately. A team format upgrade needs a compatible device for each member; a store upgrade also waits for recently active devices. In a personal workspace, device IDs stay local and the team check is hidden.

### What an agent can do

Starting an import or recovering drafts is person-only; an agent may read progress, stop a run and dismiss nonprivate remarks. Parameters and refusals are in the [migration reference](../reference/transfer.md).

| Purpose | Operations |
| --- | --- |
| Inspect earlier plugins and progress | `transfer.inspect`, `transfer.open`, `transfer.status`, `transfer.list-remarks` |
| Check device builds and format readiness | `transfer.list-devices`, `transfer.check-format` |
| Stop an import or dismiss a remark | `transfer.stop`, `transfer.update-remark` |
| Bring old records or drafts over (person only) | `transfer.start`, `transfer.retry` |

## Usage data (`telemetry`)

The community build omits the usage data sender, setting and address. The build check rejects a community package that includes the sender. Only a direct build made with `--usage` and an explicit HTTPS receiver includes the sender. **Send usage data** under **Maintenance** is off by default, and counting and sending start only after you see the switch on the first page and enable it.

The sender uses the HTTPS address specified when the direct build was made. There is no default receiver. It does not follow redirects. The setting follows your account across devices in either workspace. An agent must ask you before changing it. Turning it off stops counting, cancels a transfer in progress and deletes counts not yet included in a message.

### What is counted

This device keeps a daily summary by UTC date and Orbit version: operation counts, duration ranges, errors and a vault size category from the existing index. No extra scan is needed. Summaries exclude note text, titles, paths, names, prompts and comments.

Orbit closes each day once and records acknowledged counts in a receipt. After a definite rejection it recalculates the report flags and retries within a day. If the reply never arrives, the status is **May have arrived** because the receiver might already have the message.

### What was sent

**See what was sent** shows the last 30 days. Besides uncertain deliveries, the list distinguishes **Still counting**, **Waiting to be sent**, **Sent** and **Not taken by the server**. Open a day to see modules, operations, counts and duration ranges. Expand **Message body** to read or copy the exact message.

[Privacy and data](../privacy.md) lists the fields, retry rules and retention periods for messages. The receiver's build description and source map are distributed separately on request.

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
