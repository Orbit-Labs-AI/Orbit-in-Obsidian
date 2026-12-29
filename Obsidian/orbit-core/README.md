---
added: 2026-11-15
updated: 2026-12-23
---

# Orbit Core

English | [简体中文](README.zh-CN.md)

> Archived — Superseded by [`Obsidian/orbit/`](../orbit/README.md) (0.1.0-dev.24).
> This retired multi-plugin package is kept for historical reference only. Active documentation: [Obsidian/orbit/README.md](../orbit/README.md), the documentation wiki `docs/wiki/`, and the [documentation index](../../docs/README.md).

The code that both editions of Orbit in Obsidian share. It is not a plugin and is never installed: the build packs what a plugin needs of it into the plugin's `main.js`.

| Folder | What it holds |
| --- | --- |
| `locales` | The words of the interface in English and Chinese |
| `styles` | The stylesheet of the UI kit |
| `runtime` | Start, timing, the change bus, what plugins offer each other, diagnostics, language |
| `storage` | Files read and written safely, paths, what a device or an account keeps |
| `node` | Git, and the command line for agents |
| `tasks` | How tasks depend on each other |
| `markdown` | The text of a note, and Markdown that somebody else wrote |
| `ui` | The UI kit |
| `stats` | Statistics and their view |
| `collab` | The team's records: journal, page records, people, properties and rules, and what is drawn from them |
| `comments` | Comments in the margin |
| `projects` | GitHub repositories, pull requests and issues |
| `split-explorer` | The file explorer with its sections |
| `build` | The bundler and other tools of the build |
| `test` | The tests |

Folders import only from earlier ones, in an order that [Structure of the code](../orbit-collab-core/docs/development.md#structure-of-the-code) shows, and none from `orbit-collab-core` or a plugin.

- [Architecture](../../docs/archive/legacy-dev23/agent-orbit-collab/architecture.md): packages, start, change bus and bundles
- [UI kit](../../docs/archive/legacy-dev23/agent-orbit-collab/ui-kit.md): which part is for what
- [Store](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/store.md): what is kept where
- [Platform notes](../../docs/archive/legacy-dev23/agent-orbit-collab/platform-notes.md): facts about Obsidian, Git and GitHub

## Check a change

From the root of the repository, with Node.js 22.19 or newer:

```sh
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-core
node Obsidian/orbit-collab-core/build.mjs --check
node scripts/sync-orbit-core.mjs --check
```

The first command runs the tests of this folder, the second checks that the built plugins are up to date. The third, run on the branch `orbit-personal`, checks that this folder and `Obsidian/orbit-testkit` are the same as on `orbit-collab`.
