---
added: 2026-11-11
updated: 2026-12-23
---

# Orbit Projects

English | [简体中文](README.zh-CN.md)

> Archived — Superseded by [`Obsidian/orbit/`](../orbit/README.md) (0.1.0-dev.24).
> This retired multi-plugin package is kept for historical reference only. Active documentation: [Obsidian/orbit/README.md](../orbit/README.md), the documentation wiki `docs/wiki/`, and the [documentation index](../../docs/README.md).

Orbit Projects binds project folders of the vault to GitHub repositories. Members read issues and pull requests beside their notes, answer, review and merge them with their own GitHub account, and publish finished pages as pull requests.

It is one of the 10 plugins of Orbit in Obsidian Team. In a vault that is no team vault it also works alone.

## Where to look

- [Guide for members](../../docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/projects.md): connect, read, review, publish, bind a folder.
- [Contract](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/projects.md): records, accounts, requests to GitHub, actions and publishing.
- [Changelog](CHANGELOG.md).

The plugin is in `src/`. What reads GitHub, keeps the answers on the device and watches the request limits is in `projects/` of [Orbit Core](../orbit-core/README.md).

## Build, test, install

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-projects
bash Obsidian/orbit-projects/install.sh "/path/to/your vault"
```

The installer copies `main.js`, `manifest.json` and `styles.css`. Enable the plugin in Obsidian afterwards.
