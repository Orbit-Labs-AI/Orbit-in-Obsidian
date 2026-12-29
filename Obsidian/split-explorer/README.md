---
added: 2026-10-17
updated: 2026-12-23
---

# Orbit Split View

English | [简体中文](README.zh-CN.md)

> Archived — Superseded by [`Obsidian/orbit/`](../orbit/README.md) (0.1.0-dev.24).
> This retired multi-plugin package is kept for historical reference only. Active documentation: [Obsidian/orbit/README.md](../orbit/README.md), the documentation wiki `docs/wiki/`, and the [documentation index](../../docs/README.md).

Orbit Split View divides Obsidian's file list into panes: files for people above, files for agents and plugins below. It moves and archives files together with their links, checks each person's rights before it changes anything, and keeps a history that the whole team can use to undo a change.

It is one of the 10 plugins of Orbit in Obsidian Team. In a vault that is no team vault it also works alone.

## Where to look

- [Guide for members](../../docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/files.md): find, move, undo, archive, bring back.
- [Contract](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/split-view.md): sections, moves, rights, the shared history and Undo.
- [Changelog](CHANGELOG.md).

What belongs to the Team edition alone, such as the maintainers, the rights and the pages to review, is in `src/`. The lists, rules, moves and the history are in `split-explorer/` of [Orbit Core](../orbit-core/README.md), which the Personal edition uses too.

## Sharing through Git

The rules in `.split-explorer` and the history are files of the vault, so Git brings them to everybody. Settings marked **Team** come from the maintainers through Orbit Sync. The heights of the panes and the folders that they show stay on the device.

## Build, test, install

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs split-explorer
bash Obsidian/split-explorer/install.sh "/path/to/your vault"
```

Close Obsidian before you install. The installer copies `main.js`, `manifest.json` and `styles.css`. Enable the plugin in Obsidian afterwards.
