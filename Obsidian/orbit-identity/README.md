---
added: 2026-10-20
updated: 2026-12-23
---

# Orbit Identity

English | [简体中文](README.zh-CN.md)

> Archived — Superseded by [`Obsidian/orbit/`](../orbit/README.md) (0.1.0-dev.24).
> This retired multi-plugin package is kept for historical reference only. Active documentation: [Obsidian/orbit/README.md](../orbit/README.md), the documentation wiki `docs/wiki/`, and the [documentation index](../../docs/README.md).

Orbit Identity tells a vault who its member is: it takes the GitHub login from the vault's Git settings, without a sign-in and without the network. It keeps the members' cards and folders, notes at the top of each page who wrote it and who is in charge, and knows who may edit it. It also reads and writes the shared records of the team: the journal, the tasks in the notes, page reviews, and what an archived page takes with it.

It is one of the 10 plugins of Orbit in Obsidian Team. The Board, Orbit Comments, Orbit Decisions and Orbit Notify do not work without it.

## Where to look

- [Guide for members](../../docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/pages.md): your name, the properties of a page, who is in charge, restricting a page, text width, commands and settings.
- [Contract on people and pages](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/people-and-pages.md): members, properties, a page's shared record, the API for other plugins.
- Contracts on the [store](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/store.md) and the [journal](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/journal.md), which this plugin runs.
- [Changelog](CHANGELOG.md).

The plugin is in `src/`. Members, tasks, reviews and the archive are in [Orbit Collab Core](../orbit-collab-core/README.md); the rules for properties and records, without a user interface, are in `collab/` of [Orbit Core](../orbit-core/README.md).

## Build, test, install

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-identity
bash Obsidian/orbit-identity/install.sh "/path/to/your vault"
```

The installer copies `main.js`, `manifest.json` and `styles.css`. Enable the plugin in Obsidian afterwards.
