# Split view (`split`)

English | [简体中文](split.zh-CN.md) | [Reference index](README.md)

Lists vault files in collapsible panes separated into Human and Agent sections without moving files on disk.

| Property | Value |
| --- | --- |
| Module | `split` |
| Needs | [`ui`](ui.md) |
| Availability | Can be switched off |
| Platforms | 22 all, 4 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `split.create-snapshot` | Save device split snapshot | — | `split.create-snapshot` | — |
| `split.move-to-agent` | Put this file into the Agent file section | — | `split.switch-section` | A note is open |
| `split.move-to-human` | Put this file into the Human file section | — | `split.switch-section` | A note is open |
| `split.open-agent` | Open the Agent pane | — | `split.open-agent` | — |
| `split.open-folder-picker` | Move to a folder… | — | `split.open-folder-picker` | A note is open |
| `split.open-history` | Open file section history | — | `split.open-history` | — |
| `split.toggle-agent` | Collapse or expand the Agent pane | — | `split.toggle-pane` | — |
| `split.toggle-agent-notes` | Show or hide Agent notes | — | `split.toggle-kind-visibility` | — |
| `split.toggle-logs` | Show or hide Agent logs | — | `split.toggle-kind-visibility` | — |
| `split.toggle-middle` | Collapse or expand the middle pane | — | `split.toggle-pane` | — |
| `split.toggle-unified` | Switch between panes and one list | — | `split.toggle-unified` | — |
| `split.toggle-upper` | Collapse or expand the upper pane | — | `split.toggle-pane` | — |
| `split.undo-last-change` | Undo the last action in Files | — | `split.undo-last` | — |

## Settings

### Where file section moves save (`split.default-move-scope`)

Changing file sections never moves files, and paths not confirmed as shareable stay on this device.

| Property | Value |
| --- | --- |
| Normal | `vault` (Shared vault rules) |
| Type and limits | `vault` (Shared vault rules), `device` (This device only) |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `vault` (Shared vault rules) | When a shareable file changes section on this device, all devices follow. |
| `device` (This device only) | When a file changes its section on this device, the others stay as they are. |

### Device section rules (`split.device-rules`)

What matches goes to the Agent section, or with ! in front to the Human section.

| Property | Value |
| --- | --- |
| Normal | `["AGENTS.md"]` |
| Type and limits | `array<string> (<= 100)` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `[]` | This device has no section rules of its own. |
| 1 item | This device has one section rule of its own: A. |
| Multiple items | This device has 3 section rules of its own. |

### Hidden item exceptions (`split.hidden-exceptions`)

A name with ! in front is hidden, one without it is shown, such as !node_modules.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<string> (<= 100)` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `[]` | On this device, files that start with a dot have no exceptions. |
| 1 item | On this device, files that start with a dot have one exception: A. |
| Multiple items | On this device, files that start with a dot have 3 exceptions. |

### Hidden file extensions (`split.hidden-extensions`)

Hides files with these extensions from the file list. The files stay, and search and links still open them.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<string> (<= 50)` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `[]` | The file list shows files of every type. |
| 1 item | The file list leaves out A files. |
| Multiple items | The file list leaves out … and …. |

### File section for hidden items (`split.hidden-section`)

Sets the section for files whose name begins with a dot. Programs write most of them, so they belong to the Agent section by default.

| Property | Value |
| --- | --- |
| Normal | `agent` (Agent section) |
| Type and limits | `agent` (Agent section), `human` (Human section) |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `agent` (Agent section) | On this device, files that start with a dot go to the Agent section. |
| `human` (Human section) | On this device, files that start with a dot go to the Human section. |

### Keep file section edit history (`split.keep-history`)

Records each change to file sections so that it can be undone. The record stays on this device.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | When a file changes its section, this device keeps a record, so it can be undone. |
| `false` | When a file changes its section, this device keeps no record, so it can't be undone. |

### How files are listed (`split.layout`)

Panes list pinned folders, your files and the agents' files separately, without moving any file.

| Property | Value |
| --- | --- |
| Normal | `panes` (Three panes) |
| Type and limits | `panes` (Three panes), `lists` (Two lists), `single` (One list) |
| Who may set it | This device only |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `panes` (Three panes) | On this device, files are listed in three panes. |
| `lists` (Two lists) | On this device, files are listed in two lists, one above the other. |
| `single` (One list) | On this device, files are listed in Obsidian's own single list. |

### Expand your own member folder (`split.member-folders`)

When the file list opens, your own member folder is expanded and those of the others are collapsed. Which folder belongs to whom is set under Members.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `true` | When the file list opens, your member folder is expanded and those of the others are collapsed. |
| `false` | When the file list opens, member folders stay as they were. |

### Newest dates first (`split.newest-first`)

Files and folders whose name begins with a date, such as 2026-12-29, are listed newest first. All others keep their order.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | Files whose name begins with a date are listed newest first. |
| `false` | Files whose name begins with a date are sorted like all others. |

### File section property name (`split.section-property`)

Orbit reads the section of a note from this property. After a change of the name, the former property is no longer read.

| Property | Value |
| --- | --- |
| Normal | `"workspace"` |
| Type and limits | `string (<= 60)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `""` | File sections don't follow any note property. |
| `"workspace"` | The section of a note also follows its property workspace. |

### Show dot-prefixed items (`split.show-hidden`)

Shows files and folders whose name begins with a dot, such as the instructions and records in the folder .claude.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `true` | On this device, the file list shows files and folders that start with a dot. |
| `false` | On this device, the file list hides files and folders that start with a dot. |

### Show Orbit's folder of records (`split.show-records`)

Tasks, comments, decisions and settings are kept in the folder Orbit-Ob. Orbit reads and writes them; please don't change them by hand.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | On this device, the file list shows Orbit's folder of records. |
| `false` | On this device, the file list hides Orbit's folder of records. |

## Operations

### Save device-local split rules (`split.apply-local-rules`)

Saves unconfirmed or private places, patterns, hidden exceptions, and pane folders to this device's rules.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `split.section-rules` |

#### Input

No input.

#### Answer

No output.

### Finish an interrupted move (`split.continue-move`)

After an interrupted move, moves the rest, moves back what was moved, or leaves everything as it is. Orbit never chooses by itself. Before anything moves, all its steps are checked, including everything inside a folder, and each step is checked again.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `split.move-host`, `split.link-host` |
| Feature | `split.drag-drop` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `move` | `key(split-move)` | Yes | — |
| `how` | `enum: rest \| back \| leave` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `move` | `key(split-move) \| null` | Yes | — |
| `moved` | `array<object> (<= 10000)` | Yes | — |
| `left` | `array<object> (<= 10000)` | Yes | — |
| `repaired` | `integer (0..1000000)` | Yes | — |
| `lost` | `array<object> (<= 10000)` | Yes | Links that couldn't be repaired |

#### Refusals

| Code | Meaning |
| --- | --- |
| `another-waits` | An interrupted move is still being checked. Try again in a moment. |
| `not-allowed-here` | Something in it may not be moved by you, so everything stays where it is. |
| `nothing-to-move` | There is nothing to move. |
| `rights-unknown` | Orbit doesn't know yet which folders you may change. Try again in a moment. |

### Copy files or folders (`split.copy`)

Copies files and folders into a folder. A name that is taken gets a number, nothing is replaced, and if one of them may not be copied none is.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `split.move-host`, `split.link-host` |
| Feature | `split.paste-and-import` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 1000)> (<= 10000)` | Yes | The files and folders |
| `into` | `string (<= 1000)` | Yes | Into which folder; empty means the top of the vault |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `copied` | `array<object> (<= 10000)` | Yes | — |
| `left` | `array<object> (<= 10000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `another-waits` | An interrupted move is still being checked. Try again in a moment. |
| `not-allowed-here` | Something in it may not be moved by you, so everything stays where it is. |
| `nothing-to-move` | There is nothing to move. |
| `rights-unknown` | Orbit doesn't know yet which folders you may change. Try again in a moment. |

#### Example

```json
{
  "input": {
    "paths": [
      "Notes/Plan.md"
    ],
    "into": "Archive drafts"
  }
}
```

### Create note or folder in active pane (`split.create-in-pane`)

Creates a new note or folder inside the active pane's target folder while avoiding Archive and protected paths.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `split.new-item-routing` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | No | Pane ID |
| `kind` | `enum: note \| folder` | Yes | — |
| `folder` | `string (<= 1000)` | No | Path inside the vault; empty means its top |
| `name` | `string (<= 200)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | Path inside the vault; empty means its top |
| `pane` | `string (<= 80)` | Yes | Pane ID |

### Save device split snapshot (`split.create-snapshot`)

Saves a named device-local snapshot of current panes and rules.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `split.section-history` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string (<= 120)` | No | Snapshot name |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `snapshot` | `key(split-snapshot)` | Yes | — |

### Expand or collapse all folders of a pane (`split.expand-all`)

Expands or collapses all folders in a pane. A large vault is expanded in parts, so that the list goes on answering.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `split.pane-options` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | Yes | Pane ID |
| `open` | `boolean` | Yes | Whether to expand them |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `folders` | `integer (0..500000)` | Yes | — |

### Follow renamed files (`split.follow-paths`)

Keep sections, marks and pane folders when files move or sharing rules change.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `split.section-rules` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scope` | `enum: vault \| device \| state \| snapshots` | Yes | — |
| `moves` | `array<object> (<= 10000)` | Yes | — |

#### Answer

No output.

### Read legacy section rules (`split.import-rules`)

Read rules from .split-explorer once at takeover.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `split.section-rules` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scope` | `enum: vault \| device` | Yes | Where to save |
| `patterns` | `array<object> (<= 10000)` | Yes | — |

#### Answer

No output.

### Inspect path file section (`split.inspect-path`)

Reports a file or folder’s section, kind, pane and visibility. Explains which assignment, rule, property, folder or default determines the section.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `split.inspect-path` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | Path inside the vault; empty means its top |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | Path inside the vault; empty means its top |
| `exists` | `boolean` | Yes | — |
| `section` | `enum: human \| agent` | Yes | Target file section |
| `kind` | `enum: record \| audit \| null` | Yes | Agent item kind |
| `pane` | `string (<= 80)` | Yes | Pane ID |
| `visible` | `boolean` | Yes | — |
| `hiddenBy` | `enum (7)` | Yes | — |
| `summary` | `string (<= 1200)` | Yes | — |

### Record a move (`split.keep-move`)

Keeps a move, its links and its outcome together on this device for recovery.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `split.drag-drop` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `move` | `key(split-move)` | No | — |
| `value` | `object` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `move` | `key(split-move)` | Yes | — |

### Keep previous pane records (`split.keep-previous`)

Stores one part of this device's previous Split View data locally.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `split.section-history` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `part` | `enum: folders \| snapshots \| moves \| state` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `imported` | `integer (0..50)` | Yes | — |
| `omitted` | `integer (0..1000000)` | Yes | — |

### List file section history (`split.list-history`)

Lists device rule changes and device snapshots in one timeline; vault undo leaves a place alone where somebody else set it too and names it.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `split.section-history` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `before` | `string (<= 120)` | No | — |
| `limit` | `integer (1..200)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 200)` | Yes | — |
| `hasMore` | `boolean` | Yes | — |

### List split view panes (`split.list-panes`)

Lists panes with folders, catch-all flag, collapse state, and active folder scope.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `split.api` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `includeHidden` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `panes` | `array<object> (<= 16)` | Yes | — |
| `catchAll` | `string (<= 80)` | Yes | Pane ID |
| `hasAgentPane` | `boolean` | Yes | — |

### Mark or unmark Agent log or Agent note (`split.mark-kind`)

Marks or clears Agent logs and Agent notes. Confirmed shared paths go to shared records; all others stay in this-device rules.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `split.mark-logs-and-agent-notes` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 1000)> (<= 10000)` | Yes | — |
| `kind` | `enum: record \| audit \| ordinary \| inherit` | Yes | — |
| `marked` | `boolean` | No | — |
| `scope` | `enum: vault \| device` | No | Where to save |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `updated` | `array<string (<= 1000)> (<= 10000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-agent-pane` | No Agent pane is visible; cannot mark items as Agent logs or Agent notes. |

### Move files or folders (`split.move`)

Moves files and folders into a folder and keeps the links to them and in them working. If one of them may not be moved, all stay. A file of a name that is taken gets a number; nothing is ever replaced.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `split.move-host`, `split.link-host` |
| Feature | `split.drag-drop` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 1000)> (<= 10000)` | Yes | The files and folders |
| `into` | `string (<= 1000)` | Yes | Into which folder; empty means the top of the vault |
| `section` | `enum: human \| agent` | No | Target file section |
| `links` | `enum: update \| leave` | No | Links in other notes are updated unless left alone explicitly |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `move` | `key(split-move) \| null` | Yes | — |
| `moved` | `array<object> (<= 10000)` | Yes | — |
| `left` | `array<object> (<= 10000)` | Yes | — |
| `repaired` | `integer (0..1000000)` | Yes | — |
| `lost` | `array<object> (<= 10000)` | Yes | Links that couldn't be repaired |

#### Refusals

| Code | Meaning |
| --- | --- |
| `another-waits` | An interrupted move is still being checked. Try again in a moment. |
| `not-allowed-here` | Something in it may not be moved by you, so everything stays where it is. |
| `nothing-to-move` | There is nothing to move. |
| `rights-unknown` | Orbit doesn't know yet which folders you may change. Try again in a moment. |

#### Example

```json
{
  "input": {
    "paths": [
      "Notes/Plan.md",
      "Notes/Pictures"
    ],
    "into": "Projects/Harbour"
  }
}
```

### Move device section rules to vault (`split.move-device-rules-to-vault`)

Moves confirmed shared places, patterns, hidden exceptions, and pane folders from this device to shared vault rules while keeping private entries on this device.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `split.section-rules` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `patterns` | `integer (0..500)` | Yes | — |
| `places` | `integer (0..10000)` | Yes | — |

### Open the Agent pane (`split.open-agent`)

Opens, expands, and focuses the Agent pane without requiring a file path.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `split.sections` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `boolean` | Yes | — |

### Open Files (`split.open-files`)

Show Obsidian’s Files list from a saved pane tab.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `split.three-panes` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pane` | `enum: agent \| middle` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `boolean` | Yes | — |

### Move to a folder… (`split.open-folder-picker`)

Opens the folder picker to move the chosen files or folders into a destination folder.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `split.move-to-folder` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | No | Path inside the vault; empty means its top |
| `paths` | `array<string (<= 1000)> (<= 10000)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `opened` | `boolean` | Yes | — |

### Open file section history (`split.open-history`)

Opens the Section History and snapshots dialog.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `split.section-history` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `opened` | `boolean` | Yes | — |

### Why this file section? (`split.open-reason`)

Opens a window that explains which assignment, rule, property, folder or default puts a file or folder in its section.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `split.inspect-path` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | Path inside the vault; empty means its top |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `opened` | `boolean` | Yes | — |

### Restore device split snapshot (`split.restore-snapshot`)

Restores vault configuration and device rules from a saved device-local split snapshot; concurrent pane layouts remain rival values for conflict resolution.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `split.section-history` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `snapshot` | `key(split-snapshot)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `restored` | `boolean` | Yes | — |
| `notRestored` | `array<string (<= 80)> (<= 10)` | Yes | — |

### Resume restoring a split snapshot (`split.restore-step`)

Restore one store at a time and clear the device marker last.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `split.section-history` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `snapshot` | `key(split-snapshot)` | Yes | — |
| `stage` | `enum: begin \| vault \| rules \| finish` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `token` | `key(restore)` | Yes | — |

### Show in the file list (`split.reveal`)

Finds a file in the pane that holds it: unfolds the pane, switches to its folder and, if need be, shows Agent logs or Agent notes that were folded away.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `split.reveal-in-pane` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | Path inside the vault; empty means its top |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pane` | `string (<= 80) \| null` | Yes | Pane ID |
| `why` | `enum: hidden \| records \| extension \| missing \| null` | Yes | — |

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### Scope pane to folder (`split.scope-pane`)

Scopes a pane to one top-level folder on this device, or clears scope.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `split.folder-switcher` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | Yes | Pane ID |
| `folder` | `string (<= 1000) \| null` | Yes | Path inside the vault; empty means its top |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | Yes | Pane ID |
| `folder` | `string (<= 1000) \| null` | Yes | Path inside the vault; empty means its top |

### Sort a pane (`split.set-sort`)

Changes how one pane is sorted on this device; the others stay as they are. Without an order it is sorted like Obsidian's file list; without a pane this holds for all panes.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `split.pane-options` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | No | Pane ID |
| `order` | `enum: alphabetical \| alphabeticalReverse \| byModifiedTime \| byModifiedTimeReverse \| byCreatedTime \| byCreatedTimeReverse` | No | Sort order |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sorted` | `array<string (<= 80)> (<= 32)` | Yes | — |

### Get split view status (`split.status`)

Returns the pane settings and file counts.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `split.api` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `active` | `boolean` | Yes | — |
| `unified` | `boolean` | Yes | — |
| `paneCount` | `integer (0..16)` | Yes | — |
| `humanCount` | `integer (0..500000)` | Yes | — |
| `agentCount` | `integer (0..500000)` | Yes | — |
| `logCount` | `integer (0..500000)` | Yes | — |
| `agentNoteCount` | `integer (0..500000)` | Yes | — |
| `hiddenCount` | `integer (0..500000)` | Yes | — |

### Switch file section (`split.switch-section`)

Switches file sections without moving files. Confirmed shared paths go to shared records; all others stay in this-device rules.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `split.move-section` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 1000)> (<= 10000)` | Yes | — |
| `section` | `enum: human \| agent` | Yes | Target file section |
| `scope` | `enum: vault \| device` | No | Where to save |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `updated` | `array<string (<= 1000)> (<= 10000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-agent-pane` | No Agent pane is visible; cannot switch items out of view. |

### Take over what the old Split View kept (`split.take-over`)

Reads the folders of the panes, scopes, heights, named snapshots, history and an interrupted move that the old Split View left on this device. It deletes nothing and may run again.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only |
| Feature | `split.section-history` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `taken` | `integer (0..1000000)` | Yes | — |
| `left` | `array<object> (<= 500)` | Yes | — |

### Toggle Agent logs or Agent notes visibility (`split.toggle-kind-visibility`)

Shows or collapses Agent logs or Agent notes in a pane or folder on this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `split.logs-and-agent-notes` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `kind` | `enum: record \| audit` | Yes | Agent item kind |
| `pane` | `string (<= 80)` | No | Pane ID |
| `folder` | `string (<= 1000)` | No | Path inside the vault; empty means its top |
| `visible` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `visible` | `boolean` | Yes | — |

### Collapse or expand pane (`split.toggle-pane`)

Collapses, expands, or resizes a pane's height weight on this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `split.collapse-panes` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | Yes | Pane ID |
| `collapsed` | `boolean` | No | — |
| `weight` | `number (0..100)` | No | — |
| `weights` | `record<string, number (0..100)>` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pane` | `string (<= 80)` | Yes | Pane ID |
| `collapsed` | `boolean` | Yes | — |

### Switch between panes and one list (`split.toggle-unified`)

Switches between split view and one unified file tree while keeping saved pane heights.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `split.unified-view` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `unified` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `unified` | `boolean` | Yes | — |

### Undo device section rule change (`split.undo-device-change`)

Undoes the latest or specified device-local section rule change on this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `split.section-history` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entryId` | `string (<= 80)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `undone` | `boolean` | Yes | — |
| `entryId` | `string (<= 80) \| null` | Yes | — |

### Undo the last step in the file list (`split.undo-last`)

Takes back what you did last in the file list on this device: a move, a change of section, a mark or a rule of this device. With an entry of the history, everything from the last step back to that entry, newest first.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `split.section-history` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `to` | `string (<= 200)` | No | An entry of the history, from split.list-history |
| `dryRun` | `boolean` | No | Only say what would happen, change nothing |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `undid` | `array<object> (<= 200)` | Yes | — |
| `moved` | `array<object> (<= 10000)` | Yes | — |
| `left` | `array<object> (<= 10000)` | Yes | — |
| `lost` | `array<object> (<= 10000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `another-waits` | An interrupted move is still being checked. Try again in a moment. |
| `not-allowed-here` | Something in it may not be moved by you, so everything stays where it is. |
| `nothing-to-move` | There is nothing to move. |
| `nothing-to-undo` | There is nothing to undo on this device. |
| `rights-unknown` | Orbit doesn't know yet which folders you may change. Try again in a moment. |

### Undo the last file section change (`split.undo-last-change`)

Undo the latest section change on this device.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `split.section-history` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `undone` | `boolean` | Yes | — |

### Undo a move (`split.undo-move`)

Puts the files of one move back into the folders they came from, with their links as they were written and their section. What has been moved again since stays where it is and is named. Before anything moves, all its steps are checked, including everything inside a folder, and each step is checked again.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `split.move-host`, `split.link-host` |
| Feature | `split.section-history` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `move` | `key(split-move)` | Yes | — |
| `dryRun` | `boolean` | No | Only say what would happen, change nothing |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `move` | `key(split-move) \| null` | Yes | — |
| `moved` | `array<object> (<= 10000)` | Yes | — |
| `left` | `array<object> (<= 10000)` | Yes | — |
| `repaired` | `integer (0..1000000)` | Yes | — |
| `lost` | `array<object> (<= 10000)` | Yes | Links that couldn't be repaired |

#### Refusals

| Code | Meaning |
| --- | --- |
| `another-waits` | An interrupted move is still being checked. Try again in a moment. |
| `not-allowed-here` | Something in it may not be moved by you, so everything stays where it is. |
| `nothing-to-move` | There is nothing to move. |
| `rights-unknown` | Orbit doesn't know yet which folders you may change. Try again in a moment. |

### Manage split view panes (`split.update-pane`)

Manages panes visually while always resolving one visible Human catch-all pane on read; concurrent layouts remain rival values for conflict resolution.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `split.manage-panes` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `action` | `enum (7)` | Yes | — |
| `pane` | `string (<= 80)` | No | Pane ID |
| `name` | `object` | No | — |
| `section` | `enum: human \| agent` | No | Target file section |
| `folders` | `array<object> (<= 64)` | No | — |
| `order` | `array<string (<= 80)> (<= 8)` | No | — |
| `scope` | `enum: vault \| device` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `panes` | `array<object> (<= 8)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `last-catch-all` | One visible Human pane must remain the catch-all pane. |

### Save file section glob rules (`split.update-rules`)

Saves vault or device glob rules and optional exact path places (regular expressions rejected).

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `split.section-rules` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scope` | `enum: vault \| device` | Yes | Where to save |
| `patterns` | `array<object> (<= 500)` | Yes | — |
| `hiddenExceptions` | `array<string (<= 1000)> (<= 500)` | No | — |
| `places` | `record<string, object>` | No | — |
| `paneFolders` | `record<string, array<object> (<= 64)>` | No | — |
| `clearPlaces` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `count` | `integer (0..500)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `regex-unsupported` | Section rules support globs only, not regular expressions. |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `split.member-folders` | Auto-expand current member folder in split view | `split.member-folders` | When the file list opens, your own member folder is expanded and those of the others are collapsed. Which folder belongs to whom is set under Members. |
