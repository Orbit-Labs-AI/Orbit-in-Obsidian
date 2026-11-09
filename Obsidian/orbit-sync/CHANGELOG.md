# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased
Toward Orbit Collab 0.1.0 (not released; installed in TeamHub as development build 0.1.0-dev.4). Members' devices keep changes to the maintainers' files aside instead of committing them, and an idle device starts far fewer Git processes.

- **Protected paths (0.1.0-dev.4).** The team file `<Tools>/obsidian/protection.json` names the files and folders that only the maintainers change, the exceptions every member may change (`{login}` is the device's login) and whether members may add top-level entries. On a member's device a change there is never committed: the member's version is kept in `.git/orbit-sync/kept/<UTC time>/<path>` (never deleted automatically), the team's version comes back from HEAD, and one notice says 「这些文件由维护者管理，你的修改已另存到 .git/orbit-sync/kept/…；如需修改请联系 @yhyfhgs」. The status bar adds 「N 处修改已另存」 ("N changes kept aside") and the status panel a section 「已另存（由维护者管理）」 ("Kept aside (managed by the maintainers)"). Only the version a maintainer committed last counts, and a maintainer's device restores members' changes to the file itself. Maintainers' devices behave as before; while the device's role is not known yet, protected changes are only held. A missing, invalid or newer file protects nothing and is reported once to the diagnostics; it never stops the sync.
- **New top-level entries (0.1.0-dev.4).** With `topLevel: true`, a member's new top-level files and folders stay where they are, uncommitted, listed under **Not synced** with a notice of their own; a top-level folder that a member deleted or renamed comes back from HEAD.
- **An optional pre-commit hook (0.1.0-dev.4).** With `gitHook: true` (off in TeamHub), Orbit Sync installs a pre-commit hook on members' devices that refuses commits touching protected paths or adding top-level entries unless the committer's GitHub noreply login is a maintainer, so agents that commit with Git meet the same rule. Orbit Sync's own commits carry `ORBIT_SYNC_COMMIT=1`. An existing hook and `core.hooksPath` are never overwritten; the hook is removed when `gitHook` is off or on a maintainer's device.
- **A file that keeps coming back (0.1.0-dev.4).** A protected file that comes back changed three times in ten minutes is held uncommitted instead of being restored and kept aside every few seconds.
- **Cheaper idling (0.1.0-dev.4).** An idle cycle starts 2 Git processes instead of 10: the branch comes from `.git/HEAD`, the upstream settings are cached, `git status` runs only after a file change, at startup, on a manual sync or resume and at least every 2 minutes, and ahead/behind needs one `for-each-ref`. The fetch runs every 10 s (the setting) while the window is visible, focused and used in the last 2 minutes, every 60 s otherwise, and at once on focus, when the window shows again and on the first input after idling. A pause checks its file at its end or every 60 s. Presence and the cursor check run only while the window is visible and someone edits; the status bar and `orbit-sync:changed` update only when something visible changed.
- **Fewer store-state commits (0.1.0-dev.4).** A change to nothing but store state (account state, device records, anchor hints, index snapshots, history and diagnostics) waits up to 60 s for one commit or goes with the next note commit; journal events and records are never delayed. In TeamHub, 759 of 2,348 sync commits in two days changed only store state.
- **An edit during a cycle (0.1.0-dev.4)** waits the normal 3 s instead of starting a second cycle at once.
- **Measured (0.1.0-dev.4).** In an isolated two-device harness: idle Git processes per minute by Orbit Sync 61 → 6, by all plugins 107 → 33 (maintainer) and 114 → 9.4 (member); idle renderer CPU 28–31 % lower; Git processes per minute while editing 128 → 84 with the same commit rate. A remote commit reaches an idle device within the 60 s idle fetch, at once on focus or input.
- **Team configuration under `Tools/` (0.1.0-dev.4).** `sync.json`, `layout.json`, `protection.json` and `plugins/<id>.json` are found under `Tools/obsidian/` or `tools/obsidian/`. Git commands and writes use HEAD's spelling, else the disk's, so no second folder that differs only in case appears, and a renamed folder never reads as a missing `sync.json`.
- **The store in either spelling (0.1.0-dev.4).** Derived files, store-state batching, conflict detection and the marker check accept `Collaboration/` and `collaboration/`; conflict records take the merged tree's spelling.
- **Diagnostics (0.1.0-dev.4).** Orbit Sync reports slow phases, distinct failures, stops, conflicts, kept-aside changes and a summary every 30 minutes to the suite's diagnostics. Diagnostics files never raise a conflict record, copy or to-do: a merge keeps the lines of both sides.
- **Refused moves stay whole (0.1.0-dev.4).** When a member moves a note into a protected folder or into a new top-level folder, the source with the same content comes back from HEAD; when no source matches, the cycle's deletions are held, so a moved note is never deleted for everyone. Held deletions survive restarts in `.git/orbit-sync/held-deletes.json` and end when the path is back, when HEAD no longer has it, or on a maintainer's device.
- **No folder split by letter case (0.1.0-dev.4).** New files are staged under the folder spelling Git already tracks, so a folder renamed only in case (`attachments/` → `Attachments/`) never becomes two folders in Git; a real second folder that differs only in case is not committed and is listed with the reason.
- **The guardrail fails closed (0.1.0-dev.4).** When Git cannot read `protection.json`, the last rules read in the session hold their paths, or every change waits when none was read. A file that cannot be restored is held and the cycle still pulls and pushes; a file that changed after its kept copy waits; a protected file that keeps coming back stays held until HEAD's version changes; an identical kept copy is not written twice; every refused new path leaves the index.
- **The hook stays out of merges (0.1.0-dev.4).** The managed pre-commit hook lets merges, cherry-picks and reverts through, reads file names NUL-separated (Chinese names, quotes and `*` are safe), and is removed when Orbit Sync hands the device back to Obsidian Git or is unloaded for good.
- **Quieter diagnostics (0.1.0-dev.4).** `catalog.json` merges like the other derived files, and Orbit Sync's diagnostics leave out the vault and home paths, the Git folder and e-mail addresses.

## 0.0.8 — 2026-10-29
Released with Orbit Collab 0.0.9. Round "Feature 3": the maintainer's appearance stays the team's, and members keep their own appearance changes on their devices.

- **Overrides never leave the device.** When Obsidian Git takes this device back, Orbit Sync is turned off or the device becomes a maintainer's, the team's appearance file returns first (a maintainer's device also drops the overrides). The device state is read before the first sync cycle captures anything, so the rest of `config-state.json` is kept and the note shows once.
- **Members keep their own appearance.** On a member's device a change to `.obsidian/appearance.json` (snippets, theme, accent, fonts, light or dark) is no longer undone: it stays on this device as appearance overrides, is never committed, and is laid over each new team appearance (no conflict copy when the team's version changes). The team settings' **Appearance** row shows what this device keeps; **Use the team's appearance** resets it. Maintainers' devices and older builds behave as before.

## 0.0.7 — 2026-10-29
Released with Orbit Collab 0.0.8. Front matter merges treat Notify's `orbit_notify_senders` as a set, like `Author`; the build also includes the shared translations.

## 0.0.6 — 2026-10-29
Released with Orbit Collab 0.0.7. The build includes the shared translations of Board's **Resolve discussion** and the license notice that names Orbit Labs; Sync itself did not change.

## 0.0.5 — 2026-10-29
Round "Feature 2": front matter merges keep real changes when a contribution is taken back.

- **Author.** The plugin's author is Orbit Labs; Obsidian's plugin list no longer says "Orbit Labs contributors".
- **Front matter merges keep real changes.** When one device takes a contribution back (Identity's net-change rule) while another device changed the same note, `updated` now merges to the later date, and a contributor who was taken back stays gone, also when the Author key went with them.
- **Store layout.** Conflict records go to the current store layout's conflicts folder, and the resolver lists both folders. Once the store has moved, files that older builds still write under `Agent/collaboration/` merge without conflict records.
- **The store move and older work.** When the store move meets work from the old layout, new files keep their place for tidying and deletions made before the move win, without conflict records. Account state from your other devices stays after the layout switches.

## 0.0.4 — 2026-10-27
Round "Feature 1": plugin updates that arrive through sync load while notes are open.

- **Fix:** Plugin updates that arrive through sync now load while notes are open. Before, Obsidian's own editable fields (a note's tab title, its inline title, the Properties editor and the find bar) counted as unsaved text, so updated plugins never reloaded and members kept running old builds until they restarted Obsidian. Unsaved text in plugin views, dialogs and comment composers still holds a reload back, now also a comment draft in a note's margin while the note is in editing view.
- **Fix:** A plugin whose view stays in front (for example the Board tab) now delays only its own reload; the other updated plugins load meanwhile.
- When updated plugins have waited more than 2 minutes, the status panel names them and says they load at the next pause or when Obsidian restarts.
- **No duplicate sync status.** While Orbit Sync syncs the device, Obsidian Git's status bar items (its last-commit check mark and branch) are hidden; they return when Orbit Sync stops, is turned off or hands the device back to Obsidian Git. Orbit Sync's item is now always the last Orbit item at the right end of the bar.

## 0.0.3 — 2026-10-26
Round 6 ("Bug Fix 3"): the editing pill lines up with the header, and simultaneous property changes merge.

- **Fix:** The "@member is editing" pill in a note's header now lines up with the header's buttons. It shows the member's alias, as the status bar does (the GitHub login is in its tooltip), and, in narrow panes, shrinks before the note title does, down to its dot.
- **Fix:** When two members change the same note's properties at the same time, for example both added to `Author` or both bumping `updated`, the changes now merge (contributors combined, the later date kept) instead of creating a sync conflict. `Agent`, `orbit_editors` and `sources` merge as lists too, and a property only the other side added keeps its place in the standard order.

## 0.0.2 — 2026-10-23
- **Editing sessions and presence:** commits name the live editing session per note and heading (`Orbit-Editing` trailers); other members see "@x 正在编辑「heading」" in the status bar and a pill on the open note. `api.presence(path)`.
- **Fewer conflicts without more latency:** notes in front that others are changing fetch every 3 s; `Agent/collaboration/index/**` and `members.json` merge silently (newer side); a conflict between two devices of one account says so.
- **New conflict card** (resolver, status panel and Notify through `api.renderConflict`): concise, from your side, differing words highlighted, **保留我的 · 用 @x 的 · 两者都保留**. Redesigned status panel.
- **Team settings apply live:** `onExternalSettingsChange()` is called directly after a shared-settings write; `api.teamSettings(id)` and the `orbit-sync:team-settings` event let plugins keep a member's view-option clicks in memory and mark shared controls.
- **Team layout:** the maintainer's sidebars become `tools/obsidian/layout.json` and apply on every desktop device at startup (a change during a session waits, with **立即应用** in the status panel and the command **Apply team layout**); your open tabs follow your account across devices, saved at most every 2 minutes. Presence also shows your own edits on another device.
- `status()` and `sync.status` report `teamLayoutPending` and `teamLayoutBlocked`; **Apply team layout** waits for a running sync and says why when it cannot apply.
- **Managed `.gitignore` block** on maintainer devices, so newly enabled plugins, themes and snippets are shared without wildcards.
- **Fix:** store seed files (README pages, `tasks.base`) created on two devices no longer produce conflict records (they inflated the conflict count and Notify's to-dos).
- **Fix:** new files in a new hidden top-level folder (such as an agent's `.local/` scratch folder) and new executables (`.exe`, `.dll`, `.msi`, `.dmg`, `.pkg`, `.so`, `.dylib`, `.app`) are no longer committed; they are listed under **Not synced** and left in place.

## 0.0.1 — 2026-10-22

First release of Orbit Sync: desktop Git sync that commits, merges simultaneous edits and pushes in one cycle, and shares the team's plugin settings.

### Round 4 (2026-10-22)

- **New plugin: Orbit Sync (R6).** One commit, fetch, merge and push cycle replaces Obsidian Git's automatic sync on desktop. Push races ("cannot lock ref", "fetch first") retry by fetching and merging again instead of showing an error popup.
- **Simultaneous edits merge.** Merges are computed in Git's object database and reach the files as a finished commit, so notes never show conflict markers. Different words of the same paragraph (Chinese included) both stay; front matter, lists, JSON and Canvas merge by structure; where both changed the same words, your text stays and a conflict record keeps the other version for the resolver and for Notify's to-dos.
- **Quiet status bar and panel**, **Pause sync** / **Resume sync** (also `.git/orbit-sync.pause` and `sync.*` agent requests), files that Windows cannot create or over 50 MB listed instead of committed.
- Wires the team settings sync (plugin settings, themes, snippets, enabled plugins and builds; see the README and [CONTRACT.md](../orbit-collab-core/CONTRACT.md#team-settings)).
- **Review fixes (2026-10-22).** One cycle per vault across engines and reloads, a private temporary index per merge and a check of every merge before it reaches the files (a race could previously commit a merge that dropped files); Git 2.38+ required, the working-tree fallback removed (older Git leaves the device to Obsidian Git); staged renames, deletions and files that vanish mid-cycle no longer block every cycle; the branch is re-checked before commit, merge and push; pause waits for the running cycle; refused commits (hooks) are reported; rename/delete, file/folder clashes, symbolic links, submodules, Git LFS pointers, number text in JSON and appends without a final newline are handled without losing a file; turning Orbit Sync off restores Obsidian Git's timers; errors are classified from Git's message lines only (a hook rejection is not retried); the byte-order mark is kept; logins keep the members file's spelling; stale `index.lock` gets a **Remove stale lock** action.
- **Second review fixes (2026-10-22).** A note renamed on one side and edited on the other (or a folder move plus a new file in the old folder) no longer stops a device at the merge check; uninstalling restores Obsidian Git's timers (values copied at unload); each device syncs one saved branch; files staged by hand pass the same checks, and a commit that adds a Windows-invalid name is not pushed; a held or skipped file that a pull changes is set aside as a conflict copy instead of blocking every pull; the takeover happens on any later successful cycle; deleting a file that the other side changed now writes a `deleted` record too; pausing while Obsidian Git syncs is refused; leftover merge indexes are cleaned; failing cycles are not restarted by typing; the fetch slider and Git program field no longer cancel each other's save.
