# Editor (`editor`)

English | [简体中文](editor.zh-CN.md) | [Reference index](README.md)

Provides one rich text field and device-local drafts for notes, dialogs, comments, tasks, and chats.

| Property | Value |
| --- | --- |
| Module | `editor` |
| Needs | [`component`](component.md), [`docmodel`](docmodel.md) |
| Availability | Always on |
| Platforms | 8 all, 2 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `editor.focus-panel` | Focus note panel | — | `editor.focus-panel` | A note is open |
| `editor.open-drafts` | Open unsent drafts | — | `editor.open-drafts` | — |

## Operations

### Clear out old drafts (`editor.age-drafts`)

Count each day of use for closed drafts and delete those unchanged for 90 days.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `editor.composer` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `removed` | `array<object> (<= 200)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Delete unsent draft (`editor.delete-draft`)

Delete a named unsent draft kept on this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person, or agent after confirmation |
| Feature | `editor.find-drafts` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `string (<= 240)` | Yes | Draft key to delete |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | That draft does not exist. |

#### Example

```json
{
  "input": {
    "draft": "comment:thread-1"
  }
}
```

### Focus note panel (`editor.focus-panel`)

Move keyboard focus into the open panel below the current note paragraph (such as Stop or Undo); Escape returns to the cursor.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only |
| Feature | `editor.submit-keys` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `focused` | `boolean` | Yes | Whether a note panel received focus |

#### Example

```json
{
  "input": {}
}
```

### List unsent drafts (`editor.list-drafts`)

List unsent drafts kept on this device, optionally filtered by module.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `editor.find-drafts` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `module` | `string (<= 60)` | No | Filter by owning module |
| `limit` | `integer (1..200)` | No | Maximum drafts to return |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `drafts` | `array<object> (<= 200)` | Yes | Draft entries |

#### Example

```json
{
  "input": {
    "limit": 20
  }
}
```

### Open unsent drafts (`editor.open-drafts`)

Open the local unsent drafts dialog to continue writing where they belong or delete immediately with Undo.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `editor.find-drafts` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `module` | `string (<= 60)` | No | Filter by owning module |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered \| headless` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Save draft (`editor.set-draft`)

Save unsent composer text, explicit picks and editing base on this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `editor.composer` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `string (<= 240)` | Yes | Draft key |
| `onlyNew` | `boolean` | No | Save only when there is no draft |
| `replace` | `string (<= 240)` | No | Oldest closed draft to replace only at capacity |
| `module` | `string (<= 60)` | Yes | Owning module |
| `parts` | `array<string (<= 500)> (<= 16)` | No | — |
| `preview` | `string (<= 240)` | Yes | Draft preview |
| `text` | `string (<= 200000)` | Yes | Draft text |
| `picks` | `array<object> (<= 200)` | No | Explicit picks |
| `lapsed` | `array<object> (<= 200)` | No | Lapsed picks |
| `base` | `object \| null` | No | Editing base |
| `sending` | `string (<= 120) \| null` | No | Send idempotency key |
| `question` | `enum: none \| agreed \| skipped \| null` | No | Pre-send confirmation outcome |
| `at` | `date-time` | No | Last edit time |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `full` | This device can't keep more drafts. |

#### Example

```json
{
  "input": {
    "draft": "comment:thread-1",
    "module": "comment",
    "preview": "Looks good",
    "text": "Looks good to me."
  }
}
```

### Get editor status (`editor.status`)

Report whether native live-preview fields or plain fallback fields are active and what internals are missing.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `editor.live-field-fallback` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `mode` | `enum: native \| plain` | Yes | Active field mode |
| `missing` | `array<string (<= 120)> (<= 40)` | Yes | — |
| `openFields` | `integer (0..500)` | Yes | Number of open fields |
| `drafts` | `integer (0..200)` | Yes | Unsent drafts on this device |
| `triggers` | `array<string (<= 80)> (<= 100)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `editor.find-drafts` | Find unsent drafts | `editor.delete-draft`, `editor.list-drafts`, `editor.open-drafts` | Delete a named unsent draft kept on this device. List unsent drafts kept on this device, optionally filtered by module. Open the local unsent drafts dialog to continue writing where they belong or delete immediately with Undo. |
| `editor.live-field-fallback` | Plain field with preview | `editor.status` | Report whether native live-preview fields or plain fallback fields are active and what internals are missing. |
