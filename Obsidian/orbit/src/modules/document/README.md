# File register (`document`)

English | [简体中文](README.zh-CN.md)

When a file’s sharing scope is known, the register gives the file a lasting key (`file:<10 base36>`). It stores that key in the corresponding [Orbit log](../../kernel/store/README.md), not in the note. This applies to Markdown notes, Canvas, PDF, pictures and other attachments.

## Contract

Declared in `Obsidian/orbit/src/contracts/document.ts`:

- `FileKey`: `Key<"file">` (assignable to `docmodel` and `task` without casts).
- `fileRegister`: eager contribution point exposing the synchronous in-memory `FileRegister` (`keyOf`, `about`, `canonical`, `keysOf`, `same`, `watch`).
- `ensureFile` (`document.ensure-key`): synchronous write operation composable via `with` (`tx.do(ensureFile, { path })`) so a comment, task, or anchor and the key of its note commit in one act.
- `getFile` (`document.get-key`): read operation for CLI, MCP, and agents returning one of `here`, `on-its-way`, `deleted`, or `unknown`.
- `updateRegister` (`document.update-register`): batches renames, folder moves, deletions, returns and duplicate-key merges separately for each log.
- `registeredFiles` (`document.files`, `shownAs: "path"`): store collection so `nameOf(fileKey)` automatically shows the current path.
- `registerChanged` (`document.changed`): signal emitted when mappings change.

## Behaviour

- Use `pagePrivacy(workspace, path)` before attaching records. Hidden paths and the vault’s `Orbit/` folder are unknown. A folder named `Private` (any case), `私有` or `私人` at any depth is private. Other files, including archives, are shared in a solo workspace. In a team they are unknown until classified. Unknown paths get no key.
- A shared file moving into a private folder leaves its old key behind as gone. Only the new private record names the new path. A move out of a private folder never publishes a key or copies private text. Create a new shared record only after an explicit decision.

- Keys are allocated on first need without writing to vault files. When the vault is available, a missing path or folder cannot get a key.
- Agents can ask for keys, but cannot report moves, deletions, merges or device snapshots. Each batch uses the paths before the batch, including swaps. The next batch waits for the previous write.
- Edits update the device snapshot in memory. It is saved after two quiet seconds or when Obsidian sends `leaving`.
- Live renames and folder moves from Obsidian, external tools, or Orbit modules are recorded in one act; renames arriving from another device (`origin.is === "carrier"`) are never written a second time.
- On startup, a missing file and a changed size or modification time both trigger a search for a move. A unique match can be at an occupied path, including a swap. With no other match an in-place edit keeps its key. Orbit reads no note contents.
- An inferred absence (`missingAt`) applies only to the path checked. A concurrent move takes precedence. If the file is back, Orbit restores it without restarting. An explicit deletion is not reversed just because another device still has its copy.
- Files synced from other devices that have not reached this device yet report `on-its-way` rather than `deleted`.
- When two offline devices in the same log assign different keys to the same file, both keys stay valid forever, resolve to the same canonical key and current path, and follow subsequent renames, deletions, and restores together.
- Both Unicode spellings of a name share one index entry. Only keys originally given at that path can be joined by name. If two different files move to the same path, both keys wait for clarification and Orbit refuses to assign another.
- When a deleted file comes back to its former path, it regains its old key.

## Rare cases and boundaries

- **Independent keys before a rename**: a carrier move can connect the key at the source with the key at the destination. Without a move or other evidence the keys stay separate. Compare saved references with `same`, not by hashing the current canonical key.
- **Offline move combined with edits or identical metadata**: if a file is both moved and edited while Orbit is closed (outside a clear multi-file folder move), or two moved files share identical `bytes` and `changed` timestamps, the register treats them conservatively as `deleted` and new rather than guessing.
- **Simultaneous conflicting renames of the same file**: if two offline devices rename the same keyed file to two different paths, the store's deterministic stamp order picks the winning path in `document.files`, matching the carrier's conflict resolution.
- **Files and log arrive apart**: a carrier move is remembered on this device, not replayed into the shared log. Until its record arrives, the old key reports `on-its-way`, including after a restart. A new file at the old path gets a separate key. If the log arrived first and the original file still stands there, Orbit refuses a new attachment until the file moves. Moving onto another registered file never joins their keys just because the destination is occupied. If a peer never sends the record, the old key can remain pending. In a swap the log can arrive first instead; neither key points at the other file while the original files are still in place.
