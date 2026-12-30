---
added: 2026-10-20
updated: 2026-12-23
---

# Orbit Comments

English | [简体中文](README.zh-CN.md)

> Archived — Superseded by [`Obsidian/orbit/`](../orbit/README.md) (0.1.0-dev.24).
> This retired multi-plugin package is kept for historical reference only. Active documentation: [Obsidian/orbit/README.md](../orbit/README.md), the documentation wiki `docs/wiki/`, and the [documentation index](../../docs/README.md).

With Orbit Comments a team discusses a page beside its text. Members comment on a passage, a structure or the whole page, and a comment follows its text when it is edited or moved or when the page gets another name. The plugin also shows the edit history of a page.

It is one of the 10 plugins of Orbit in Obsidian Team and works only together with Orbit Identity, which keeps the comments. Nothing is ever written into the page.

## Where to look

- [Guide for members](../../docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/comments.md): comment, read and answer, what happens when the page changes, the edit history.
- [Contract](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/comments.md): records, how a comment follows its text, drafts, and the interface for other plugins and for both editions.
- [Changelog](CHANGELOG.md).

The plugin is in `src/`. What members see is in `comments/` of [Orbit Core](../orbit-core/README.md), which the Personal edition uses too. The comment service is `comments.js` in [Orbit Collab Core](../orbit-collab-core/README.md).

## Build, test, install

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-comments
bash Obsidian/orbit-comments/install.sh "/path/to/your vault"
```

The installer copies `main.js`, `manifest.json` and `styles.css`. Enable the plugin in Obsidian afterwards.
