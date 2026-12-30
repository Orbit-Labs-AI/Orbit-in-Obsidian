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
| Private attachments | `Orbit-Ob/private/files/` |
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

The runtime starts each module after the modules it depends on. If one cannot start, **Features** names the missing dependency or explains the failure. A view that opens during startup accepts changes only once the store and the modules it needs are ready. Other tabs remain usable.

### Starting and waiting

Orbit registers its commands and views at once and leaves heavier work until the window layout is ready. Background workers load the first time they are needed, on phones too. When you quit, Orbit runs the registered save steps and waits a few seconds for queued writes to finish.

The local store and every module are always in one of four states: starting, ready, failed or stopped. Each service has exactly one provider, and Orbit rejects a second registration. When a module is replaced, closing the old instance does not affect the new one, and anything the old one still sends is ignored. A declared service or contribution is available at once; later updates arrive with the next frame.

### Switching a module off

A switch can apply to this device, your account or the team. Switching a module off stops its work but keeps its records readable. The message lists the modules that depend on it and stopped as well. **Undo** turns them all back on.

### Personal or team workspace

Both kinds of workspace use the same file list, comments, text width controls and projects. A personal workspace shows no team members, sign-in or administration. If Orbit finds team records or cannot read the store, it treats the workspace as a team workspace. If team files arrive while you work alone, Orbit pauses writing to the vault, keeps local drafts and restarts as a team workspace.

### What an agent can do

An agent can switch ordinary modules on or off, and the change can be undone. Only a person can switch the protection and agent modules. See the [runtime reference](../reference/runtime.md).

| Purpose | Operations |
| --- | --- |
| Switch a module on or off | `runtime.switch-module` |

## Operations (`ops`)

Whether you press a button, run a command or ask an agent, the operations registry applies the same checks. You notice it when an action offers **Undo** or when Orbit explains why it could not proceed.

### How a call is checked

Each operation declares its inputs, the rights it requires and the records it affects. Orbit rejects undeclared fields and keeps what one caller has read separate from the others. It checks whether an action is available before showing its button and again when you press it. An action may be ready, ready with a warning or unavailable. A refusal carries a fixed code, a message in both languages and structured details.

If a write needs confirmation, you approve exactly the plan shown in the preview. The plan is valid for at most 1 hour, only for this run, on this device and in this Obsidian session. If it is missing, expired or changed, Orbit returns `plan-changed`. A plan that creates a record works once, even if that record is deleted later.

Plans proposed by agents wait in the list of questions. You can approve up to 50 at once; Orbit still checks and logs each one separately.

For audited writes, Orbit records who started each call and who finished it. Every change, record and event from an agent names the agent. Retrying with the same request key does not repeat the change. After an interruption, Orbit checks the log before it reports that a result is missing or uncertain.

An answer meant for other people leaves out private records along with their counts, approvals and receipts. Orbit explains on this device what was left out. Once a run has read private data, it can no longer call external services, and it can write only to private records and to notes that the same person alone can read.

### What Undo keeps

Undo checks your rights again and uses only operations available in this workspace. A field that somebody has changed since keeps its new value, and Orbit tells you so. Records that no longer exist are skipped, and new replies and threads stay. You can undo your agent's work; an agent can undo only its own. Erasing for good cannot be undone.

In a personal workspace, Orbit checks the local protection rules and the rights you explicitly gave the agent. Imported receipts for changes that a maintainer made on somebody's behalf stay readable, without any team controls.

### What an agent can do

Parameters, refusal codes and the exact rules of each call are in the [operations reference](../reference/ops.md).

| Purpose | Operations |
| --- | --- |
| Approve waiting plans (person only) | `ops.agree` |
| Choose between competing values | `ops.resolve-conflict` |
| Take back a change | `ops.undo` |

## Event stream (`events`)

The event stream tells modules about committed changes, in the order each device recorded them. A collection declares which events it produces, such as creation, field edits, state changes, deletion and restoration. Each event names the collection, the kind of change and the fields affected.

If a record arrives before a change it depends on, Orbit shows its last consistent state and marks it incomplete until the missing change arrives.

Changes to files, records, Git and settings are reported in batches. A subscriber can ask for certain folders only.

### What resumes after a restart

Work that has to continue, such as a cleanup or a retry, remembers its position in the stream and resumes there after a restart or module reload. The board and the task blocks in notes listen only while they are open and refresh when an event arrives, without polling. When reopened, they show the current records without replaying old events.

Local and synced changes update views and counters alike. Personal workspaces receive local record and readiness events and updates from enabled sync methods. Team workspaces also receive team status.

### Signals on this device

Host signals report changes to vault files, window size and layout, connectivity, pages and themes, as well as views closing and operations ending. They never leave this device. Listeners learn that an operation has ended only after its caller has the reply, so a call cannot set off an endless chain of notifications.

Modules subscribe in code. The event stream exposes no operations to agents.

## Scheduler (`jobs`)

The scheduler starts background jobs on request, on an event or at a deadline. Sync, backups, reminders, indexing and agent work share limits on Git, network, disk and model use.

### What runs first

Urgent jobs run first. The other queues limit how many jobs run at once and split long ones into short steps, so that indexing or exporting does not delay typing, scrolling or reminders. Reads and writes are kept apart. Repeated requests to redraw the same thing are combined in one frame, and a hidden tab is drawn when it becomes visible.

Jobs that share a key run one at a time, and Orbit rejects a job that would wait for itself. A job that reports no progress for 1 minute times out; one that reports progress may continue. When a job or a redraw fails, Orbit reports it, and unrelated work goes on.

### Alarms and timed work

Modules set their alarms at startup and when the device wakes. An alarm set by an agent runs under the agent's name. If a reminder should appear on only one of your devices, the one you used most recently shows it, and another takes over after 10 minutes. Each device remembers which alarms have fired, so none is repeated.

A module can queue a job or start it at once, run it only once for each key, delay it, set a time for it or repeat it every minute. Switching the module off cancels its jobs and alarms. Agents cannot call the scheduler directly.

### Git and quitting

When Git sync, backup or history is enabled, all Git processes share one queue. A caller can leave the queue or give up its place. Phones and tablets run no Git processes; the next chapter describes their [sync options](02-sync-history-security.md).

When you quit, Orbit waits for work in progress. If starting or closing a module stalls, Orbit stops waiting after a few seconds.

## Host adapter (`host`)

The host adapter stands between Orbit's modules and everything outside them. A module that needs Obsidian, vault files, windows, the network, processes or keys has to declare it first.

### The device and its limits

Before loading modules, Orbit checks the WebView, the browser component in which Obsidian runs, and explains any missing capability. Windows of the same app share one kernel. A second window that opens the same local store waits until the first releases it.

### What survives a crash

Orbit writes each file under a hidden name beside its destination and then replaces the original in one step, so a crash leaves either the old version or the new one. Writes to the same path wait for each other. If the system cannot confirm that a folder has reached the disk, Orbit keeps a local recovery copy to check at the next start. After any other error of this kind it tries once more and then reports the failure.

At startup, Orbit compares new log files with their local copies and restores missing ones. It replaces a damaged file only if the copy is verifiably intact. Otherwise it keeps both and reports the problem.

Before every read or write, Orbit also checks where a path really leads. Protected folders and routes out of the vault, including symbolic links, are refused.

### Network, command line and links

Orbit uses the network and starts other programs only for a feature that needs them and is enabled. It fetches public HTTPS pages and images without your sign-in details. On computers, Orbit checks each address and every redirect. On phones, you approve each address, and Orbit tells you which checks are unavailable.

On computers, the command line sends Orbit JSON requests of up to 1 MiB, once it has checked that they are meant for this vault. If the reply does not arrive in time, it keeps asking about the original operation for another minute. An unknown result does not mean that the write failed, so check before you retry.

Links beginning with `obsidian://orbit` open only declared read-only views and items in the named vault. Earlier `obsidian://orbit-board` links to tasks, decisions, choices, review notes and panels still work.

### What stays on this device

Outside the vault, Obsidian keeps the device and author IDs, the device key, local caches, recovery copies and a snapshot of the records. The snapshot lets a tab open before Orbit has read the new logs. Unsent drafts are saved as you type, separately for each account and each place you write in. Model keys go into Obsidian's secret storage. None of this is synced.

In a team workspace, Orbit writes private content only after Git confirms that the private folder is ignored, untracked and absent from the history. Agents use host services only through declared operations.

## Store and records (`store`)

The store keeps tasks, comments, decisions, reviews, settings and anchors in collections. Each collection declares which module owns it, where it is stored, how it merges and how long it is kept. To see whether a record needs your attention, open **Store items needing attention** under **Maintenance**.

### How changes are saved

Each device writes only to its own log files, so two devices never write to the same file. Device IDs from earlier plugins remain valid as aliases. Shared and private records have the same format and lie in [separate folders](#where-orbit-keeps-its-files). Every change records its author, operation and time, and a fingerprint of the request.

Related edits are checked against the current revision and then saved or rolled back together, as one batch. The last line of a batch states how many changes it holds and carries a checksum; it may also carry a device signature. In a team, [Identity](02-sync-history-security.md#identity-identity) checks the signature and the device before Orbit accepts the author.

A batch may hold up to 5 MB, or less if the sync method allows less. Orbit splits a larger batch and refuses a single change that does not fit. If it cannot verify a write that is already on disk, it reports the result as uncertain.

### When devices disagree

Orbit merges changes field by field. In the example below, the new status and the new tag both apply. The two devices chose different due dates, so Orbit keeps both until someone chooses. If two devices create a record from the same request, one record results, and any values that differ wait for a choice.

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

Orbit does not treat a locked file as empty. It tries again at growing intervals and whenever the file changes. Records that are damaged or come from a newer format are set aside with their author and the reason, and load by themselves as soon as they can be read.

**Maintenance** shows whether records are ready, which changes have not arrived, which records were set aside and how close an active log is to its limit. Even after a capacity warning you can still close decisions and resolve comments.

If the device that holds a missing change will never sync again, open the affected item, choose **Stop waiting** and confirm. Every device then shows the later changes without the missing ones, and the item stays marked incomplete. An agent needs your approval to do this.

### Deleting and erasing

Deleting moves an item to the trash, from which it can be restored. A deleted comment or decision is only hidden, and restoring it brings back the records that belong to it. **Erase for good…** is a separate choice at the end of **More**, shown only for records that can be erased. A completed erasure cannot be undone.

```mermaid
flowchart LR
    A[In use] -->|Delete| B[In the trash]
    B -->|Restore| A
    B -->|Schedule erasure of a private chat| C[Waiting for erasure]
    C -->|Cancel| B
    C -->|Time is up| D[Erased for good]
    A -->|Erase for good| D
```

Only a person can confirm an erasure. Shared tasks, comments, threads, quoted passages and mention links require the author or a verified maintainer. In a personal workspace you can erase eligible records of your own. **Preview erasing for good** lists the exact versions, dependent records, attachments, local copies and external locations Orbit cannot reach.

**Erase for good** records that the erasure took place and removes the content from this device's logs; signatures it does not concern stay valid. Private attachments that nothing refers to any more are removed. So are the copies in local snapshots, drafts, inbox caches, completion reports, indexes, request receipts, saved versions and remembered passage locations. Erasing a comment can also erase the quotation stored with it, but never the text of the note. The preview names the quotations that stay because other items use them or because you lack permission.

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

When a note is no longer needed, its tasks, decisions and attachments should not be left behind. In the file menu, **Archive** moves the note out of the way but keeps it readable, and **Delete with its tasks…** removes it. **Restore** brings back an archived note, or a deleted file of which a copy exists. Each action starts with a preview.

<!-- markdownlint-disable MD033 -->
<!-- picture: vault-care -->
<p align="center">
  <img src="../assets/readme/plate-vault-care-en.png" alt="Trash lists deleted tasks with dates and status. Switch Orbit plugins shows the older plugins still installed but disabled. Maintenance reports storage health. The preview for archiving the autumn report names its new place and lists the 5 tasks that go with it, each with a checkbox." width="100%"><br>
  <em>The preview shows where a note goes and what goes with it before anything is moved.</em>
</p>
<!-- markdownlint-enable MD033 -->

### What the preview shows

Check **Selection**, **Move to** or **Deletion method**, and the tasks and attachments under **What goes with it**. Clear a checkbox to leave an item in place. Attachments used only by these notes go with them; links from other notes stay as written. If the file, its records, the available copies or Obsidian's trash setting change, you need a new preview. Orbit checks once more before it moves each file.

### Undo and restore

One undo reverses a whole archive action, even for a folder or several files. Archive folders with the same name are merged, and a file name that is already taken gets a date. When possible, Orbit keeps a verified copy of a deleted file on this device for 30 days. **Restore** uses that copy or the archive record.

Orbit writes down your selection before it moves anything, and each destination and deletion copy before it touches the file. If a move is interrupted, the device that started it continues without repeating finished steps. A file that cannot be moved stays pending while the rest proceed.

### Files without an owner

Orbit also notices files that were moved, removed or restored outside Orbit, including while it was closed. **Items and files to decide about** lists records whose note is missing, interrupted moves, duplicate notes, unused attachments and expired archives, for somebody with the right to settle them. Unused attachments can also be listed, archived or deleted separately.

### Settings and limits

Under **Archive, trash and attachments**, set **Archive folder**, **Archive retention period** and **Attachment manifests**. With a retention period of 0, files stay and no reminder appears. In a personal workspace, previews mention no team and problems are reported only to you. On phones and tablets, restoring files over 20 MB depends on Obsidian's trash setting.

### What an agent can do

Archive, delete and restore need a person's confirmation; an agent may prepare the preview and read what became of a move. Parameters and refusals are in the [archive and delete reference](../reference/lifecycle.md).

| Purpose | Operations |
| --- | --- |
| Preview what follows a file | `lifecycle.impact`, `lifecycle.open` |
| Archive, delete or restore | `lifecycle.archive`, `lifecycle.delete`, `lifecycle.restore` |
| See a result or try again | `lifecycle.result`, `lifecycle.retry`, `lifecycle.list-moves` |
| Decide about items without their note | `lifecycle.list-finds`, `lifecycle.settle` |

## Migration (`transfer`)

Earlier versions of Orbit came as several plugins. Two generations must never write to the same vault at once, so Orbit looks for earlier Orbit plugins before it starts anything else. If one is enabled or running, the status bar says **Orbit is asleep. Check the switch**. Run **Review legacy plugins** to open **Switch Orbit plugins**. Obsidian Git alone does not cause this pause.

```mermaid
flowchart TD
    A[Orbit starts] --> B{Earlier Orbit plugin enabled or running?}
    B -->|Yes| C[Orbit stays asleep]
    C --> D[Switch Orbit plugins]
    D -->|Switch and reload| A
    B -->|No| E[Copy recognized records to the new folder]
    E --> F[Orbit runs, originals stay as backups]
```

### Before the switch

The dialog lists the earlier plugins that are active, their settings and drafts, and whatever still stands in the way. **Switch and reload** becomes available when Orbit can read all old records, sync is ready, nothing is waiting to be sent and the plugin list is kept on this device only. Orbit backs up that list on this device, replaces it in one step and reloads Obsidian. The old plugin folders, settings and shortcuts stay in place.

If another device later sends a plugin list that enables the old plugins again, Orbit stops at once. Neither version runs until you follow the prompt, which stays on screen, and reload Obsidian.

**Details** lists the shortcuts you have to change by hand, with their new commands and any conflicts. It also names the old settings, layouts, tabs and unsent queues that were left untouched, without showing what they contain.

### Importing records and drafts

At startup, Orbit copies the records it recognizes from `Orbit/` to `Orbit-Ob/` and leaves the originals as backups. Later starts skip finished copies and retry files that had to wait. If two files conflict, Orbit names both versions. If not a single record can be verified, restore a readable copy and reload Orbit.

To import by hand, choose **Check only** first; it counts the old records. **Import records** keeps authors and dates and does not change the source. **Stop import** pauses the work, and the next check resumes it without duplicates. Edits made with the old plugins after the import are not carried over.

Orbit reads old Markdown task lists, quarterly archives, earlier task fields and damaged thread histories one by one. If it cannot read a note, it reports the path, line and reason and keeps the tasks it last read. In **Needs review**, **Reviewed, leave unchanged** dismisses a remark without editing the file.

If several members import the same shared note before syncing, it gets the same file key on every device, provided the path is the same and neither copy has a key yet. Existing keys stay in use. Private notes get separate keys that cannot be guessed from the path.

**Import old drafts on this device** recovers unsent comments, replies and drafts for the current account. It preserves newer text and never sends queued messages. Phones and tablets use Obsidian's own plugin list and receive records by sync from a computer.

### Before upgrading the record format

Records in a newer format are useless to a device that cannot read them, so Orbit notes the version each device runs and the formats it can read. Only devices confirmed as belonging to a member count, and those silent for more than 180 days are listed separately. A team can upgrade its format when every member has at least one compatible device; an upgrade of the store also waits for all recently active devices. In a personal workspace, device IDs stay on this device and there is no team check.

### What an agent can do

Starting an import or recovering drafts is person-only; an agent may read progress, stop a run and dismiss nonprivate remarks. Parameters and refusals are in the [migration reference](../reference/transfer.md).

| Purpose | Operations |
| --- | --- |
| Inspect earlier plugins and progress | `transfer.inspect`, `transfer.open`, `transfer.status`, `transfer.list-remarks` |
| Check device builds and format readiness | `transfer.list-devices`, `transfer.check-format` |
| Stop an import or dismiss a remark | `transfer.stop`, `transfer.update-remark` |
| Bring old records or drafts over (person only) | `transfer.start`, `transfer.retry` |

## Usage data (`telemetry`)

The version of Orbit in the community list cannot send usage data: it contains neither the sender nor the setting nor an address. Only a direct build made with `--usage` and an explicit HTTPS receiver can. There, **Send usage data** under **Maintenance** is off by default. Orbit starts counting and sending only after you have seen the switch on the first page and turned it on.

Messages go only to the receiver chosen for that build, and redirects are not followed. The setting follows your account across devices, in a personal and in a team workspace. An agent must ask you before changing it. Turning it off stops the counting, cancels a transfer in progress and deletes counts that are not yet part of a message.

### What is counted

For each day (UTC) and Orbit version, this device adds up how often operations ran, how long they took in broad ranges, which errors occurred and roughly how large the vault is. The size comes from the existing index, so nothing extra is scanned. Note text, titles, paths, names, prompts and comments are never part of it.

Each day is closed once, and a receipt records what the receiver acknowledged. After a definite rejection, Orbit tries again within a day. If no reply arrives, the receiver may already have the message, so its status is **May have arrived**.

### What was sent

**See what was sent** shows the last 30 days. Besides uncertain deliveries, the list distinguishes **Still counting**, **Waiting to be sent**, **Sent** and **Not taken by the server**. Open a day to see modules, operations, counts and duration ranges. Expand **Message body** to read or copy the exact message.

[Privacy and data](../privacy.md) lists the fields of a message, the retry rules and how long messages are kept.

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
