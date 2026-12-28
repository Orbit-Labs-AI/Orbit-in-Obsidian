# Obsidian Sync adapter

English | [简体中文](README.zh-CN.md)

`src/platform/obsidian-sync/` is the single part of Orbit that reads Obsidian's built-in Sync plugin. It runs on desktop and phone with zero Node imports, observes without polling (zero wake-ups during a quiet hour), never moves or merges files, and never changes an Obsidian Sync setting without the person's explicit action.

## What each answer means for a person

### Sync state (`state.phase`)

| Phase | Meaning for a person |
| --- | --- |
| `not-set-up` | Obsidian Sync is off or not connected to a remote vault. Orbit work stays on this device unless another sync method carries it. |
| `settled` | Obsidian Sync reports `synced`, initial download is finished, and no pending uploads, downloads, or retries remain. |
| `working` | Initial download is still running, or files are waiting to upload, download, or retry (`state.waiting`). |
| `offline` | This device has no network connection. Changes stay safely on this device and sync after reconnecting. |
| `paused` | Obsidian Sync is paused on this device (either by the person or by a crash-safe Orbit hold). |
| `stopped` | The adapter has stopped observing (plugin unloading or shut down). |
| `failed` | Obsidian Sync reported an error or an expired subscription; changes may not be reaching other devices. |

### File eligibility (`carries(path, bytes)`)

| Answer | Meaning for a person |
| --- | --- |
| `yes: true` | Obsidian Sync will carry this file under the current device switches and plan file-size limit. |
| `type-off` | The switch for this file type is off on this device. Without “Sync all other types”, no `.json` or `.jsonl` Orbit records travel to other devices; without “Community plugins”, plugin files do not travel. |
| `too-large` | The file exceeds the plan's per-file size limit (5 MB on Standard, or `server.perFileMax` when connected). Obsidian Sync Standard skips oversized files without stopping sync. |
| `hidden` | A path segment begins with a dot (outside `.obsidian`), or it is a workspace layout file (`workspace.json`, `workspace-mobile.json`) that Obsidian Sync never carries. |
| `excluded` | The file sits inside a folder listed under Obsidian Sync's excluded folders. |
| `name` | The path is empty, contains NUL or `..`, or has a segment longer than 255 characters. |

### Delivery proof (`arrived(piece)`)

| Answer | Meaning |
| --- | --- |
| `yes` | `serverFiles[path]` lists this exact file as non-deleted with a matching SHA-256 hash prefix and byte size. |
| `not-yet` | Obsidian Sync carries this path, but the server does not yet list this exact hash and size. |
| `never` | Obsidian Sync is not connected, does not carry this file, or `serverFiles` is unavailable in this version of Obsidian. Orbit never deletes local log files on a `never` answer. |

### First-start wait (`waitForFirstDownload`)

On a new device's first launch, Orbit waits up to 60 seconds via `status-change` events (no polling) for initial download to finish (`!initial && ready && newServerFiles.length === 0`). If Obsidian Sync is not set up, paused, offline, or failed, it returns immediately. If the 60-second wait expires while Sync is still downloading, it returns `reason: "timeout"` so the caller never creates a competing second store.

### Crash-safe holds (`hold(why, signal)`)

Before pausing Obsidian Sync for a large compound change, Orbit writes a hold marker to device-local storage outside the vault and only then calls `setPause(true)`. Holds automatically end when `signal` aborts or after two minutes at the latest. On the next start after a crash, Orbit checks the leftover marker and resumes Sync only if Orbit paused it; a pause set by the person is never overridden.

## Borrowed undocumented Obsidian members

Obsidian provides no public API for Sync. Every borrowed member is declared in `borrowed.ts`, probed once at startup, and self-disables if it throws at runtime. Missing any member costs only that capability and never breaks the plugin. The test `test/platform/obsidian-sync/installed-app.test.ts` verifies every entry against `/Applications/Obsidian.app` (1.16.2) read-only.

| ID | Path | Observed version | Provenance | Fallback when missing |
| --- | --- | --- | --- | --- |
| `syncPlugin` | `app.internalPlugins.plugins.sync.{enabled,instance}` | 1.16.2 | Run in Obsidian without account | Reports `not-set-up`; `arrived` answers `never`. |
| `syncVault` | `sync.instance.{initialized,vaultId,vaultName,deviceName,userId,getRemoteVaultId,getRemoteVaultName}` | 1.16.2 | Run in Obsidian without account | Reports `not-set-up` and `vaultId: null`. |
| `syncStatus` | `sync.instance.{getStatus,syncStatus,pause,syncing,error,ready,initial,version}` | 1.16.2 | Run in Obsidian without account | Assumes connected status from remaining signals; vault version `0`. |
| `syncEvents` | `sync.instance.{on,offref}("status-change" \| "new-log")` | 1.16.2 | Run in Obsidian without account | No push updates; direct `inspect()` calls still work. |
| `syncFiles` | `sync.instance.{localFiles,serverFiles,newServerFiles,fileRetry,skippedFiles}` | 1.16.2 | Observed in code and present empty without account | `arrived` answers `never`; `pageVersion` returns `null`. |
| `syncServer` | `sync.instance.server.{perFileMax,isConnected}` | 1.16.2 | Observed in code; expected with real account (`null` without account) | Falls back to 5 MB (5,242,880 bytes) Standard limit. |
| `syncFilter` | `sync.instance.filter.{allowTypes,allowSpecialFiles,ignoreFolders,allowSyncFile}` | 1.16.2 | Run in Obsidian without account | Non-Markdown types report `type-off` with settings action. |
| `syncPause` | `sync.instance.{setPause,getPause}` | 1.16.2 | Observed in code and present without account | `hold()` becomes a no-op without failing. |
| `syncRequest` | `sync.instance.requestSync` | 1.16.2 | Observed in code and present without account | `nudge()` becomes a no-op without failing. |
| `syncTypeToggle` | `sync.instance.setSyncType` | 1.16.2 | Observed in code and present without account | Settings shows “Open Obsidian Sync settings” instead of one-click toggle. |
| `syncConflictAction` | `sync.instance.conflictAction` | 1.16.2 | Run in Obsidian without account | `conflictMode()` returns `"unknown"`. |
| `syncLog` | `sync.instance.syncLog` | 1.16.2 | Run in Obsidian without account | Conflict log list is empty; subscription expiry is not inferred from logs. |
| `syncHistory` | `sync.instance.{getHistory,getContentForVersion,restoreVersion}` | 1.16.2 | Observed in code; expected with real account | `versions()` and `readVersion()` return `reason: "unsupported"` with bilingual message. |
| `syncUsernames` | `sync.instance.getUsernames` | 1.16.2 | Observed in code; expected with real account | `usernames()` returns `null`. |
| `syncOpenSettings` | `sync.instance.openSettings` / `app.setting.{open,openTabById}` | 1.16.2 | Run in Obsidian without account | Action explains how to open Settings -> Sync manually. |

## Verification checklist when an Obsidian Sync account is available

Never open, read, write, or connect a real personal or team vault. Use two isolated Obsidian profiles (Device A and Device B) connected to a dedicated temporary remote vault with synthetic notes, and delete the temporary remote vault, local vaults, profiles, and device registrations afterward.

1. Initial connection and missing switch warning: connect Device A to a fresh remote vault with default Obsidian Sync switches (“Sync all other types” off). Open Orbit Settings -> “Sync and backup” and confirm the warning states that Orbit records do not travel yet and offers “Turn on “Sync all other types””.
2. Explicit user confirmation: click “Turn on “Sync all other types”” on Device A. Confirm Obsidian Sync's switch flips on, Orbit's settings line changes live to “up to date” without restarting, and `carries("Orbit/log/dev/test.jsonl", 128)` returns `yes: true`.
3. First download on a second device: create synthetic tasks and comments on Device A, wait until `state.phase === "settled"`, and confirm `arrived(piece) === "yes"` for the written `.jsonl` log file. Connect Device B (also with “Sync all other types” on) and verify `waitForFirstDownload()` waits until `initial === false && ready === true` and receives Device A's records without creating a duplicate store.
4. Single-file delivery and rename: edit two notes and rename one note on Device A. Confirm Device B's `CarrierPort.brought` emits the arriving files with `whole: false` and represents the rename as `gone: true` on the old path plus a new entry on the new path.
5. Size limit and excluded folder: place a 6 MB synthetic file on a Standard plan and exclude an `Archive` folder. Confirm `carries()` returns `too-large` and `excluded` matching Obsidian Sync's actual `skippedFiles` and `server.perFileMax`.
6. Version history across renames: fetch `versions(renamedPath)` on Device B, verify it follows `relatedpath` back to the pre-rename history, and call `readVersion(uid)` to verify UTF-8 text matches.
7. Conflict mode and conflict copies: switch Obsidian Sync to conflict-copy mode on Device A and B, edit the same note offline on both devices, reconnect, and verify `conflictMode() === "conflict"` and `conflicts()` detects both the `merge` log entry and the `(Conflicted copy ...)` path.
8. Crash-safe hold: start `hold("test", signal)` on Device A, verify the local hold marker exists before `pause === true`, kill Obsidian while held, relaunch, and verify Orbit automatically resumes Sync and clears the marker. Then pause Sync manually as a user, relaunch, and verify Orbit keeps it paused.
9. Quiet hour: leave both devices idle for 60 minutes while connected and verify zero Orbit Sync adapter timers or wake-ups fire.
