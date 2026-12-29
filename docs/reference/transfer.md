# Migration (`transfer`)

English | [简体中文](transfer.zh-CN.md) | [Reference index](README.md)

Check legacy plugins or switch back on reload.

| Property | Value |
| --- | --- |
| Module | `transfer` |
| Needs | [`config`](config.md), `host`, [`store`](store.md) |
| Availability | Always on |
| Platforms | 4 all, 9 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `transfer.open` | Review legacy plugins | — | `transfer.open` | — |

## Operations

### Switch back to legacy plugins (`transfer.handback`)

Restore this device’s plugin list and reload Obsidian.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `transfer.host` |
| Feature | `transfer.handoff-journal` |

#### Input

No input.

#### Answer

No output.

### Check legacy plugins and sync status (`transfer.inspect`)

List installed legacy plugins and check whether Orbit sync is running.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `transfer.host` |
| Feature | `transfer.plugin-takeover` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `installed` | `array<string (<= 80)> (<= 32)` | Yes | — |
| `carrierRunning` | `boolean` | Yes | — |

### Review legacy plugins (`transfer.open`)

Opens the legacy plugin takeover status and preview dialog.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `transfer.host` |
| Feature | `transfer.plugin-takeover` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `boolean` | Yes | — |
