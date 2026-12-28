# File register (`document`)

English | [简体中文](README.zh-CN.md)

The file register gives every vault file (Markdown notes, Canvas, PDF, pictures, and other attachments) an opaque ten-character lasting key (`file:<10 base36>`) stored in Orbit's shared log rather than written into the note.

## Contract

Declared in `Obsidian/orbit/src/contracts/document.ts`:

- `FileKey`: `Key<"file">` (assignable to `docmodel` and `task` without casts).
- `fileRegister`: eager contribution point exposing the synchronous in-memory `FileRegister` (`keyOf`, `about`, `canonical`, `keysOf`, `same`, `watch`).
- `ensureFile` (`document.ensure-key`): synchronous write operation composable via `with` (`tx.do(ensureFile, { path })`) so a comment, task, or anchor and the key of its note commit in one act.
- `getFile` (`document.get-key`): read operation for CLI, MCP, and agents returning one of `here`, `on-its-way`, `deleted`, or `unknown`.
- `updateRegister` (`document.update-register`): batches renames, folder moves, deletions, returns, and duplicate-key merges into one act.
- `registeredFiles` (`document.files`, `shownAs: "path"`): shared store collection so `nameOf(fileKey)` automatically shows the current path.
- `registerChanged` (`document.changed`): signal emitted when mappings change.

## Behaviour

- Keys are allocated on first need without writing to vault files. When the vault is available, a missing path or folder cannot get a key.
- Agents can ask for keys, but cannot report moves, deletions, merges or device snapshots. Each batch uses the paths before the batch, including swaps. The next batch waits for the previous write.
- Edits update the device snapshot in memory. It is saved after two quiet seconds or when Obsidian sends `leaving`.
- Live renames and folder moves from Obsidian, external tools, or Orbit modules are recorded in one act; renames arriving from another device (`origin.is === "carrier"`) are never written a second time.
- On startup, a missing file and a changed size or modification time both trigger a search for a move. A unique match can be at an occupied path, including a swap. With no other match an in-place edit keeps its key. Orbit reads no note contents.
- An inferred absence (`missingAt`) applies only to the path checked. A concurrent move takes precedence. If the file is back, Orbit restores it without restarting. A running device does not reverse an explicit deletion merely because its copy has not gone yet. At startup a file still at that path counts as a return.
- Files synced from other devices that have not reached this device yet report `on-its-way` rather than `deleted`.
- When two offline devices assign different keys to the same file, both keys stay valid forever, resolve to the same canonical key and current path, and follow subsequent renames, deletions, and restores together.
- Both Unicode spellings of a name share one index entry. If two different files move to the same path, their keys stay separate. New comments use the key whose file is present, with the older key breaking a tie. The other key reports `on-its-way`.
- If you comment before a rename reaches the log, the key assigned at the destination can join the moving key once the log explains the inferred absence. Both keys stay valid.
- When a deleted file comes back to its former path, it regains its old key.

## Rare cases and boundaries

- **Independent keys before a rename**: a carrier move can connect the key at the source with the key at the destination. Without a move or other evidence the keys stay separate. Compare saved references with `same`, not by hashing the current canonical key.
- **Offline move combined with edits or identical metadata**: if a file is both moved and edited while Orbit is closed (outside a clear multi-file folder move), or two moved files share identical `bytes` and `changed` timestamps, the register treats them conservatively as `deleted` and new rather than guessing.
- **Simultaneous conflicting renames of the same file**: if two offline devices rename the same keyed file to two different paths, the store's deterministic stamp order picks the winning path in `document.files`, matching the carrier's conflict resolution.
- **Files and log arrive apart**: a carrier move is remembered on this device. The key can wait for its record without blocking comments. A return ends the wait. If the next start finds no destination, Orbit treats the absence as inferred. An unverified edit at the old path cannot prove the file stayed there, even after a restart.
- **Copies that preserve modification time**: if you make a copy while Orbit is closed and then edit the original, the copy may be the only match for the previous size and time, so comments can follow it.
