# Update and migrate Orbit in Obsidian

English | [简体中文](update.zh-CN.md)

This page covers two tasks: updating an existing `0.1.0-dev.24` test vault to a newer preview build, and what to expect when moving from the former multi-plugin Team (`orbit-collab`) or Personal (`orbit-personal`) setups.

> Do not downgrade after writing: once a newer build writes records into `Orbit/`, do not revert to an older preview package to keep writing. Older builds may not read records written by newer builds.

## Update between `0.1.0-dev.24` preview packages

Replacing the three plugin files leaves your Markdown notes and the `Orbit/` record folder untouched. Make a copy of the test vault folder first if you want a full backup.

1. Quit Obsidian completely.
2. Unpack the new zip archive to obtain the `orbit` folder (`main.js`, `manifest.json`, and `styles.css`).
3. Replace those three files inside `<vault>/.obsidian/plugins/orbit/`. On macOS Finder press <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd> to show `.obsidian`; on Windows enable Hidden items in File Explorer; on Linux press <kbd>Ctrl</kbd>+<kbd>H</kbd>.
4. Reopen Obsidian. If a small Orbit was updated (“Orbit 更新了”) dialog appears, press Start (“开始使用”) to apply the new appearance option or press <kbd>Esc</kbd> to keep your current appearance.

### What stays intact (verified scope)

- Updating from preview `c129edc97` to `b845c33c1` was walked in isolated Obsidian: tasks, comments, decisions, reviews, inbox items, saved views, unsent drafts, and disabled feature switches all stayed intact.
- Upgrading from `b845c33c1` to the next preview build has not yet been walked end to end in real Obsidian; check the release notes accompanying each zip for the exact verified upgrade path before updating.

## Moving from earlier multi-plugin setups

Orbit in Obsidian replaces the former ten-plugin Team setup and eight-plugin Personal setup with a single plugin (`orbit`). There are no separate Team and Personal editions going forward.

### Legacy plugins recognized by Orbit

The unified plugin recognizes these former plugin IDs (`Obsidian/orbit/src/modules/transfer/plugins.ts`):

| Former setup | Plugin IDs |
| --- | --- |
| Former Team setup (`orbit-collab`) | `orbit-identity`, `orbit-board`, `orbit-decisions`, `orbit-comments`, `orbit-notify`, `orbit-sync`, `orbit-projects`, `orbit-tweet-card`, `orbit-split-explorer`, `orbit-diagrams` |
| Former Personal setup (`orbit-personal`) | `orbit-personal`, `orbit-board`, `orbit-notify`, `orbit-split-explorer`, `orbit-diagrams`, `orbit-pdf`, plus optional `orbit-projects` and `orbit-tweet-card` |
| Retired earlier IDs | `orbit-service`, `orbit-core-service` |

### Current status in `0.1.0-dev.24`

Automatic migration is not ready for daily use in this preview build. If any recognized legacy plugin is enabled in `.obsidian/community-plugins.json`, the new `orbit` plugin deliberately stays asleep at startup without starting its kernel, views, commands, or writers (`Obsidian/orbit/src/modules/transfer/README.md`). It never enables or disables another plugin silently in a running window.

Keep using your existing plugins for real vaults until a release explicitly announces verified record import and sync switching.

### What the planned switch reads and what stays untouched

The migration inventory in `Obsidian/orbit/src/modules/transfer/places.ts` classifies every legacy file path so nothing is silently lost. Each category either has a target reader in the unified plugin or stays untouched in place:

| Category | Legacy locations (examples) | Planned handling |
| --- | --- | --- |
| Tasks and projects | `Collaboration/records/tasks/`, `Orbit/data/tasks/`, `Tools/obsidian/projects.json`, `Orbit/projects.json` | Read into unified records (`task.old`, `project.old`) |
| Comments, passages, and reactions | Event log entries, `Orbit/data/comments/`, `Collaboration/state/anchors/`, `Collaboration/log/purged/` | Read into unified records (`comment.old-comments`, `anchor.old-passages`) |
| Decisions, votes, and reviews | Event log entries, `Collaboration/log/flags/`, `Orbit/data/choices/` | Read into unified records (`decision.old`, `review.old`) |
| Views and whiteboard card layouts | `orbit-board-view`, `Collaboration/state/boards/`, `Orbit/data/state/whiteboard--*` | Read into unified views (`board.old-views`, `graph.old`) |
| Members, devices, and edit rules | `Collaboration/team/`, `Collaboration/state/devices/`, `Tools/obsidian/access.json`, `protection.json`, `sync.json`, `allowed_signers` | Read by identity, guard, access, and transfer modules |
| Messages, inbox marks, and history | `Collaboration/records/notice*/`, `Collaboration/state/accounts/`, `Collaboration/log/history/`, `Orbit/data/history/` | Read by inbox, activity, and metrics modules |
| Lifecycle, publications, and conflicts | `Collaboration/log/lifecycle/`, `Collaboration/records/publications/`, `Collaboration/state/conflicts/` | Read by lifecycle, forge, and sync modules |
| Settings, drafts, and GitHub sign-in | Plugin `data.json`, `Tools/obsidian/sync.json`, draft keys in `localStorage`, secret storage GitHub token | Read on first awake start without changing old files |
| Exported canvases, agent reports, and decision notes | `Collaboration/records/canvases/`, `Collaboration/reports/`, `Collaboration/records/decisions/` | Left untouched as ordinary Markdown or canvas files |
| Old plugin binaries, caches, and logs | `orbit-*/main.js`, `orbit-*/cache`, `Collaboration/log/diagnostics/`, `*.unreadable-*` | Left in place so rollback stays possible and damaged copies stay intact |
| Old Sync held versions | `.git/orbit-sync/kept/` | Left untouched; the old Sync no longer clears them |

### Switching back to legacy plugins

When the transfer dialog is active (desktop only), switching saves your previous plugin selection in this profile's local database, replaces the enabled plugin list, and reloads Obsidian. The old plugin binaries remain installed.

If you need to return to your former plugins:

1. Open Settings → Community plugins. If Orbit is turned off, turn it back on briefly so its transfer command is available.
2. Choose Switch back to legacy plugins (“切回旧版插件”). Orbit restores the saved plugin list (preserving unrelated plugin changes), removes only unchanged shortcut additions, and reloads Obsidian.
3. Do not toggle legacy plugin switches rapidly one by one before Obsidian finishes saving the plugin list, or the old Sync plugin may start before the list settles.

If a legacy `community-plugins.json` arrives via sync without `orbit`, only the old plugins start on the next reload; records written by Orbit remain on disk, though older plugins cannot display them.

## Related pages

- [Install Orbit in Obsidian](install.md) — fresh test-vault setup and checksums.
- [Troubleshooting](troubleshooting.md) — if Orbit stays asleep beside old plugins.
- [Archived guides for former plugins](human/en-US/orbit-collab/index.md) — historical reference kept while old plugin code remains in the repository.
