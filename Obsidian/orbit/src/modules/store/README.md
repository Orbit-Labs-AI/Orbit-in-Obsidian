# Store module

English | [简体中文](README.zh-CN.md)

The `store` module surfaces the health, capacity, layout and collection catalog of the unified `Orbit-Ob/` store without modifying `src/kernel/` or `src/platform/`.

On the first upgrade, Orbit copies recognized records to `Orbit-Ob/` and verifies the copies. Originals stay in `Orbit/` as backups. Other notes are untouched. If the destination contains different content, Orbit keeps both versions and tells you where to look. Team Git excludes both `Orbit-Ob/private/` and the old `Orbit/private/`.

## Operations

- `store.status` (`store.held-records`, `store.capacity-limits`): reports quarantined unreadable records (`aside`), waiting causal gaps (`missing`), carrier-blocked files (`held`), active log byte capacity with early warnings at 75% (while keeping decision closing and thread resolution allowed), and unopened collections. Private file names and contents are never exposed, and solo vaults never mention teammates or maintainers.
- `store.catalog` (`store.catalog`): returns the live collection catalog generated from declared module contracts.
- `store.layout` (`store.layout-status`, `store.collection-readiness`): reports the active `Orbit-Ob/` unified layout, workspace mode, detected legacy folders and per-collection readiness.
- `store.ensure-readme` (`store.readme`): creates an explanatory bilingual `Orbit-Ob/README.md` without overwriting an existing file.

## Interface

- Contributes `store.state` on the Maintenance settings page and opens the `store.diagnostics` dialog using design-system components only.
