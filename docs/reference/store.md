# Store (`store`)

English | [简体中文](store.zh-CN.md) | [Reference index](README.md)

Keeps every collection of records behind one interface, with owner, place, way to merge and lifetime.

| Property | Value |
| --- | --- |
| Module | `store` |
| Needs | `host`, `jobs`, [`runtime`](runtime.md) |
| Availability | — |
| Platforms | 30 not stated |

## Operations

### Stop waiting for missing changes (`store.stop-waiting`)

Stop waiting for missing changes

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `store.stop-waiting` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `of` | `string (<= 160)` | Yes | — |
| `key` | `string (<= 200)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `without` | `array<string (<= 100)> (<= 100000)` | Yes | — |
