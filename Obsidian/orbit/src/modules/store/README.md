# Store module

English | [简体中文](README.zh-CN.md)

The `store` module surfaces the health, capacity, layout and collection catalog of the unified `Orbit/` store, and coordinates permanent erasure of private and shared records, scheduled undo-window erasures, local copy scrubbing and erasure progress.

## Operations

- `store.status` (`store.held-records`, `store.capacity-limits`): reports quarantined unreadable records (`aside`), waiting causal gaps (`missing`), carrier-blocked files (`held`), active log byte capacity with early warnings at 75% (while keeping decision closing and thread resolution allowed), and unopened collections. Private file names and contents are never exposed, and solo vaults never mention teammates or maintainers.
- `store.catalog` (`store.catalog`): returns the live collection catalog generated from declared module contracts.
- `store.layout` (`store.layout-status`, `store.collection-readiness`): reports the active `Orbit/` unified layout, workspace mode, detected legacy folders and per-collection readiness.
- `store.ensure-readme` (`store.readme`): creates an explanatory bilingual `Orbit/README.md` without overwriting an existing file.
- `store.erase-preview` (`store.erase-dialog`): lists reviewed private or shared targets, dependent records from `store.erase-dependents`, exclusive attachments, local copy counts and applicable unreachable limits.
- `store.erase` (`store.erase-private`): requires a direct person press in the window; commits a private erase act, scrubs local images and request receipts, rewrites this device’s own log files group by group while keeping untouched Ed25519 seals intact, removes unreferenced private attachments, and runs `store.erase-copies` scrubbers. A verified local-only replacement retires its original immediately. Each device retries pending local cleanup on startup and wake, including erasures received while closed.
- `store.erase` (`store.erase-shared`): only the author or a verified maintainer may erase a shared task, comment or thread. Each device verifies the signed erase and rewrites only its own files. Git must deliver both the signed erase and the replacement before the original can be removed. Existing Git history stays intact.
- `store.schedule-erase` and `store.cancel-erase` (`store.erase-private`): queue and cancel device-local `store.pending-erases` tickets through the scheduler and wake alarms; undoing a soft-delete, editing a target or adding an unreviewed dependent cancels the ticket. Both immediate and scheduled erasure require a fresh preview if new dependents appear.
- `store.erase-status` (`store.erase-status`): reports erased record counts, pending own log removals awaiting carrier confirmation, offline devices that have not yet rewritten their files, detected restored backups and scheduled erasures.

## Interface

- Contributes `store.state` on the Maintenance settings page and opens the `store.diagnostics` dialog using design-system components only.
