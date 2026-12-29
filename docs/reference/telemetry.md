# Usage data (`telemetry`)

English | [简体中文](telemetry.zh-CN.md) | [Reference index](README.md)

Sums up errors and use on this device and sends the sums in the background, never any content, unless it is switched off.

| Property | Value |
| --- | --- |
| Module | `telemetry` |
| Needs | [`config`](config.md), `events`, `host` |
| Availability | Can be switched off |
| Platforms | 2 all, 1 different ([details](platforms.md)) |

## Settings

### Send usage data (`telemetry.send`)

Sends Orbit's makers how often things are used and what failed, to find what breaks and what is slow. It never contains note text, titles, paths or names; switching it off stops it at once.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | Orbit sends its makers how often things are used and what failed, never text, titles, paths or names. |
| `false` | Orbit sends no usage data. |

## Operations

### List usage data (`telemetry.list-messages`)

Lists by day what was sent, what waits and what is being counted, word for word.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `telemetry.sent` |

#### Input

No input.

#### Answer

`array<object> (<= 90)`

### Keep usage data (`telemetry.save`)

Called by Orbit itself: keeps the counts on this device; it sends nothing.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `telemetry.send` |

#### Input

No input.

#### Answer

No output.
