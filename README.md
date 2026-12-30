<!-- markdownlint-disable MD033 MD041 -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-banner-en-dark.svg">
    <img src="docs/assets/readme/hero-banner-en-light.svg" alt="Orbit in Obsidian: an Obsidian plugin for people and agents working together in Markdown notes" width="100%">
  </picture>
</p>

<p align="center">
  <a href="Obsidian/orbit/manifest.json"><img alt="Version 0.1.0-dev.24" src="https://img.shields.io/badge/version-0.1.0--dev.24-c4963a?style=flat-square"></a>
  <a href="https://obsidian.md"><img alt="Obsidian 1.15.0 or later" src="https://img.shields.io/badge/Obsidian-1.15%2B-6c5a9c?style=flat-square"></a>
  <a href="SUPPORT.md#platform-status"><img alt="Runs on macOS, Windows, Linux and iOS" src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20iOS-4a5560?style=flat-square"></a>
  <a href="docs/wiki/06-alphaino-agent-search-memory.md"><img alt="AlphainO built in" src="https://img.shields.io/badge/agent-AlphainO-c8442a?style=flat-square"></a>
  <a href="docs/wiki/api-operations-index.md"><img alt="Can be called through MCP" src="https://img.shields.io/badge/MCP-ready-3f6f63?style=flat-square"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-4a5560?style=flat-square"></a>
</p>
<!-- markdownlint-enable MD033 MD041 -->

English | [简体中文](README.zh-CN.md)

[Install](#install) · [Tutorials](docs/wiki/tutorials.md) · [Documentation](#documentation) · [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md) · [Help](SUPPORT.md)

Orbit in Obsidian is one plugin for Obsidian. You go on writing Markdown notes, and beside them it adds what working together needs: comments on exact passages, tasks and a board, reviews and decisions, and an agent that understands the context. People and agents work in the same note with the same operations. What an agent changes is recorded and can be undone, and the final approval and the vote belong to people alone. Notes remain ordinary Markdown files that can be read without Orbit.

<!-- markdownlint-disable MD033 -->
<!-- picture: overview -->
<p align="center">
  <img src="docs/assets/readme/plate-overview-en.png" alt="Three windows of Orbit. Left: the note “Autumn report 2026” in Obsidian with one marked sentence, and AlphainO in the sidebar, which names the gale of 26–27 October as the likely cause of the mussel loss, links the two field logs it rests on and says what is not proven yet. Right: the tasks of the report with their dates, and the comment thread on the marked sentence with a question and AlphainO’s reply." width="100%"><br>
  <em>Notes, tasks, comments and AlphainO work on the same text in one Obsidian vault.</em>
</p>
<!-- markdownlint-enable MD033 -->

> [!NOTE]
> This is the development build 0.1.0-dev.24. Try it in a new test vault, not in a vault with your real notes. The [release notes](docs/release-notes/0.1.0-dev.24.md#known-issues-and-what-is-not-ready-yet) list what is not finished yet.

## What it does

### Discuss and review beside the text

Select a sentence and comment on it; the text stays as it is. When the note is renamed, moved or edited later, the comment still finds its sentence. If two places look alike, Orbit lists them and asks you instead of guessing. A finished note can be submitted for review: the reviewer sees what changed since the last approval, and an edit after the approval is announced below the title. A question that needs weighing becomes a decision that keeps its options, reasons and votes. Once it is settled, the tasks that waited for it can start.

<!-- markdownlint-disable MD033 -->
<!-- picture: discuss -->
<p align="center">
  <img src="docs/assets/readme/plate-discuss-en.png" alt="Left: a note with the bar “Yining Shen asks you to review this” and the button Approve above it, two marked passages, and the comments of Yining Shen and Mu Zhou in the margin beside them. Right: a vote on permanent quadrats with three options, the reasons for and against each, and two votes so far." width="100%"><br>
  <em>Comments stand beside the passage they are about, a review waits above the note, and a vote keeps its reasons.</em>
</p>
<!-- markdownlint-enable MD033 -->

For the steps, see [Comment on a note](docs/guide/comment.md), [Have a note approved](docs/guide/review.md) and [Settle a question](docs/guide/decide.md). [Chapter 5 of the wiki](docs/wiki/05-collaboration-comments-messages.md) explains how it works.

### Turn words in a note into tasks

A line, a checkbox or a passage in a note can become a task, and when the task is finished, its line in the note is checked too. The board shows the same tasks as Today, List, Table and Columns, together with decisions and reviews. The dependency graph is drawn back from the goal and says what can be done now, what waits for something else, and which chain of tasks sets the end date. Calendar, projects, GitHub and statistics read the same records, so nothing has to be entered twice.

<!-- markdownlint-disable MD033 -->
<!-- picture: tasks -->
<p align="center">
  <img src="docs/assets/readme/plate-tasks-en.png" alt="Top: the board in columns, from Backlog to Awaiting acceptance, with people and due dates on each card. Bottom left: the task “Recount B2 quadrats” (7 of them) with its facts, a description and three subtasks, two of them done. Bottom right: the dependency graph of “Submit the report”: three tasks that can go on now, one that waits for the recount, and the goal." width="100%"><br>
  <em>The board shows who does what, the task shows how, and the dependency graph shows what the goal still waits for.</em>
</p>
<!-- markdownlint-enable MD033 -->

For the steps, see [Keep track of tasks](docs/guide/tasks.md) and [Arrange the board](docs/guide/board.md). [Chapter 3 of the wiki](docs/wiki/03-tasks-board-workflow.md) explains how it works.

### Let AlphainO help inside the note

AlphainO is the agent that comes with Orbit. You can talk to it in the sidebar or call it with @ in a text, a comment or a task. It first looks for related notes, tasks and memories on this device and then asks the model of your choice. Before anything goes to a service for the first time, Orbit shows what will be sent, to whom, from which account and at what price, and sends it only after you agree. Answers name their sources, and one click leads back to the passage. When it changes a note, one undo restores it.

<!-- markdownlint-disable MD033 -->
<!-- picture: assistant -->
<p align="center">
  <img src="docs/assets/readme/plate-assistant-en.png" alt="Four windows of AlphainO for one person. Top left: who receives what you ask, with the model, its prices, the address and the monthly limit, and the button “Agree”. Top right: the search for “severe weather” finds notes by meaning that don’t contain these words. Bottom left: the answer to why B2 lost so many mussels; it names the gale of 26–27 October, links two field logs and says what is not proven yet. Bottom right: the memory with short facts about the survey, its equipment and methods." width="100%"><br>
  <em>AlphainO answers from your notes and names its sources; before anything is sent, you see where it goes and what it may cost.</em>
</p>
<!-- markdownlint-enable MD033 -->

Search looks at the words and at the meaning, so a passage is found even when you describe it differently. On macOS and Windows it also finds words in pictures and on scanned PDF pages; the computer's own text recognition reads them (Windows needs its recognition language packs and WebP/HEIC codecs), and nothing is uploaded for it. The model for searching by meaning runs on your computer, and your notes are not uploaded for it. For answers you can use an API key of Anthropic, OpenAI, Google, DeepSeek, Moonshot AI, MiniMax, xAI, OpenRouter, Groq or Mistral, or Ollama on your own computer. A ChatGPT (Codex), GitHub Copilot or Google AI Ultra subscription works as well, on a computer where you have signed in to it with Pi. Keys are kept in Obsidian's secret storage and never written into the vault.

<!-- markdownlint-disable MD033 -->
<!-- picture: agent-collaboration-flow -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/agent-collaboration-flow-en-dark.svg">
    <img src="docs/assets/readme/agent-collaboration-flow-en-light.svg" alt="One question in four steps. You select a sentence in a note and type @AlphainO. It finds a note, a task and a memory on this device; a private note is left out if others see the answer. Before the first request you see who receives what, who pays and at what price, and agree. The answer names its source and can be put into the note or undone." width="100%">
  </picture><br>
  <em>From a selected sentence to an answer with sources: the search happens on this device, sending needs your agreement, and you decide what enters the note.</em>
</p>
<!-- markdownlint-enable MD033 -->

For the steps, see [Talk with AlphainO](docs/guide/chat.md) and [Choose models and limit the cost](docs/guide/models.md). [Chapter 6 of the wiki](docs/wiki/06-alphaino-agent-search-memory.md) explains how it works.

### Write documents that can be handed over

Put a chart beside a table and it follows the numbers in the table. An address on a line of its own becomes a link card. A citation is written as an ordinary footnote. Away from Orbit, all of this is still text that one can read. A finished note can be exported to PDF, Word or Markdown: you see the pages first, comments and private parts stay behind, and you choose what happens to links that point into the vault.

<!-- markdownlint-disable MD033 -->
<!-- picture: writing -->
<p align="center">
  <img src="docs/assets/readme/plate-writing-en.png" alt="One note in two panes. Left: its plain Markdown with a footnote, two orbit blocks, a link and a table. Right: the same note in reading view with the numbers 268 and 180, a line chart from August to November in which B2 drops and C3 stays level, and a link card." width="100%"><br>
  <em>Numbers, charts and link cards come from a few lines of Markdown, so the note stays readable without Orbit.</em>
</p>
<!-- markdownlint-enable MD033 -->

For the steps, see [Write and rearrange](docs/guide/write.md) and [Make a PDF, Word or Markdown file](docs/guide/export.md). [Chapter 4 of the wiki](docs/wiki/04-writing-rich-content-export.md) explains how it works.

### Alone or in a team

When you work alone, the interface shows only you and your agents: no members, no assignment, no voting. Once you join a team workspace, the same plugin shows members, permissions and shared reviews, and the format of your notes does not change. On a computer you can turn your own vault into a team workspace once it has a Git remote, and Orbit recognizes the vault of an existing team by itself. Computer, tablet and phone run the same plugin. The first time you open the board, search or another feature, a small card points to its buttons and says what they do. You can skip it at any time and see it again from the guide. Modules that you don't need can be switched off, and settings are found with everyday words.

<!-- markdownlint-disable MD033 -->
<!-- picture: everywhere -->
<p align="center">
  <img src="docs/assets/readme/plate-everywhere-en.png" alt="Three windows. Top left: the settings search with “Link cards don’t appear”; it says that this device stays offline for link cards and offers the button “Go online”. Bottom left: the page Today with the guide card “New task”, step 1 of 2, which points at the button of the same name. Right: the same tasks on a phone." width="100%"><br>
  <em>Settings are found with everyday words, a small card explains a place the first time you open it, and the phone runs the same Orbit.</em>
</p>
<!-- markdownlint-enable MD033 -->

For the steps, see [Start with Orbit](docs/guide/start.md) and [Make Orbit fit you](docs/guide/settings.md); for a team workspace, see [Orbit in Obsidian for a team](docs/team.md).

## Your notes stay with you

A freshly installed Orbit does not use the network. Sync, link cards, GitHub and model services are all switched on by you. There are four ways to keep several devices in step. The other features work the same with each, and you can change your mind later.

| Way | Right for | Good to know |
| --- | --- | --- |
| This device only | One computer, or a first look | There is no second copy, so back up the vault yourself |
| Obsidian Sync | One person with several devices, including phones | Obsidian has to be allowed to sync other file types |
| Git | Computers; a team workspace requires it | Phones and tablets have no Git |
| Obsidian Sync, with Git as backup | Phones in step and a full history as well | Git only backs up and never pulls old content over your notes |

<!-- markdownlint-disable MD033 -->
<!-- picture: sync-privacy-boundary -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/sync-privacy-boundary-en-dark.svg">
    <img src="docs/assets/readme/sync-privacy-boundary-en-light.svg" alt="How far six kinds of things travel. Notes, attachments, tasks and comments reach your other devices and team members. Private records reach your other devices only in a personal vault and never the team's Git. The search index, drafts and API keys stay on this device. Passages in a question go to the model service you chose only once you agree." width="100%">
  </picture><br>
  <em>Notes and shared records travel with sync, private records stop before the team's Git, and the index and keys never leave this device.</em>
</p>
<!-- markdownlint-enable MD033 -->

Shared records are kept in the vault under `Orbit-Ob/log/`, private ones under `Orbit-Ob/private/`, which never enters the Git repository of a team. This separates them; it does not encrypt them. When two devices change the same place, both wordings are kept and you choose. For details, see [Privacy and data](docs/privacy.md).

## Install

You need Obsidian `1.15.0` or later. Create an empty vault first, for example `Orbit Test`, open it once, and quit Obsidian completely.

1. Download `orbit-installer.zip` and `SHA256SUMS` from the [releases page](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases), [compare the checksum](docs/install.md#what-you-need), and unpack the installer into a folder outside your vaults.
2. On macOS, double-click `Install-Orbit.command`. On Windows, double-click `Install-Orbit.cmd`. On Linux, run `bash ./install.sh` in a terminal. Check the path of the vault in the window before you confirm.
3. Open the vault again, make sure that Orbit in Obsidian is enabled among the community plugins, and run **Open the board** from the command palette.

If you only have the plugin archive, follow [Manual installation](docs/install.md#manual-installation); for phones and tablets, see [Install on iPhone and iPad](docs/install.md#install-on-iphone-and-ipad). If you used an earlier Orbit made of several plugins, read [Update and migrate](docs/update.md) first: leave the old plugins enabled, run the installer, and click **Orbit is asleep. Check the switch** in the status bar to switch over. The old records are copied, and the original files stay as they are.

<!-- markdownlint-disable MD033 -->
<details>
<summary>Build from source</summary>

You need Git and Node.js `22.19.0` or later.

```sh
git clone --branch next --single-branch https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
npm ci --ignore-scripts
npm run build
```

Copy `main.js`, `manifest.json` and `styles.css` from `Obsidian/orbit/dist/` to `.obsidian/plugins/orbit/` in the test vault, refresh the list of plugins, and enable Orbit in Obsidian.

</details>
<!-- markdownlint-enable MD033 -->

## Documentation

| What you want | Where to begin |
| --- | --- |
| Do it once from beginning to end | [Tutorials](docs/wiki/tutorials.md): the first fifteen minutes, writing with AlphainO, two devices, a report to hand over, a small team, connecting an outside agent |
| Look up how something is done | [Guide](docs/README.md), which also opens inside Orbit |
| Understand a module | [Wiki](docs/wiki/README.md): what each module is for, how it works, and what it works with |
| Look up an operation, a setting or an error code | [Reference](docs/reference/README.md), generated from the code |
| Look after a team | [Team workspaces](docs/team.md), [Maintainers](docs/maintainers.md) |
| Solve a problem | [Troubleshooting](docs/troubleshooting.md), [Frequently asked questions](docs/faq.md), [Help](SUPPORT.md) |

The wiki has seven chapters: [How Orbit is built](docs/wiki/01-architecture-kernel-store.md), [Devices, history and access](docs/wiki/02-sync-history-security.md), [Tasks, decisions and review](docs/wiki/03-tasks-board-workflow.md), [Writing, live parts and export](docs/wiki/04-writing-rich-content-export.md), [Comments and messages](docs/wiki/05-collaboration-comments-messages.md), [AlphainO, search and memory](docs/wiki/06-alphaino-agent-search-memory.md), and [Interface, settings and first steps](docs/wiki/07-ui-design-layout-onboarding.md).

## For agents and developers

Every feature of Orbit is declared as an operation. A button in the interface, AlphainO, the command line and MCP all call the same operation, pass the same permission checks and leave the same record. Claude Code, Codex, Pi and other programs that speak MCP can be connected and disconnected at any time, and the settings decide what they may do at once and what they have to ask you about. [Calling Orbit from agents and scripts](docs/wiki/api-operations-index.md) explains how to connect them.

<!-- markdownlint-disable MD033 -->
<!-- picture: architecture-overview -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/architecture-overview-en-dark.svg">
    <img src="docs/assets/readme/architecture-overview-en-light.svg" alt="Four callers ask for the same change: you on the board, AlphainO, a script, and programs connected through MCP. Their requests join one road with four gates: find the operation, check permission, ask you if it matters, and write it. Each gate can stop the change and say why. Afterwards board, note, inbox and other devices are updated." width="100%">
  </picture><br>
  <em>Whoever asks for a change, it passes the same four gates, and the gate that stops it says why.</em>
</p>
<!-- markdownlint-enable MD033 -->

The source is in `Obsidian/orbit/` and written in TypeScript. Modules do not import each other; they work together only through the operations, events and extension points that their contracts declare, and a check enforces this rule before a change is merged. [Architecture](docs/architecture.md) describes the layers.

```mermaid
flowchart LR
  person["Interface"] --> ops
  cli["Command line, MCP"] --> ops
  agent["AlphainO"] --> ops
  ops["Operation: find, check permission, run, record"] --> modules["Modules"]
  modules --> kernel["Kernel: store, events, jobs"]
  kernel --> platform["Platform: Obsidian, files, network, Git"]
  platform --> vault[("Your vault")]
  kernel -.->|"Events"| modules
```

## Platforms

| Platform | Where it stands |
| --- | --- |
| macOS | The main platform for testing, with every feature |
| Windows | The desktop build and an installer exist; neither the automatic checks on this version nor a test on a real computer is finished |
| Linux | The desktop build works; more manual testing is under way |
| iPhone and iPad | The mobile build passes type checking; testing on real devices is not finished |
| Android | Not tested for this version |

The [platform reference](docs/reference/platforms.md) lists which features differ.

## Take part

Report a problem with the [bug report form](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=bug_report.yml) and suggest something with the [feature request form](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=feature_request.yml). Report security problems privately as the [security policy](.github/SECURITY.md) describes, not in a public issue. Before you change code or documents, read the [contributing guide](CONTRIBUTING.md) and the [code of conduct](.github/CODE_OF_CONDUCT.md); pull requests go to `next`. Coding agents also follow [AGENTS](AGENTS.md). [Governance](GOVERNANCE.md) says how the project decides.

## License and credits

Code and documents are published under the [MIT License](LICENSE). See also the [notices](NOTICE.md), the [third-party licenses](THIRD_PARTY_NOTICES.md) and the [trademark rules](TRADEMARKS.md).

[AlphainO](https://github.com/Alphainfix/AlphainO) and its red panda Meimei are the work of Alphainfix, a founding member of Orbit. The [notes on pictures](docs/assets/readme/README.md) say where each picture comes from; the vault, the people and the figures in the screenshots were written for demonstration. Orbit in Obsidian is developed independently by Orbit Labs. It is not affiliated with Obsidian or endorsed by it.
