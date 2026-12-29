# Split view (`split`)

English | [简体中文](split.zh-CN.md) | [Reference index](README.md)

Lists the files in panes for people and agents.

| Property | Value |
| --- | --- |
| Module | `split` |
| Needs | [`ui`](ui.md) |
| Availability | — |
| Platforms | 22 all, 4 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `split.move-to-agent` | Put this file into the Agent section | — | — | — |
| `split.move-to-human` | Put this file into the Human section | — | — | — |
| `split.open-agent` | Open the Agent pane | — | — | — |
| `split.toggle-unified` | Switch between panes and one list | — | — | — |

## Settings

### Where section moves save (`split.default-move-scope`)

A section only decides where a file is listed; the file itself isn't moved.

| Property | Value |
| --- | --- |
| Normal | `vault` (Shared vault rules) |
| Type and limits | `vault` (Shared vault rules), `device` (This device only) |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `vault` (Shared vault rules) | When a file changes its section on this device, all devices follow. |
| `device` (This device only) | When a file changes its section on this device, the others stay as they are. |

### Device section rules (`split.device-rules`)

What matches goes to the Agent section, or with ! in front to the Human section.

| Property | Value |
| --- | --- |
| Normal | `["AGENTS.md"]` |
| Type and limits | `array<text> (<= 100)` |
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
| Type and limits | `array<text> (<= 100)` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `[]` | On this device, files that start with a dot have no exceptions. |
| 1 item | On this device, files that start with a dot have one exception: A. |
| Multiple items | On this device, files that start with a dot have 3 exceptions. |

### Hidden file extensions (`split.hidden-extensions`)

The files stay, and search and links still open them.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<text> (<= 50)` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `[]` | The file list shows files of every type. |
| 1 item | The file list leaves out A files. |
| Multiple items | The file list leaves out … and …. |

### Section for hidden items (`split.hidden-section`)

Programs write most of these files, so at first they go to the agents.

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

### Keep section edit history (`split.keep-history`)

The record stays on this device.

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

### Section property name (`split.section-property`)

Older notes may name their section in it; check them before you change it.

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

Such as the instructions and records in the folder .claude.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `true` | On this device, the file list shows files and folders that start with a dot. |
| `false` | On this device, the file list hides files and folders that start with a dot. |
