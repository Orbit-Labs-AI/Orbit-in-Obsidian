# Migration (`transfer`)

English | [简体中文](transfer.zh-CN.md) | [Reference index](README.md)

Check legacy plugins and switch to the new Orbit on reload.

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

### Check a format change (`transfer.check-format`)

Decision format 2 requires a compatible device per person. A store upgrade also requires every recently active device to be compatible.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `transfer.host` |
| Feature | `transfer.decision-format-readiness` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `format` | `enum: decision \| store` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ready` | `boolean` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-ready` | Devices are not ready. Check versions and unreadable files in migration details. |
| `solo` | Personal vaults have no team decision format. |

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

### Check device versions and migration readiness (`transfer.list-devices`)

Shows versions and compatibility, who has not moved yet, and team decision settings. Personal vaults check only this device.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `transfer.host` |
| Feature | `transfer.device-readiness` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `devices` | `array<object> (<= 1000)` | Yes | — |
| `waiting` | `array<string (<= 200)> (<= 1000)` | Yes | — |
| `storeWaiting` | `array<string (<= 200)> (<= 1000)` | Yes | — |
| `team` | `object \| null` | Yes | — |
| `problems` | `array<string (<= 4096)> (<= 1000)` | Yes | — |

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

### Record this device’s version (`transfer.set-device`)

Records the installed Orbit build, supported decision format and previous device ID. Writes only when these change.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; uses `transfer.host` |
| Feature | `transfer.announce-build` |

#### Input

No input.

#### Answer

No output.
