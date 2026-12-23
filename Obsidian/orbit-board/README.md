---
added: 2026-10-20
updated: 2026-12-23
---

# Orbit Board

English | [简体中文](README.zh-CN.md)

Orbit Board lists the tasks that stand in the notes of a vault, and changes them there: as a list, a table, a board with columns or a whiteboard. Beside the tasks it shows the team's mentions, page reviews, votes, discussions and notices. It keeps no tasks of its own.

It is one of the 10 plugins of Orbit in Obsidian Team. It needs Orbit Identity, which reads and writes the notes. Orbit Decisions opens the votes, Orbit Comments the discussions, and Orbit Notify brings the notices.

## Where to look

- [Guide for members](../../docs/human/en-US/orbit-collab/tasks.md): find, make and change tasks, the whiteboard, tasks in your own pages.
- [Contract](../../docs/agent/orbit-collab/contract/tasks.md): what is read, the task page, rights, relations, the whiteboard's files.
- [Changelog](CHANGELOG.md).

The plugin is in `src/`. A change of a task always goes through `task-write.js`; the reading and writing of notes is in `workspace.js` of [Orbit Collab Core](../orbit-collab-core/README.md), and the format of a task page in `collab/` of [Orbit Core](../orbit-core/README.md).

## Build, test, install

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-board
bash Obsidian/orbit-board/install.sh "/path/to/your vault"
```

The installer copies `main.js`, `manifest.json` and `styles.css`. Enable the plugin in Obsidian afterwards.
