# Usage data (`telemetry`)

English | [简体中文](telemetry.zh-CN.md) | [Reference index](README.md)

Sums up errors and use on this device and sends the sums in the background, never any content, unless it is switched off.

| Property | Value |
| --- | --- |
| Module | `telemetry` |
| Needs | [`config`](config.md), `events`, `host` |
| Availability | — |
| Platforms | 3 not stated |

## Settings

### Send usage data (`telemetry.send`)

Helps us find what fails and what is slow; switching it off stops it at once.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | Orbit sends its makers how often things are used and what failed, never text, titles, paths or names. |
| `false` | Orbit sends no usage data. |
