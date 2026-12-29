# Sync protection

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This guide was written by an agent and awaits human review.

## What stays here

Git sync and backup check files in both directions. Folders named `private` (any case), `私有` or `私人` at any depth stay private, including `Orbit/private/`. Git exclusions apply even to tracked files. If a file was shared before, remove the remote copy and check its history. Stopping transfers does not remove old copies.

In **Sync and backup**, a maintainer can choose **No additional private folders** or enter one name in **Additional private folder**. Matching folders stay private at every depth. **Use default** returns to **not decided** and pauses uploads. A new member can receive changes while waiting. Git automatically checks again when the team’s choice arrives.

To set the team value with `config.update`, pass `{"for":"team","set":{"guard.private-folder":""}}`. An empty string confirms none. Use a name to add a folder or `null` to reset. A trailing slash from dev.23 is accepted. Leave an unreadable import unset. Personal and device settings can add names but cannot remove protection from another layer. All names in a conflict stay private until it is resolved.

Obsidian Sync does not ask Orbit. Exclude private folders in Obsidian Sync itself, even if Git also backs up the vault.

## Review deletions

More than 100 missing files in ten minutes, even in smaller batches, pauses deletions in that direction. One unexplained loss of a shared record also pauses deletions. Other edits continue. Set **Deletion limit** (`guard.deletion-limit`) between 0 and 100. The lowest applicable limit wins.

Orbit announces new holds once. Read `guard.status` for `setup`, the list of `held` files and the `waiting` deletion reviews. Each hold gives the path, direction, first detection time, reason, who can act and what to do. A deletion names its source device only when known. Increase `offset` by 100 for each further page per direction.

Only a person in the window can call `guard.deletions` with the reviewed `batch` and `action` set to `confirm` or `restore`. Restore asks Git to copy the surviving version back. A decision covers exact retries until delivery. It expires if the paths, versions, source devices, direction or policy change, or the session ends. An agent cannot approve a batch.

## Carrier contract

Use the [guard](../../contracts/guard.ts) module’s `transferGuard` contribution. No guard means no transfer. Ask `privacy(path)` before exposing a path or its contents in a shared record, message or clash. Only `shared` is permission. This query does not change a review.

Call `going` and `coming` with the entire proposed change in each direction, even if empty. Check Git ignores without consulting the index. Pass `ignored: null` on a refused check, a warning on stderr or unreadable rules, including nested `.gitignore` files and `.git/info/exclude`. Install the current lookup with `ignoresChanged`; replace it when rules change and detach it when Git stops. Check again on `policyChanged` and `deletionDecided`. Discard a transfer plan if `generation` changes.

Supply the surviving version for each deletion and the source device when known. For `Orbit/log/`, pass `LogPieces` with the exact removed blobs and the surviving blobs already on the destination, keyed by full path. The store checks each act against intact pieces from that device. A `byOrbit` flag is not proof of compaction. Leave held paths alone; `restore` reverses their transfer. Call `delivered(direction)` only after all approved changes arrive.
