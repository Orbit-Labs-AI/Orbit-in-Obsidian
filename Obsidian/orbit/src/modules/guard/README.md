# Sync protection

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This guide was written by an agent and awaits human review.

## What stays here

Git sync and Git backup must ask the [guard](../../contracts/guard.ts) before sending files. Folders named `private` (any case), `私有` or `私人` at any depth stay private, including `Orbit/private/`. Git exclusions apply even to tracked files. If a file was shared before, ask a maintainer to remove the remote copy and check its history. Holding new edits does not remove old copies.

A maintainer sets **Additional private folder** with `config.update`: `{"for":"team","set":{"guard.private-folder":""}}`. Use one folder name instead of the empty string to protect it at every depth. The empty string confirms there is no extra name. Until the team explicitly sets a value, Orbit can receive changes but sends nothing. Conflicting names both stay private. Importers must leave an unreadable setting unset.

Obsidian Sync does not ask Orbit. Exclude the private folders in Obsidian Sync itself, even if Git also backs up the vault.

## Review deletions

More than 100 missing files, or one unexplained deletion from the shared store, pauses deletions in that direction. Other edits continue. Set **Deletion limit** (`guard.deletion-limit`) between 0 and 100. A personal value can lower the team limit but cannot raise it.

Read `guard.status` to see the setup action and pending batches. Each batch lists the direction, first detection time, reason and up to 100 files, with the source device if known. Increase `offset` by 100 for each further page. In the window, a person can call `guard.deletions` with the reviewed `batch` and `action` set to `confirm` or `restore`. Restore asks Git to copy the surviving version back. The decision applies on the next check only, to those versions only. An agent cannot approve a batch. After a restart the carrier must check again.

## Carrier contract

Use the guard module’s `transferGuard` contribution. Call `going` and `coming` with the entire proposed change in each direction, even if empty. Check Git ignores without consulting the index. Supply the surviving version for deletions and mark a record `byOrbit` only for the exact version that Orbit removed. Leave each returned path alone; `restore` reverses the transfer for that path. Check again on `deletionDecided`. No guard means no transfer.
