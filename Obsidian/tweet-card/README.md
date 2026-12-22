---
added: 2026-10-09
updated: 2026-12-23
---

# Orbit Cards

English | [简体中文](README.zh-CN.md)

An Obsidian plugin that shows links on a line of their own as cards: X posts, GitHub issues, pull requests, repositories and commits, and other web pages. It works alone in any vault, from Obsidian 1.5.0 on.

Together with the other plugins of Orbit in Obsidian Team it does more: Orbit Projects shows private repositories, Orbit Identity sets the language and says who may edit a note, and Orbit Sync shares the settings.

- [Guide](../../docs/human/en-US/orbit-collab/cards-and-diagrams.md): make cards, change their size, commands and settings
- [Contract](../../docs/agent/orbit-collab/contract/cards-and-diagrams.md): what a card asks the network, what stays on the device, when a note changes
- [Changelog](CHANGELOG.md)

## Build, install and test

From the root of the repository, with Node.js 22.19 or newer:

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/tweet-card/install.sh "/path/to/vault"
node Obsidian/orbit-collab-core/test/run-suites.mjs tweet-card
```

The first command builds `main.js` from `src/`. The second copies the plugin into a vault and leaves its settings and its cache alone; then turn it on in Obsidian. The third runs the tests. See also [building and installing the suite](../orbit-collab-core/README.md#build-install-and-distribution).
