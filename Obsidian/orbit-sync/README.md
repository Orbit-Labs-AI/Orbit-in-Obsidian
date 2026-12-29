---
added: 2026-10-22
updated: 2026-12-23
---

# Orbit Sync

English | [简体中文](README.zh-CN.md)

> Archived — Superseded by [`Obsidian/orbit/`](../orbit/README.md) (0.1.0-dev.24).
> This retired multi-plugin package is kept for historical reference only. Active documentation: [Obsidian/orbit/README.md](../orbit/README.md), the documentation wiki `docs/wiki/`, and the [documentation index](../../docs/README.md).

Orbit Sync keeps a vault the same on several computers through Git. It commits, fetches, merges and pushes every few seconds, joins what two people write in one note, and asks when it cannot decide. In a team vault it also brings the maintainers' settings, plugins and sidebars to every device, and keeps back what a member may not change.

It is one of the 10 plugins of Orbit in Obsidian Team. In a vault that is no team vault it also works alone. It needs a desktop computer and Git 2.38 or newer.

## Where to look

- [Guide for members](../../docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/sync.md): the sync status, conflicts, files that do not sync, pauses, commands and settings.
- [Guide for maintainers](../../docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/maintainers.md): shared settings, protected files, releases, signatures.
- Contracts: [Sync](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/sync.md) and [Team files](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/team-files.md).
- [Changelog](CHANGELOG.md).

The plugin is in `src/`: `engine.js` runs the cycle, `merge.js` joins two versions of a file, `open-notes.js` looks after open notes and canvases, and `config-sync.js` after the team's files.

## Build, test, install

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-sync
bash Obsidian/orbit-sync/install.sh "/path/to/your vault"
```

The installer copies `main.js`, `manifest.json` and `styles.css`. Enable the plugin in Obsidian afterwards.
