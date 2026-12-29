# What Obsidian Sync reports on this device

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

In **Sync and backup**, “connected and idle” means this device reports a live connection, a finished initial download, an empty incoming queue and no work or errors. It does not mean another device has received anything. When Sync reports a pause, an error, an excluded folder in `Orbit/log`, an oversized record or a disabled file type, Orbit names the problem. If it cannot verify the facts, it says so.

If **Sync all other types** is off on this device, notes can arrive without tasks or comments. Orbit shows one notice and a warning above pages and lists. Use the button to enable the switch here. The warning and notice disappear when the switch is on. A note's server entry can name the device that sent it, but that name does not identify an Orbit writer. Sync does not expose the other device's switch or say whether it wrote any records that never reached the server.

**Open Obsidian Sync settings** opens the native page. **Turn on “Sync all other types”** needs a person's press and checks that the switch changed. Orbit never changes the pause switch. A missing or changed internal API can make either button unavailable.

## First download and record checks

On a device without a stored identity, [startup](../host/start.ts) waits before opening the store. It can proceed when Sync is explicitly off or not configured, or when this device reports a completed download and no outstanding work. After one minute it offers **Check again** or, when available, **Open Obsidian Sync settings**. A timeout does not create a store.

[The host](../host/records.ts) checks which service is in use each time. Without a connected remote vault, Obsidian Sync holds back no records. The host adds `Orbit/` to record paths. A record is eligible only if the native filter and the current size limit allow it. Eligibility is not a receipt. `arrived` returns:

- `yes` only for a current, non-deleted file in the same remote vault with a valid version, matching path, either the original byte count or exactly 28 extra bytes for encryption, and a full SHA-256 digest matching the store's 20-digit hexadecimal prefix or the full requested digest. A pending change, including deletion, blocks proof.
- `never` for a known exclusion, disabled type or size violation under the current settings.
- `not-yet` for everything else, including missing evidence. Only `yes` can authorize retiring originals.

## Private API boundary

[The reader](borrowed.ts) checks these internal members of Obsidian 1.16.2 at use time. The [installed-app test](../../../test/platform/obsidian-sync/installed-app.test.ts) records all 15 groups observed in that version, including the six that Orbit no longer calls.

| Source | What Orbit reads or calls |
| --- | --- |
| Plugin and vault | `internalPlugins.plugins.sync.{enabled,instance}`, `initialized`, `vaultId`, `getRemoteVaultId` |
| Status and events | `getStatus`, `syncStatus`, `pause`, `error`, `syncing`, `ready`, `initial`, `version`, `on` and `offref` for `status-change` and `new-log` |
| Files and connection | `localFiles`, `serverFiles`, `newServerFiles`, `skippedFiles`, `fileRetry`, `server.{isConnected,perFileMax}` |
| Filter and actions | `filter.{allowTypes,ignoreFolders,allowSyncFile}`, `setSyncType`, `openSettings` |

## Verification with an account

The isolated desktop and emulated phone checks use no account. Connected behavior is based on the installed code and test doubles. To check it with permission:

1. Connect two isolated profiles to a disposable remote vault. Use synthetic notes only.
2. On the first device turn on other file types, then exclude `Orbit/log`. Check the warning after each change. Remove the exclusion and try an oversized record.
3. Write a small record. Check its receipt, queue a replacement or deletion and verify that the old receipt stops counting.
4. Start Orbit on the second device during the first download. Keep it offline for a minute and check that no store appears. Reconnect, choose **Check again** and verify the first record appears once.
5. Remove the temporary remote vault, device registrations, profiles and local vaults.
