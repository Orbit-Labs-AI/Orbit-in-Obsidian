# Orbit Sync

English | [简体中文](README.zh-CN.md)

Git sync for a shared Orbit vault. Orbit Sync commits your changes, pulls and pushes in one safe cycle, merges edits that members make at the same time, and keeps the team's Obsidian settings the same on every device. On desktop it takes over automatic sync from Obsidian Git. **0.0.1, Unreleased.** The rules are in [CONTRACT.md](../orbit-collab-core/CONTRACT.md).

## Behavior and requirements

- **Obsidian desktop 1.5.0+** on macOS or Windows, a vault that is the root of a Git repository, and a branch with an upstream (in TeamHub, `collab` → `origin/collab`). Mobile devices keep Obsidian Git.
- **Git** from the setting **Git program**, else `git` on the system path, else the usual install places (`C:\Program Files\Git\cmd\git.exe` on Windows; Homebrew and `/usr/bin` on macOS). Sign-in uses your existing credential helper. Orbit Sync never prompts; when GitHub rejects the credentials, the status says **Sign in to GitHub again**.
- **One cycle at a time.** A cycle starts 3 seconds after you stop editing (at most 15 seconds while edits continue), every 10 seconds to check for changes, when the window gets focus, at startup and with **Sync now**. It saves open editors, commits every change as `docs(sync): YYYY-MM-DD HH:mm:ss Z · n files` (the title Obsidian Git used), fetches, integrates and pushes. When another member pushed first ("rejected", "fetch first", "cannot lock ref"), it waits a moment and fetches, merges and pushes again, up to 6 times. It never force-pushes, resets or rebases shared history. Offline, it retries after 10 s, 30 s, 1 min and then every 5 min.
- **Merging without markers.** Diverged histories merge in Git's object database (`git merge-tree`, Git 2.38+); only the finished merge commit reaches your files, through a fast-forward, so a note never shows conflict markers. Older Git merges in the working tree and resolves every file before committing. Your text stays where both sides changed the same thing:
  - Markdown and text: line merge, then a word merge inside overlapping lines (each Chinese character is a word), so edits to different words of one paragraph both stay. Lines both members added at the same place are both kept, yours first.
  - Front matter per key: `updated`-like dates take the later value; `tags`, `aliases`, `cssclasses`, `orbit_reviewers`, `orbit_assignees` merge as lists (additions from both, removals respected).
  - JSON and Canvas: merged by key, nodes and edges by `id`, in the file's own layout.
  - Deleted on one side and changed on the other: the changed file stays. Images, other binary files and Excalidraw drawings changed on both sides: yours stays, theirs is saved next to it as `<name> (conflict <login> <YYYY-MM-DD HHmm>).<ext>`.
  - Code files: line merge; overlapping changes keep yours.
- **Conflict records.** Wherever both changed the same words or value, the note keeps your text and a record in `Agent/collaboration/conflicts/<id>.json` keeps the other version. Records travel with the merge to both members. Orbit Notify shows them as to-dos for both; the status bar counts them. The resolver shows both versions rendered, with the differing words marked, and offers **Keep current**, **Use <name>'s version**, **Keep both** (theirs below yours as its own paragraph) and **Open the note**. Resolving deletes the record, which syncs like any change. The passage is found again by its text if the note changed since.
- **Typing during a sync.** Obsidian 1.14 merges a changed file into an editor that has unsaved text and reloads a clean one (verified in an isolated host), so keystrokes typed during a cycle stay; they are committed by the next cycle.
- **Files that are not synced.** Names that Windows cannot create (`<>:"\|?*`, control characters, a trailing dot or space, `CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`), a new name that differs from an existing file only in letter case, and files over 50 MB stay uncommitted and are listed by name in the status panel.
- **Stops instead of guessing.** A rebase, cherry-pick, revert, bisect or someone else's merge in progress, a detached HEAD or a branch without upstream stop the cycle with one line in the status. A merge that Orbit Sync started and Obsidian interrupted is finished on the next start. Another Git process (`index.lock`) is waited for.
- **Obsidian Git takeover (this device only).** After the first successful cycle, Orbit Sync sets Obsidian Git's `autoSaveInterval`, `autoPullInterval`, `autoPushInterval` to 0 and `autoPullOnBoot`, `autoBackupAfterFileChange` to false, and restarts its timers live; Obsidian Git stays enabled for its views. The previous values are kept in `device.json`. **Let Obsidian Git sync this device** restores them and stops Orbit Sync.
- **Pause.** **Pause sync** (until resumed), **Resume sync**, **Pause 1 hour** in the status panel, or the file `.git/orbit-sync.pause` (present = paused; JSON `{ "until": <ms> }` ends the pause at that time; an empty file pauses until it is removed). Agents and manual Git work use the file or the agent requests below.
- **Status bar.** One quiet item: the time of the last sync, syncing, offline with unpushed commits, paused, conflicts kept, files not synced, or what stopped it. Click it for details: the last error (selectable), unsynced files, team settings, open conflicts, **Sync now** and **Pause 1 hour** / **Resume**. There are no error popups.
- **Team settings.** The settings sync (themes, snippets, enabled plugins, plugin builds and the shared part of plugin settings) is described in its own section of the settings tab and in [CONTRACT.md](../orbit-collab-core/CONTRACT.md).

Device-local: `device.json` (this tab's settings and the saved Obsidian Git values) and the settings sync's files in the plugin folder. Nothing device-local is committed.

## API and agent requests

`app.plugins.plugins["orbit-sync"].api`, version 1: `status()`, `syncNow()`, `pause(ms)` (0 = until resumed), `resume()`, `conflicts()` → `[{ id, path, line, from, to, quote, logins, at, kind, copyPath }]`, `openConflict(id)`, `resolveConflict(id, "keep" | "theirs" | "both")`, `request(input)`. `orbit-sync:changed` fires on `app.workspace` when the status or the conflicts change.

Agent requests through `node orbit-collab-core/agent.mjs` (`sync.*` goes to Orbit Sync): `sync.status`, `sync.pause` `{ "minutes": 60 }` (0 = until resumed), `sync.resume`, `sync.now`.

## Build and install

From `Obsidian/`: `node orbit-collab-core/build.mjs` builds every plugin; `bash orbit-sync/install.sh /absolute/vault/path` copies `main.js`, `manifest.json` and `styles.css`. Enable Orbit Identity first, then Orbit Sync.
