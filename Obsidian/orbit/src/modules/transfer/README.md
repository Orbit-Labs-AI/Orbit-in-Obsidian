# Legacy plugin takeover (`transfer`)

English | [简体中文](README.zh-CN.md)

The `transfer` module detects legacy Team (ten plugins) and Personal (eight plugins) Orbit installations, disables them in a safe write-ahead journaled order, carries over settings, device state, and hotkeys without deleting any legacy files, and supports full handback at any time.

## Contract

Declared in `Obsidian/orbit/src/contracts/transfer.ts`:

- `transferHost` (`transfer.host`): host adapter service bridging Obsidian plugin management, atomic file writes, `localStorage`, SHA-256 digests, sync handoff gating, and the named `migrateRecords` hook (`core-migration`).
- `transferState` (`transfer.state`, device collection): mirrors the on-disk handoff journal summary (`phase`, `edition`, `storeStatus`, `takenPlugins`, `missingFields`, `updatedAt`).
- `inspect` (`transfer.inspect`): read-only discovery, busy check, hotkey preview, surface inventory, `0.0.1` preflight, and `#3475` schema readiness report.
- `open` (`transfer.open`): opens the bilingual `transfer.dialog` preview and control surface from the command palette.
- `takeover` (`transfer.takeover`, person-only): runs the write-ahead journaled takeover sequence.
- `handback` (`transfer.handback`, person-only): stops Orbit sync, restores legacy hotkeys and plugin list (preserving third-party changes made since takeover), unloads Orbit first so shared view types are released, and re-enables legacy plugins in boot order.
- `recover` (`transfer.recover`, person-only): resumes or rolls back an interrupted takeover using recorded before/after SHA-256 file digests.

## Behaviour and invariants

- **Shutdown order**: consumer/leaf plugins first, `orbit-identity` (and `orbit-personal`) strictly before `orbit-sync` (so `orbit-identity.bootstrapSync()` cannot re-enable `orbit-sync`), and `orbit-sync` strictly last while re-suppressing `obsidian-git` timers after `orbit-sync.onunload()`.
- **Zero-overlap sync**: Orbit sync activates only after `orbit-sync` is unloaded; on handback or rollback, Orbit sync stops before `orbit-sync` starts.
- **View-type release on handback**: `orbit` unloads itself via deferred post-operation continuation before re-enabling legacy plugins so dev.23 `orbit-board` can register view type `orbit-board` without colliding.
- **Complete command map**: all 113 edition commands (65 Team, 48 Personal; 91 distinct full `<plugin>:<command>` IDs) are mapped statically, preserving removed defaults (`[]`), reporting merge/target/chord conflicts, and naming untranslatable commands in English and Chinese.
- **Readiness gate (#3475)**: full takeover stays in preview until `task.passages`, `task.repetition`, `project.folders`, `project.repositories`, and `project.branches` exist; a store never counts as done while unmapped values remain.
