# Store module

English | [简体中文](README.zh-CN.md)

The `store` module surfaces the health, capacity, layout and collection catalog of the unified `Orbit-Ob/` store, and coordinates permanent erasure of private and shared records, scheduled undo-window erasures, local copy scrubbing and erasure progress.

On the first upgrade, Orbit copies recognized records to `Orbit-Ob/` and verifies the copies. Originals stay in `Orbit/` as backups. Other notes are untouched. If the destination contains different content, Orbit keeps both versions and tells you where to look. In a team or Git vault, Orbit waits to copy private files until Git confirms that `Orbit-Ob/private/` and the old `Orbit/private/` are ignored, untracked and absent from history. When the check is unavailable, reload Orbit on a computer after checking the exclusions. Retrying does not replace a guide or task page that has since been regenerated. Each verified migration batch writes a content-addressed receipt under `Orbit-Ob/migration/orbit-ob/` for copied shared entries and under `Orbit-Ob/private/migration/orbit-ob/` for copied private entries (gated by private-folder exclusion). Receipts list only verified copied paths in their own scope—never private paths, collisions or warnings in shared receipts—so concurrent offline migrations do not clash, devices that upgrade later still migrate their own unreceipted records, and logs deleted or compacted after copying are not brought back from `Orbit/` while regenerated pages are not reported as conflicts.

If a log is damaged, Orbit reports it, keeps the original and copies the log when it contains verified records. Only complete, verified groups are read. When none can be verified, restore a readable copy and reload Orbit to retry.

## Operations

- `store.status` (`store.held-records`, `store.capacity-limits`): reports quarantined unreadable records (`aside`), waiting causal gaps (`missing`), carrier-blocked files (`held`), active log byte capacity with early warnings at 75% (while keeping decision closing and thread resolution allowed), and unopened collections. Private file names and contents are never exposed, and solo vaults never mention teammates or maintainers.
- `store.catalog` (`store.catalog`): returns the live collection catalog generated from declared module contracts.
- `store.layout` (`store.layout-status`, `store.collection-readiness`): reports the active `Orbit-Ob/` unified layout, workspace mode, detected legacy folders and per-collection readiness.
- `store.ensure-readme` (`store.readme`): creates an explanatory bilingual `Orbit-Ob/README.md` without overwriting an existing file.
- `store.erase-preview` (`store.erase-dialog`): lists reviewed private or shared targets, dependent records from `store.erase-dependents`, exclusive attachments, local copy counts and applicable unreachable limits.
- `store.open-erase` (`store.erase-dialog`): opens the shared Confirm dialog for one item from the More menu or a chat row after previewing it with the same checks; it writes nothing until a person presses Erase for good, and only a person in the window may call it.
- `store.erase` (`store.erase-private`): requires a direct person press in the window; commits a private erase act, scrubs local images and request receipts, rewrites this device’s own log files group by group while keeping untouched Ed25519 seals intact, removes unreferenced private attachments, and runs `store.erase-copies` scrubbers. A verified local-only replacement retires its original immediately. Each device retries pending local cleanup on startup and wake, including erasures received while closed.
- `store.erase` (`store.erase-shared`): only the author or a verified maintainer may erase a shared task, comment or thread. Each device verifies the signed erase and rewrites only its own files. Git must deliver both the signed erase and the replacement before the original can be removed. Existing Git history stays intact.
- `store.schedule-erase` and `store.cancel-erase` (`store.erase-private`): queue and cancel device-local `store.pending-erases` tickets through the scheduler and wake alarms; undoing a soft-delete, editing a target or adding an unreviewed dependent cancels the ticket. Both immediate and scheduled erasure require a fresh preview if new dependents appear.
- `store.erase-status` (`store.erase-status`): reports erased record counts, pending own log removals awaiting carrier confirmation, offline devices that have not yet rewritten their files, detected restored backups and scheduled erasures.

## Interface

- Contributes `store.state` on the Maintenance settings page and opens the `store.diagnostics` dialog using design-system components only.
- Contributes `store.erase-menu` as the last entry apart from Delete in the More menu of every erasable item, and before Delete on a chat row; it is offered only when the record kind can be erased and the person may erase it, and never to an agent.
- Shows one line from `store.erase-status` on the store page while another device has not followed an erasure, naming the device, the kind of log and since when.
