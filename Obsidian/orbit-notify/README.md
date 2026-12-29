---
added: 2026-10-20
updated: 2026-12-23
---

# Orbit Notify

English | [简体中文](README.zh-CN.md)

> Archived — Superseded by [`Obsidian/orbit/`](../orbit/README.md) (0.1.0-dev.24).
> This retired multi-plugin package is kept for historical reference only. Active documentation: [Obsidian/orbit/README.md](../orbit/README.md), the documentation wiki `docs/wiki/`, and the [documentation index](../../docs/README.md).

Orbit Notify tells each member what waits for them and what is new for them: tasks, votes, reviews, mentions, comments, edits and notices, in an inbox in the right sidebar and with system banners. Its tab **Team activity** shows what the whole team did, with statistics. All of this comes from the records and the Git history on the member's own computer; there is no server.

It is one of the 10 plugins of Orbit in Obsidian Team, and it runs only on computers. It needs Orbit Identity. Tasks, votes and notices open in Orbit Board, discussions in Orbit Comments; conflicts come from Orbit Sync, pull requests from Orbit Projects.

## Where to look

- Guides for members: [Notifications](../../docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/notifications.md) for the inbox, banners and notices, [Team activity](../../docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/activity.md) for the list and the statistics.
- Contracts: [Notifications](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/notifications.md) for records, reminders, marks, banners and releases, [Team activity](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/activity.md) for what is read from Git and how it is counted.
- [Changelog](CHANGELOG.md).

The plugin is in `src/`. `notifications.js` decides when a banner shows and which rows share a card, `notices.js` what a notice may hold; both are in `collab/` of [Orbit Core](../orbit-core/README.md). The reminders are worked out in `reminders.js` of [Orbit Collab Core](../orbit-collab-core/README.md).

## Build, test, install

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-notify
bash Obsidian/orbit-notify/install.sh "/path/to/your vault"
```

The installer copies `main.js`, `manifest.json` and `styles.css`. Enable the plugin in Obsidian afterwards.
