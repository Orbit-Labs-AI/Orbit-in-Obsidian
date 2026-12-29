# File register (`document`)

English | [简体中文](README.zh-CN.md)

When a file’s sharing scope is known, the register gives the file a lasting key (`file:<10 base36>`). It stores that key in the corresponding [Orbit log](../../kernel/store/README.md), not in the note. This applies to Markdown notes, Canvas, PDF, pictures and other attachments.

Vault lookups treat forward and backward slashes alike and collapse repeated separators. A write still rejects an empty path component, and a privacy check treats an ambiguous path as unknown. Note titles omit the final `.md` regardless of case.

## Contract

Declared in `Obsidian/orbit/src/contracts/document.ts`:

- `document.check-name` previews a title in an existing folder or beside a note. `document.create` applies the same checks and never overwrites a file, including names that differ only by case or Unicode form. Retry with the same `key` and input. Use the returned `version` with `docmodel.patch`; in a team, `missed` lists co-authors who could not be added.
- `FileKey`: `Key<"file">` (assignable to `docmodel` and `task` without casts).
- `fileRegister`: eager contribution point exposing the synchronous in-memory `FileRegister` (`keyOf`, `about`, `canonical`, `keysOf`, `same`, `watch`).
- `ensureFile` (`document.ensure-key`): synchronous write operation composable via `with` (`tx.do(ensureFile, { path })`) so a comment, task, or anchor and the key of its note commit in one act.
- `getFile` (`document.get-key`): read operation for CLI, MCP, and agents returning `here` (including `archived` via `lifecycle.archive-folder`), `on-its-way`, `deleted` (including `at` and `by` from the register or `lifecycle.moves`/`lifecycle.outcomes`), or `unknown`.
- `noteScope` (`document.scope`): eager contribution point exposing `NoteScope` (`why`, `watch`) as the single answer to whether Orbit reads a note, covering hidden folders, the configured archive folder, Orbit's excluded and watched folders, the `Orbit-Ob/` and legacy `Orbit/` store folder, and Obsidian's own excluded files (`vaultIgnores`).
- `checkNote` (`document.check`): read operation explaining whether Orbit reads a note and, if not, why and which setting decides it.
- `watchedFolders` (`document.watched-folders`) and `excludedFolders` (`document.excluded-folders`): advanced folder scope settings under Files; unusable values are refused at write time and never block the workspace.
- `updateRegister` (`document.update-register`): batches renames, folder moves, deletions, returns and duplicate-key merges separately for each log.
- `registeredFiles` (`document.files`, `shownAs: "path"`): store collection so `nameOf(fileKey)` automatically shows the current path.
- `registerChanged` (`document.changed`): signal emitted when mappings change. A module that starts later can call `startupMoves(eye)` on the register to see the confirmed moves of shared files still visible to that caller.

## New note

Run **New note** or choose it from a file or folder menu. The preview shows the destination as you type. Choose an existing folder, add co-authors if you work in a team, and press Enter to create and open the note. Escape keeps the draft on this device, even after restarting Obsidian.

With seven shared properties and **Auto-record note authors** off, check **Credit me on this note only** to be listed as this note’s author, owner and reviewer. The box starts unchecked and is not saved with the draft. Only a person creating a note in the window can request this (`creditMe: true`); agents, note buttons and automatic actions cannot. The team setting stays off.

A fresh note has a short-lived creation proof (`document.birth`). Orbit issues it for a successful first `document.create` or a blank Markdown file returned by Obsidian’s own new-note action. A vault file event alone is never enough. The proof expires when the credit call ends and stops applying if the file, scope, or settings change. The property module owns the write and must compare the original text again. Templates, imported people, drawings, private or excluded notes and archived folders are left alone.

In a team, **Auto-record note authors** and **Properties of shared notes** control initial credit. With seven fields, the creator owns the note; an agent can be an author, never its owner. Four fields keep dates, agents and kinds only. In solo, **Properties of notes** offers four fields or none. The former `document.author`, `document.authors` and `document.reviewers` requests use `property.update-people`; `document.owner` uses `property.hand-over`. Both operations are team-only.

## Behaviour

- Inside an operation, pass its `eye` to the register, for example `register.about(key, eye)`, `register.keyOf(path, eye)` and `register.keysOf(path, eye)`. Every lookup requires a caller. For the owner’s own window or watcher, pass the owner’s view explicitly. A lookup never changes the index.
- Ask `register.privacy(path, eye)` before attaching records. The register uses the [sync guard](../guard/README.md), including Git exclusions and the team’s choice of an additional private folder. In a team, choosing none allows ordinary pages to get shared keys. Leaving the choice undecided does not. Hidden paths and the vault’s `Orbit-Ob/` and legacy `Orbit/` folder cannot get keys. If either end of a move is unknown, the register remembers it on the device and checks again when the rules change.
- A file can have both private and shared keys. Use `ensureFile` before writing and read all the keys in `keysOf(path, eye)` or `about(key, eye).keys`. For the owner the current write key comes first. Even an old key resolves to the current path, and `about(key, eye).private` reports whether the path is private. Existing comments keep their original keys and stay in their original logs.
- Only private records link the keys. When a file moves into a private folder, the shared log records only that the file is gone. A folder move registers the new private paths in one batch. At startup or when a folder becomes private, Orbit adds private keys in batches for previously shared files present on this device. It does not rewrite the shared log or create private keys for absent files, such as a colleague’s copy that never reached this device. A shared reader cannot follow the private link.
- If the first lookup starts the register, `document.get-key` can already show the person on this device that a private file is present. Until the private key is ready, a private run has the same access as its owner. Shared answers and colleagues get no path for that old key. `about` returns `unknown` during registration. A private path is checked before any file lookup, including in a preview. Always use `ensureFile` for the write key.
- Moving out does not publish a private key or copy private text. A file returning to its old shared path regains its shared key immediately. At a new shared path, create a shared key only when needed. The private record then remembers that key, so the owner’s private comments follow later renames by colleagues too.

- Keys are allocated on first need without writing to vault files. When the vault is available, a missing path or folder cannot get a key.
- Agents can ask for keys, but cannot report moves, deletions, merges or device snapshots. Each batch uses the paths before the batch, including swaps. The next batch waits for the previous write.
- Edits update the device snapshot in memory. It is saved after two quiet seconds or when Obsidian sends `leaving`.
- Live renames and folder moves from Obsidian, external tools, or Orbit modules are recorded in one act; renames arriving from another device (`origin.is === "carrier"`) are never written a second time.
- For a Git rename, [Pages](../../platform/pages/README.md) moves the original file in Obsidian before applying any text that came with it. The tab, cursor and undo history follow the file. A move waits during composition or when the destination is taken. Swaps and case-only changes use a free temporary name.
- On startup, a missing file and a changed size or modification time both trigger a search for a move. A unique match can be at an occupied path, including a swap. With no other match an in-place edit keeps its key. Orbit reads no note contents.
- An inferred absence (`missingAt`) applies only to the path checked. A concurrent move takes precedence. If the file is back, Orbit restores it without restarting. A running device does not reverse an explicit deletion merely because its copy has not gone yet. At startup a file still at that path counts as a return.
- Files synced from other devices that have not reached this device yet report `on-its-way` rather than `deleted`.
- When two offline devices in the same log assign different keys to the same file, both keys stay valid forever, resolve to the same canonical key and current path, and follow subsequent renames, deletions, and restores together.
- Both Unicode spellings of a name share one index entry. If two different files move to the same path, their keys stay separate. New comments use the key whose file is present, with the older key breaking a tie. The other key reports `on-its-way`.
- If you comment before a rename reaches the log, the key assigned at the destination can join the moving key once the log explains the inferred absence. Both keys stay valid.
- When a deleted file comes back to its former path, it regains its old key.

## Rare cases and boundaries

- Independent keys before a rename: a carrier move can connect the key at the source with the key at the destination. Without a move or other evidence the keys stay separate. Compare saved references with `same`, not by hashing the current canonical key.
- Offline move combined with edits or identical metadata: if a file is both moved and edited while Orbit is closed (outside a clear multi-file folder move), or two moved files share identical `bytes` and `changed` timestamps, the register treats them conservatively as `deleted` and new rather than guessing.
- Simultaneous conflicting renames of the same file: if two offline devices rename the same keyed file to two different paths, the store's deterministic stamp order picks the winning path in `document.files`, matching the carrier's conflict resolution.
- Files and log arrive apart: a carrier move is remembered on this device. The key can wait for its record without blocking comments. A return ends the wait. If the next start finds no destination, Orbit treats the absence as inferred. An unverified edit at the old path cannot prove the file stayed there, even after a restart.
- Copies that preserve modification time: if you make a copy while Orbit is closed and then edit the original, the copy may be the only match for the previous size and time, so comments can follow it.
