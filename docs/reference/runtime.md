# Runtime (`runtime`)

English | [简体中文](runtime.zh-CN.md) | [Reference index](README.md)

Reads what each module declares and starts or stops modules in the order of their needs, by kind of workspace, platform and choice.

| Property | Value |
| --- | --- |
| Module | `runtime` |
| Needs | — |
| Availability | — |
| Platforms | 9 not stated |

## Operations

### Switch a module on or off (`runtime.switch-module`)

Switch a module on or off

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `runtime.switch-modules` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `module` | `string (<= 80)` | Yes | — |
| `on` | `boolean` | Yes | — |
| `for` | `enum: team \| person \| device` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `along` | `array<string (<= 80)> (<= 200)` | Yes | — |
| `says` | `object` | Yes | — |
