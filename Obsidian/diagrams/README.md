---
added: 2026-10-27
updated: 2026-12-23
---

# Diagrams

English | [简体中文](README.zh-CN.md)

An Obsidian plugin that gives the diagrams in your notes the colours of your theme, opens them in a large window and copies them as pictures. It also draws heatmaps and folder maps. It works alone in any vault, from Obsidian 1.14.0 on, and uses no network.

Together with the other plugins of Orbit in Obsidian Team it does more: Orbit Split View groups the folder map by its panes, Orbit Identity sets the language, and Orbit Sync shares the settings.

- [Guide](../../docs/human/en-US/orbit-collab/cards-and-diagrams.md#diagrams): diagrams, heatmaps, folder maps, commands and settings
- [Contract](../../docs/agent/orbit-collab/contract/cards-and-diagrams.md#who-draws-a-diagram): what the plugin changes in Obsidian, every line of the 2 blocks, and `api.check`, which tests the diagrams of a note
- [Changelog](CHANGELOG.md)

## Build, install and test

From the root of the repository, with Node.js 22.19 or newer:

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/diagrams/install.sh "/path/to/vault"
node Obsidian/orbit-collab-core/test/run-suites.mjs diagrams
```

The first command builds `main.js` from `src/`. The second copies the plugin into a vault and leaves its settings alone; then turn it on in Obsidian. The third runs the tests. See also [building and installing the suite](../orbit-collab-core/README.md#build-install-and-distribution).
