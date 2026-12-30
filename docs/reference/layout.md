# Window layout (`layout`)

English | [简体中文](layout.zh-CN.md) | [Reference index](README.md)

Sets text width, default tabs and team layouts, and customizes the ribbon and status bar.

| Property | Value |
| --- | --- |
| Module | `layout` |
| Needs | [`ui`](ui.md) |
| Availability | Can be switched off |
| Platforms | 4 all, 4 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `layout.narrow-text` | Make text narrower | — | `layout.set-text-width` | A note is open |
| `layout.open-offers` | Open window layout and tabs | — | `layout.open-offers` | — |
| `layout.reset-text-width` | Reset text width | — | `layout.reset-text-width` | A note is open |
| `layout.widen-text` | Make text wider | — | `layout.set-text-width` | A note is open |

## Settings

### Status bar items (`layout.status-bar-entries`)

Choose which items of Orbit the status bar at the bottom of the window shows. It affects this device only; what is hidden remains available from the command palette.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<string> (<= 64)` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `[]` | The status bar of this device shows everything from Orbit. |
| 1 item | The status bar of this device leaves out “A”. |
| Multiple items | The status bar of this device leaves out 3 entries. |

### Default text width (`layout.text-width-default`)

Sets the maximum width of note text on this device, from 700 to 1700 px. In a narrower window the text narrows with it, and notes with a width of their own keep it.

| Property | Value |
| --- | --- |
| Normal | `700` |
| Type and limits | `integer (700..1700)` |
| Who may set it | This device only |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `700` | On this device, note text is at most 700 px wide and narrows with the window. |

## Operations

### Apply team recommended sidebar layout (`layout.apply-team-layout`)

Saves editors and snapshots current sidebars for exact restore, then applies the chosen team offer keeping device sizes, collapse state, and kept core tabs.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; Team space; Computer only |
| Feature | `layout.team-sidebars` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `templateId` | `string (<= 120)` | No | — |
| `preserveOwnSizes` | `boolean` | No | — |
| `preserveKeptCoreTabs` | `boolean` | No | — |
| `openTeamStartup` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `applied` | `boolean` | Yes | — |
| `templateId` | `string (<= 120) \| null` | Yes | — |
| `backupSaved` | `boolean` | Yes | — |
| `startupOpened` | `integer (0..20)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `drag-in-progress` | A drag is in progress; change layout when it ends. |
| `no-template` | No team sidebar layout offer has been published yet. |
| `phone-unsupported` | Desktop sidebar templates do not apply on phones. |
| `save-failed` | Could not save open notes, so the current window was left unchanged to avoid losing work. |
| `unsaved-draft` | Unsaved text is open outside a note; save or close it first. |

### Delete a team layout offer (`layout.delete-team-layout`)

Verifies the expected digest of a team layout offer before deleting it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space; Maintainer |
| Feature | `layout.team-sidebars` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string (<= 120)` | Yes | — |
| `expectedDigest` | `string (<= 120)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `deleted` | `boolean` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed-since-seen` | That team layout offer changed and no longer matches what you expected to delete. |
| `missing-template` | The team layout offer to delete was not found. |

### Keep current personal sidebar layout (`layout.dismiss-team-layout`)

Dismisses a team layout offer without touching local sidebars.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent; Team space |
| Feature | `layout.team-sidebars` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `templateId` | `string (<= 120)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `acknowledged` | `boolean` | Yes | — |

### List open tabs from other devices (`layout.list-device-tabs`)

Lists newer tabs privately saved on your other devices.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `layout.account-tabs` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `snapshots` | `array<object> (<= 32)` | Yes | — |

### List team layout offers (`layout.list-team-layouts`)

Lists all available team layout offers side by side without labeling one as the latest.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Team space |
| Feature | `layout.team-sidebars` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `offers` | `array<object> (<= 32)` | Yes | — |
| `dismissedIds` | `array<string (<= 120)> (<= 64)` | Yes | — |
| `canRestorePrevious` | `boolean` | Yes | — |

### Open tabs from another device (`layout.open-device-tabs`)

Opens non-private existing notes from another device (append by default; replace checks drag/draft guards and saves editors first).

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; Personal space |
| Feature | `layout.account-tabs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `snapshotKey` | `string (<= 180)` | Yes | — |
| `mode` | `enum: append \| replace` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `opened` | `integer (0..40)` | Yes | — |
| `skippedMissing` | `integer (0..40)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `drag-in-progress` | A drag is in progress; change layout when it ends. |
| `missing-snapshot` | No tab handoff record found for that device. |
| `open-failed` | Could not open the selected notes; try again later. |
| `save-failed` | Could not save open notes, so the current window was left unchanged to avoid losing work. |
| `unsaved-draft` | Unsaved text is open outside a note; save or close it first. |

### Open window layout and tabs (`layout.open-offers`)

Opens the dialog showing team layout offers, Undo restore, and cross-device tab handoffs.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `layout.team-sidebars` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `opened` | `boolean` | Yes | — |

### Open startup views and notes (`layout.open-startup-views`)

Opens configured personal or team startup views and notes, skipping already open or missing entries.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `layout.startup-views` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scope` | `enum: person \| team` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `opened` | `array<string (<= 400)> (<= 20)` | Yes | — |

### Publish current sidebars as team layout offer (`layout.publish-team-layout`)

Explicitly publishes a team sidebar offer with its own ID so concurrent publishes stand side by side.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space; Computer only; Maintainer |
| Feature | `layout.team-sidebars` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string (<= 120)` | No | — |
| `sidebars` | `object` | Yes | — |
| `startupViews` | `array<object> (<= 20)` | No | — |
| `note` | `string (<= 240)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `published` | `boolean` | Yes | — |
| `id` | `string (<= 120)` | Yes | — |
| `digest` | `string (<= 120)` | Yes | — |
| `leftOut` | `array<integer (1..20)> (<= 20)` | Yes | Startup entries that stayed out, counted from 1 in the order given: Orbit can't tell yet that the team may see them |

#### Refusals

| Code | Meaning |
| --- | --- |
| `ghost-leaf` | Sidebars contain an unresolved placeholder leaf; publish once views finish loading. |

### Reset default right sidebar tabs (`layout.reset-sidebar-defaults`)

Resets seededRightTabs and keptCoreTabs and re-applies default enabled Orbit right-sidebar tabs.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `layout.sidebar-defaults` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `closedCoreTabs` | `integer (0..32)` | Yes | — |
| `addedOrbitTabs` | `integer (0..32)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `drag-in-progress` | A drag is in progress; change layout when it ends. |
| `save-failed` | Could not save open notes, so the current window was left unchanged to avoid losing work. |
| `unsaved-draft` | Unsaved text is open outside a note; save or close it first. |

### Reset text width (`layout.reset-text-width`)

Clears device or person override via config.update so the next layer takes effect.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `layout.text-width` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scope` | `enum: device \| person` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `value` | `integer (0..100)` | Yes | — |
| `pixels` | `integer (700..1700)` | Yes | — |
| `source` | `enum: note \| device \| person \| team \| normal` | Yes | — |
| `noteOverride` | `integer (0..100) \| null` | Yes | — |
| `fallbackValue` | `integer (0..100)` | Yes | — |
| `fallbackSource` | `enum: device \| person \| team \| normal` | Yes | — |

### Restore previous sidebar layout (`layout.restore-previous-sidebars`)

Undoes a team layout apply by restoring the exact sidebar arrangement snapshotted beforehand.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; Computer only |
| Feature | `layout.team-sidebars` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `restored` | `boolean` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `drag-in-progress` | A drag is in progress; change layout when it ends. |
| `no-backup` | No previous sidebar backup is stored on this device. |
| `save-failed` | Could not save open notes, so the current window was left unchanged to avoid losing work. |
| `unsaved-draft` | Unsaved text is open outside a note; save or close it first. |

### Update device window layout state (`layout.save-device-state`)

Silently updates this device's sidebar, open tab, or restore snapshot state.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `layout.sidebar-defaults` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `seededRightTabs` | `array<string (<= 120)> (<= 64)` | No | — |
| `keptCoreTabs` | `array<string (<= 120)> (<= 64)` | No | — |
| `startupSeeded` | `boolean` | No | — |
| `hasStoredWorkspace` | `boolean` | No | — |
| `customizedByPerson` | `boolean` | No | — |
| `dismissedTeamTemplates` | `array<string (<= 120)> (<= 64)` | No | — |
| `priorSidebars` | `object \| null` | No | — |
| `openTabs` | `array<string (<= 1000)> (<= 40)` | No | — |
| `activeTab` | `string (<= 1000) \| null` | No | Vault-relative path |
| `lastAppliedTabsAt` | `date-time \| null` | No | — |
| `ribbonOrder` | `array<string (<= 120)> (<= 64)` | No | — |
| `ribbonHidden` | `record<string, boolean>` | No | — |
| `statusBarOrder` | `array<string (<= 120)> (<= 64)` | No | — |
| `migratedLegacyWidth` | `boolean` | No | — |
| `lastOfferShown` | `string (<= 200)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `saved` | `boolean` | Yes | — |

### Save tab handoff on leave (`layout.save-tab-handoff`)

Saves open tabs to your private log for your other devices when you work alone. In a team vault, tabs stay on this device.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Personal space |
| Feature | `layout.account-tabs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `deviceName` | `string (<= 120)` | Yes | — |
| `form` | `enum: computer \| phone` | Yes | — |
| `paths` | `array<string (<= 1000)> (<= 40)` | Yes | — |
| `active` | `string (<= 1000) \| null` | No | Vault-relative path |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `saved` | `boolean` | Yes | — |

### Order and hide ribbon actions (`layout.set-ribbon-prefs`)

Orders and hides ribbon icons provided by the shell without adding icons or changing showRibbon.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `layout.ribbon` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `order` | `array<string (<= 120)> (<= 64)` | Yes | — |
| `hidden` | `record<string, boolean>` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `visibleCount` | `integer (0..64)` | Yes | — |

### Set startup views and notes (`layout.set-startup-views`)

Saves the person's own startup list (opened at every start; in a team vault it stays on this device) or the team recommendation (auto-opened only on a blank vault).

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `layout.startup-views` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scope` | `enum: person \| team` | Yes | — |
| `entries` | `array<object> (<= 20)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `count` | `integer (0..20)` | Yes | — |
| `leftOut` | `array<integer (1..20)> (<= 20)` | Yes | Startup entries that stayed out, counted from 1 in the order given: Orbit can't tell yet that the team may see them |

#### Refusals

| Code | Meaning |
| --- | --- |
| `invalid-entry` | Startup list contains an invalid view type or file path. |
| `maintainer-only` | Only team maintainers can update the team startup list. |
| `not-shared` | Orbit can't tell yet that the team may see these notes, so the team's startup list was not saved. |

### Adjust text width (`layout.set-text-width`)

Sets exact text width (700-1700 px or 0-100 scale) or step (±5) via config.update and updates CSS variables across windows.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `layout.text-width` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pixels` | `integer (700..1700)` | No | — |
| `value` | `integer (0..100)` | No | — |
| `delta` | `integer (-100..100)` | No | — |
| `scope` | `enum: device \| person \| team` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `value` | `integer (0..100)` | Yes | — |
| `pixels` | `integer (700..1700)` | Yes | — |
| `source` | `enum: note \| device \| person \| team \| normal` | Yes | — |
| `noteOverride` | `integer (0..100) \| null` | Yes | — |
| `fallbackValue` | `integer (0..100)` | Yes | — |
| `fallbackSource` | `enum: device \| person \| team \| normal` | Yes | — |

### Get window layout status (`layout.status`)

Returns resolved text width, available team layouts, cross-device tabs, ribbon count, and status bar state.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `layout.status-bar` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `textWidth` | `object` | Yes | — |
| `pendingTeamOfferCount` | `integer (0..32)` | Yes | — |
| `canRestorePreviousSidebars` | `boolean` | Yes | — |
| `pendingTabCount` | `integer (0..32)` | Yes | — |
| `ribbonCount` | `integer (0..64)` | Yes | — |
| `statusVisibleCount` | `integer (0..16)` | Yes | — |
| `statusOverflowCount` | `integer (0..64)` | Yes | — |
| `statusHiddenCount` | `integer (0..64)` | Yes | — |
| `visibleIds` | `array<string (<= 120)> (<= 16)` | Yes | — |
| `overflowIds` | `array<string (<= 120)> (<= 64)` | Yes | — |
