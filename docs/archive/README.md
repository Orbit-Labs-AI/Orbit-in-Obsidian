---
added: 2026-12-23
updated: 2026-12-29
---

# Archive

English | [简体中文](README.zh-CN.md)

Superseded documentation, kept unchanged for reference. Nothing here is corrected or translated, and some of what it says stopped being true before it was replaced. Active documentation for Orbit in Obsidian 0.1.0-dev.24 starts at [docs/README.md](../README.md) and the [documentation wiki](../wiki/README.md); user guides are under [docs/guide/](../guide/start.md), and generated module pages are under [docs/reference/](../reference/README.md).

## Active replacements

| Topic | Active page |
| --- | --- |
| Documentation wiki and role-based reading paths | [docs/wiki/README.md](../wiki/README.md) |
| Commands, operations and refusal codes | [docs/wiki/api-operations-index.md](../wiki/api-operations-index.md) and [docs/reference/ops.md](../reference/ops.md) |
| Guides by task | [docs/guide/start.md](../guide/start.md) and the [guide index](../README.md) |
| Module reference | [docs/reference/README.md](../reference/README.md) |
| Unified architecture | [docs/architecture.md](../architecture.md) |
| Installation, updates and migration | [docs/install.md](../install.md) and [docs/update.md](../update.md) |
| Releases and older builds | [docs/releases.md](../releases.md#older-builds) |

## Legacy dev.23 multi-plugin archive

The documentation of the dev.20 to dev.23 multi-plugin editions moved here on 2026-12-29 with Git history preserved by `git mv`:

| Folder | What it holds | Files |
| --- | --- | --- |
| [agent-orbit-collab/](legacy-dev23/agent-orbit-collab/) | Agent contract, architecture, platform notes, UI kit, bridge reference and 16 contract pages of the ten-plugin suite | 40 |
| [human-orbit-collab/](legacy-dev23/human-orbit-collab/) | Bilingual member guides of the ten-plugin suite: 13 pages in `en-US/orbit-collab/` and 13 in `zh-CN/orbit-collab/` | 26 |

Links inside these two folders keep their pre-archive relative paths and are not maintained. The retired multi-plugin packages remain beside the unified plugin under `Obsidian/` (the 10 Team plugins, `orbit-personal`, `orbit-core`, `orbit-collab-core` and `orbit-testkit`); each package README carries an archived banner pointing to [Obsidian/orbit/README.md](../../Obsidian/orbit/README.md) and `docs/wiki/`. The active plugin is [`Obsidian/orbit/`](../../Obsidian/orbit/README.md).

Screenshots, marks and architecture drawings of earlier previews lie in [pictures/](pictures/); no current page shows them. The current pictures are in [docs/assets/readme/](../assets/readme/README.md).

## Earlier archived pages

| Page | What it was | Counted until | Use instead |
| --- | --- | --- | --- |
| [features.md](features.md), [features.zh-CN.md](features.zh-CN.md) | The catalog of all features of both old editions | 2026-12-23 | [docs/reference/README.md](../reference/README.md) and [docs/wiki/README.md](../wiki/README.md) |
| [contract.md](contract.md) | Rules of the shared records and how the old plugins worked together | 2026-12-23 | [docs/architecture.md](../architecture.md) and the [legacy dev.23 contract pages](legacy-dev23/agent-orbit-collab/contract/store.md) |
| [architecture-and-contracts.md](architecture-and-contracts.md) | How the old Team edition was built, stored and protected | 2026-12-23 | [docs/architecture.md](../architecture.md) and [legacy architecture](legacy-dev23/agent-orbit-collab/architecture.md) |
| [architecture-guide.md](architecture-guide.md), [architecture-guide.zh-CN.md](architecture-guide.zh-CN.md) | The same subject told for members | 2026-12-23 | [docs/architecture.md](../architecture.md) |
| [comments-core.md](comments-core.md) | Comments code shared by the two old editions | 2026-12-23 | [legacy comment contract](legacy-dev23/agent-orbit-collab/contract/comments.md) |
| [diagrams-development.md](diagrams-development.md) | How the old Diagrams plugin worked inside | 2026-12-23 | [cards and diagrams contract](legacy-dev23/agent-orbit-collab/contract/cards-and-diagrams.md) and [platform notes](legacy-dev23/agent-orbit-collab/platform-notes.md) |
| [guide-screenshots.md](guide-screenshots.md) | How pictures for the old member guides were made | 2026-12-23 | [docs/contributing-checks.md](../contributing-checks.md) |
| [repository-history.md](repository-history.md) | The move from `Orbit-Labs-AI/Orbit-Tools` into this repository on 2026-12-04 | Active history | [Older builds](../releases.md#older-builds) |

## Pages deleted on 2026-12-23

Git keeps them. This command shows one; put another path in to read another page:

```sh
git show b1bc87442:docs/human/en-US/orbit-collab/identity-and-sync.md
```

| Deleted page | Where its subject is documented now |
| --- | --- |
| `identity-and-sync.md` (both languages) | [docs/wiki/README.md](../wiki/README.md) and [docs/guide/devices.md](../guide/devices.md) |
| `collaboration-workflows.md` (both languages) | [docs/guide/start.md](../guide/start.md) and [docs/wiki/README.md](../wiki/README.md) |
| `navigation-and-content.md` (both languages) | [docs/wiki/README.md](../wiki/README.md) |
| `projects-and-github.md` (both languages) | [docs/guide/github.md](../guide/github.md) |
| `docs/human/en-US/README.md`, `docs/human/zh-CN/README.md`, `docs/agent/README.md`, `docs/agent/orbit-collab/README.md` | [docs/README.md](../README.md) |
| `docs/agent/orbit-collab/documentation-maintenance.md` | [CONTRIBUTING.md](../../CONTRIBUTING.md#language-and-documentation-policy) |
