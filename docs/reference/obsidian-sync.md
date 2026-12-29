# Obsidian Sync (`obsidian-sync`)

English | [简体中文](obsidian-sync.zh-CN.md) | [Reference index](README.md)

Shows Obsidian Sync status and limits on this device.

| Property | Value |
| --- | --- |
| Module | `obsidian-sync` |
| Needs | `host`, [`sync`](sync.md) |
| Availability | Can be switched off; Personal space |
| Platforms | 4 not stated |

## Operations

### Save a separate copy on conflict (`obsidian-sync.enable-conflict-copies`)

Changes Obsidian Sync on this device from automatic merging to saving a separate conflict copy. Existing notes and copies stay as they are.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `obsidianSync` |
| Feature | `obsidian-sync.settings-status` |

#### Input

No input.

#### Answer

No output.

#### Example

```json
{
  "input": {}
}
```

### Turn on “Sync all other types” (`obsidian-sync.enable-other-types`)

Turns on “Sync all other types” in Obsidian Sync on this device to allow Orbit records.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `obsidianSync` |
| Feature | `obsidian-sync.settings-status` |

#### Input

No input.

#### Answer

No output.

#### Example

```json
{
  "input": {}
}
```

### Open Obsidian Sync settings (`obsidian-sync.open-settings`)

Opens Obsidian's native Sync settings page to inspect or change sync switches.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `obsidianSync` |
| Feature | `obsidian-sync.settings-status` |

#### Input

No input.

#### Answer

No output.

#### Example

```json
{
  "input": {}
}
```
