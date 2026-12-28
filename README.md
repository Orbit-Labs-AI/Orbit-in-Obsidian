# Orbit in Obsidian

English | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-desktop-7C3AED?logo=obsidian&logoColor=white)](https://obsidian.md/)
[![Documentation](https://img.shields.io/badge/docs-English%20%7C%20Simplified%20Chinese-blue)](docs/README.md)

Turn a mention in an Obsidian note into a task, discuss it beside the text, and review the page before handing it over. Orbit keeps the work in your vault. Your notes remain ordinary Markdown files on your computer. Agents use the same permissions as other participants.

**Which build should I use?** For an existing vault, follow the installation guide for its edition below. The `next` branch is where we are bringing both editions into one plugin. It is not an upgrade for a live vault. Follow the [development milestone](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1) or [contribute a change](CONTRIBUTING.md).

## Available editions

| | Team (团队协作版) | Personal (个人效率版) |
| --- | --- | --- |
| For | A team that shares one vault through Git | One person's vault. It needs neither Git nor an account |
| What is in it | 10 plugins: members and rights, sync, files in panes, tasks, comments, votes and page reviews, notifications and statistics, GitHub projects, link cards, diagrams | 6 plugins that use no network: tasks, comments, the history of each note, a log of your choices, notifications, files in panes, diagrams, PDF export. 2 more if you want them: GitHub projects and link cards |
| Branch | `orbit-collab` | `orbit-personal` |
| Start here | [Guide](docs/human/en-US/orbit-collab/index.md) | [Guide](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.md) |

- A vault runs one edition, never both. The installers refuse to mix them.
- The interface is in Chinese at first. You can change it to English in the settings.
- An update keeps your settings and records. The computers of a team can update one after another. If a version needs all of them first, its changelog says so at the top.

## Install

Orbit runs in the desktop app of Obsidian, version 1.14 or newer, on macOS, Windows and Linux. The Team edition also needs Git 2.38 or newer and an account on GitHub. Obsidian's own list of community plugins does not have Orbit.

| You want | Do this |
| --- | --- |
| To join a team that uses Orbit | Install nothing: the team's vault brings Orbit along. See [Join a team](docs/human/en-US/orbit-collab/index.md#join-a-team) |
| The Team edition in a vault of your own | Download the installer from the [releases page](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases) and start it. See [Install Orbit in your own vault](docs/human/en-US/orbit-collab/index.md#install-orbit-in-your-own-vault) |
| The Personal edition | Follow [its guide](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.md#install) |

To install the Team edition from the source instead, you need Node.js 22.19 or newer. Close the vault first. Then run this in a clone of the branch `orbit-collab`. To update an earlier installation, add `--replace`:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/install.mjs "/path/to/your vault" --enable
```

## Where to read

| You want to | Read |
| --- | --- |
| Use a vault with Orbit | [Guides for members](docs/human/en-US/orbit-collab/index.md) |
| Look after the vault of a team | [Guide for maintainers](docs/human/en-US/orbit-collab/maintainers.md) |
| Let an agent work with Orbit | [Bridge reference](docs/agent/orbit-collab/agent-bridge-reference.md) |
| Report a problem or change the code | [CONTRIBUTING.md](CONTRIBUTING.md); coding agents also [AGENTS.md](AGENTS.md) |
| Report a security problem | [Private reporting instructions](.github/SECURITY.md) |
| Take part in a discussion | [Code of conduct](.github/CODE_OF_CONDUCT.md) |
| Know what is new | [Changelog of the Team edition](Obsidian/orbit-collab-core/CHANGELOG.md) |
| Find anything else | [All documents](docs/README.md) |

## License

[MIT](LICENSE) © 2026 Orbit Labs.
