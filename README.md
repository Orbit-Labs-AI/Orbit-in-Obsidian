# Orbit in Obsidian

English | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-desktop-7C3AED?logo=obsidian&logoColor=white)](https://obsidian.md/)
[![Documentation](https://img.shields.io/badge/docs-English%20%7C%20Simplified%20Chinese-blue)](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/README.md)

**Obsidian plugins that turn a vault into a workspace, for a team or for one person.**

Orbit in Obsidian is a product of [Orbit Labs](https://github.com/Orbit-Labs-AI). It comes in two editions that share one core:

| Edition | For | What it is |
| --- | --- | --- |
| **Team** (团队协作版) | A team that shares one vault through Git | Two shared cores and ten plugins: identity and permissions, tasks and boards, comments, decisions, notifications and team activity, Git sync, a split file explorer, diagrams, link cards and GitHub projects. Internal name and branch: `orbit-collab`. |
| **Personal** (个人效率版) | One person's vault | Six offline core plugins (personal store/tasks/reviews/comments/history/Choice Log/lifecycle, Board, Notify, Split View, Diagrams, standalone Orbit PDF) plus two optional network plugins (Orbit Projects, Orbit Cards), all inside one `Orbit/` folder. Nothing names a person, nothing needs Git. Internal name and branch: `orbit-personal`. |

A vault runs one edition, never both. Each plugin keeps its plugin ID, settings and records when you update. The devices of a team usually update one after another; when a build needs every device updated before it is used, its changelog says so first, as 0.1.0-dev.18 does.

## The Team edition

| Plugin | What it does | Guide |
| --- | --- | --- |
| Orbit Identity | Who you are in the vault, members and their folders, folder owners and permissions, attribution, reminders and the getting started guide | [English](Obsidian/orbit-identity/README.md) · [简体中文](Obsidian/orbit-identity/README.zh-CN.md) |
| Orbit Board | Tasks with relations in list, table, board and whiteboard layouts, mentions, reviews, decisions, discussions and the message board | [English](Obsidian/orbit-board/README.md) · [简体中文](Obsidian/orbit-board/README.zh-CN.md) |
| Orbit Decisions | Votes and decisions inside notes | [English](Obsidian/orbit-decisions/README.md) · [简体中文](Obsidian/orbit-decisions/README.zh-CN.md) |
| Orbit Comments | Comments on passages and whole structures, in the margin and in a sidebar, with threads, reactions, resolution, agents' comments and the edit history of every page | [English](Obsidian/orbit-comments/README.md) · [简体中文](Obsidian/orbit-comments/README.zh-CN.md) |
| Orbit Notify | System banners, to-dos and activity that match the Board, notices, team activity and its statistics | [English](Obsidian/orbit-notify/README.md) · [简体中文](Obsidian/orbit-notify/README.zh-CN.md) |
| Orbit Sync | Commits, merges and pushes the vault through Git and shares the team's settings | [English](Obsidian/orbit-sync/README.md) · [简体中文](Obsidian/orbit-sync/README.zh-CN.md) |
| Orbit Split View | The file explorer in three panes, with logs and agent docs in views of their own | [English](Obsidian/split-explorer/README.md) · [简体中文](Obsidian/split-explorer/README.zh-CN.md) |
| Diagrams | Mermaid diagrams in the theme's colours, heatmaps and folder maps | [English](Obsidian/diagrams/README.md) · [简体中文](Obsidian/diagrams/README.zh-CN.md) |
| Orbit Cards | X posts, GitHub items and web pages shown as cards | [English](Obsidian/tweet-card/README.md) · [简体中文](Obsidian/tweet-card/README.zh-CN.md) |
| Orbit Projects | Project folders bound to GitHub repositories, with smart binding, upgraded PR/Issue detail review and publishing | [English](Obsidian/orbit-projects/README.md) · [简体中文](Obsidian/orbit-projects/README.zh-CN.md) |

They work together over [`Obsidian/orbit-core`](Obsidian/orbit-core/README.md), the foundation both editions share, and [`Obsidian/orbit-collab-core`](Obsidian/orbit-collab-core/README.md), the collaboration protocol, builder and agent bridge. The interface is Chinese by default, with English selectable.

## The Personal edition

The [Personal guide](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.md) ([简体中文](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.zh-CN.md)) on the `orbit-personal` branch covers its plugins, what they keep in a vault (one folder, `Orbit/`), their settings and limits; its [design](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/docs/design.md) holds the product's rules.

## Install

Orbit in Obsidian runs in the desktop app of Obsidian on macOS, Windows and Linux. There is no listing in Obsidian's community plugins.

- **One step.** On the [releases page](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases), download `orbit-installer-macos-linux.zip` (macOS and Linux) or `orbit-installer-windows.zip` (Windows) from the release you want, unpack it and run the installer: on macOS double-click `Install-Orbit.command`, on Windows double-click `Install-Orbit.cmd`, on Linux run `sh install.sh`. It finds the vaults on the computer, asks which one to use, checks every download against the release's checksums (they find a damaged download, not a replaced release), installs and enables the plugins and leaves your other plugins and each plugin's settings alone. Run it again to update; `--uninstall` removes the plugins (keeping their settings), `--dry-run` shows what would change, and a team vault needs `--team-vault`, because Orbit Sync brings the team's builds there. While the repository is private, the installer signs in with a token in `GITHUB_TOKEN` or `GH_TOKEN`, or the GitHub CLI.
- **From the source.** Build and install the Team edition into a vault you are allowed to change:

  ```sh
  node Obsidian/orbit-collab-core/build.mjs
  node Obsidian/orbit-collab-core/install.mjs "/path/to/your vault" --enable
  ```

  For the Personal edition, on the `orbit-personal` branch:

  ```sh
  cd Obsidian/orbit-personal
  node build.mjs
  node install.mjs "/path/to/your vault" --enable
  ```

After the first installation, the getting started guide opens in Obsidian.

## Documentation

- [Complete Feature Catalog](docs/human/en-US/orbit-collab/features.md) ([简体中文](docs/human/zh-CN/orbit-collab/features.md)): plain-language reference for every feature across Team and Personal editions.
- [Documentation library](docs/README.md): product guides for people in English and Simplified Chinese, and the specifications for agents and developers.
- [Changelog of the Team edition](Obsidian/orbit-collab-core/CHANGELOG.md) ([简体中文](Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md)) and, on the `orbit-personal` branch, of the Personal edition.
- [Protocol](Obsidian/orbit-collab-core/CONTRACT.md): the records, formats and agent operations of the Team edition.

## Development

| Path | Role |
| --- | --- |
| `Obsidian/orbit-core/` | Shared by both editions: runtime, UI kit, styles, storage, markdown AST, statistics, bundler |
| `Obsidian/orbit-collab-core/` | Team edition: suite manifest, protocol, builder, installer, agent bridge, tests |
| `Obsidian/orbit-identity/` … `orbit-projects/`, `split-explorer/`, `diagrams/`, `tweet-card/` | The ten Team plugins |
| `Obsidian/orbit-personal/` | Personal edition (developed on `orbit-personal`): core and modular plugins |
| `scripts/` | Release policy and the shared-core sync between the two lines |
| `docs/` | Documentation library and release workflow |

Node.js 22.19 or newer; there are no npm dependencies to install. Check the Team edition with:

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
node --test scripts/release-policy.test.mjs
```

and the Personal edition with `npm run check` and `npm test` in `Obsidian/orbit-personal`. Behaviour inside Obsidian is checked only in the isolated end-to-end harness ([testing guide](Obsidian/orbit-collab-core/docs/testing.md)), never in a real vault. The [development conventions](Obsidian/orbit-collab-core/docs/development.md) describe how a round runs, from a request to a release.

## Branches and releases

`main` holds released versions only. The Team edition is developed on `orbit-collab` and the Personal edition on `orbit-personal`; both share `Obsidian/orbit-core` through `scripts/sync-orbit-core.mjs`. A version reaches `main` through a version-release pull request with a merge commit, is tagged `orbit-collab-v<version>` or `orbit-personal-v<version>`, and is published with bilingual notes; development builds may be published as pre-releases. See [the release workflow](docs/releases.md).

This repository continues the development that began in [Orbit-Labs-AI/Orbit-Tools](https://github.com/Orbit-Labs-AI/Orbit-Tools): its history, commit hashes and tags are unchanged, so earlier records that cite them stay valid ([repository history](docs/repository-history.md)).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening an issue or a pull request; AI coding agents also follow [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE) © 2026 Orbit Labs.
