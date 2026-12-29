<!-- markdownlint-disable MD033 MD041 -->
<p align="center">
  <a href="https://github.com/Orbit-Labs-AI"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/orbit-o-icon-night.svg"><img src="docs/assets/readme/orbit-o-icon.svg" alt="Orbit Labs" width="46" height="46"></picture></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/Alphainfix/AlphainO"><img src="docs/assets/readme/alphaino-mark.svg" alt="AlphainO" width="46" height="46"></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://obsidian.md/"><img src="docs/assets/readme/obsidian-logo-gradient.svg" alt="Obsidian" width="44" height="44"></a>
</p>

<h1 align="center">Orbit in Obsidian</h1>

<p align="center">One Obsidian plugin that brings tasks, passage comments, review and decisions, sync, export, and the built-in agent AlphainO into a vault of ordinary Markdown files.</p>

<p align="center">
  <a href="Obsidian/orbit/manifest.json"><img alt="Development build version in manifest.json" src="https://img.shields.io/badge/version-dev%20build%20(manifest.json)-5f6b6f?style=flat-square"></a>
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/license-MIT-4f6d7a?style=flat-square"></a>
  <a href="https://obsidian.md/"><img alt="Obsidian 1.15+" src="https://img.shields.io/badge/Obsidian-1.15%2B-3f4650?style=flat-square"></a>
  <a href="#platforms-and-requirements"><img alt="Platforms macOS Windows iOS iPadOS" src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20iOS%20%7C%20iPadOS-5f6b6f?style=flat-square"></a>
  <a href=".github/workflows/verify.yml"><img alt="PR checks workflow" src="https://img.shields.io/badge/checks-PR%20checks-4f6d7a?style=flat-square"></a>
  <a href="README.zh-CN.md"><img alt="Languages English and Simplified Chinese" src="https://img.shields.io/badge/languages-EN%20%7C%20%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-5f6b6f?style=flat-square"></a>
  <a href="CONTRIBUTING.md"><img alt="Pull requests welcome" src="https://img.shields.io/badge/PRs-welcome-4f6d7a?style=flat-square"></a>
</p>
<!-- markdownlint-enable MD033 MD041 -->

English | [简体中文](README.zh-CN.md)

Orbit in Obsidian is made by Orbit Labs. Obsidian's makers have no part in it and do not endorse it. The current version (recorded in [`Obsidian/orbit/manifest.json`](Obsidian/orbit/manifest.json)) is an active development build: install it only in a new, empty test vault, never in a vault that holds real notes.

<!-- markdownlint-disable-next-line MD033 -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/board-desktop-dark.png">
    <img src="docs/assets/readme/board-desktop-light.png" alt="Orbit in Obsidian task board on desktop showing synthetic tasks across views and status counts" width="840">
  </picture>
</p>

<!-- markdownlint-disable-next-line MD033 -->
<p align="center"><sub>Task board in the development build (synthetic vault data, captured 2026-12-29).</sub></p>

## What it does

One package serves both a solo vault and a team vault, hiding team controls when you work alone.

### Tasks and board

Create tasks from the board or from note checkboxes, switch between list, table, columns, and dependency graph, and set repeating rules, prerequisites, projects, and default seven-day due dates. Archive or delete tasks with Undo. [Tasks](docs/guide/tasks.md), [Projects](docs/guide/projects.md), and [Tasks in notes](docs/guide/note-tasks.md).

### Discussion and mentions

Comment on selected words, several passages, or whole notes, and keep unsent drafts across restarts. Mention people or AlphainO with `@`, and handle due tasks and replies through the inbox and notification settings. [Comments](docs/guide/comment.md), [Waiting](docs/guide/waiting.md), and [Notices](docs/guide/notices.md).

### Review and decisions

Submit notes for review to track approvals, requested changes, and edits made after sign-off. Record solo decisions or run team votes with deadlines, quorum, and follow-up task changes. [Decisions](docs/guide/decide.md) and [Agent notes](docs/guide/agent-notes.md).

### Calendar and statistics

Dated entries (due dates, start dates, decision deadlines, and review dates) and metric definitions are registered for views and agents to build on. Full calendar and statistics screens are tracked in the roadmap. [Calendar](Obsidian/orbit/src/modules/calendar/features.ts) and [Statistics](Obsidian/orbit/src/modules/metrics/features.ts).

### Writing and export

Write with a shared rich-text editor, draw Mermaid diagrams and heatmaps, and export notes as PDF or Word (`.docx`) files from one dialog. [Writing](docs/guide/write.md), [Diagrams](docs/guide/diagrams.md), and [Export](docs/guide/export.md).

### Sync and history

Check Obsidian Sync status in personal vaults, handle conflicts, protect private folders and deletions, and run Git sync (required for team spaces) and optional live backup on desktop through private `refs/orbit/` references. Note history views are registered in the package. [Sync](Obsidian/orbit/src/modules/sync/README.md).

### AlphainO

Ask the built-in agent directly inside notes, comments, and tasks using your own Anthropic, OpenAI, or Google API key, with estimated monthly cost limits and explicit consent before sending. Live provider calls have so far been tested only with stand-ins. [Agent accounts](Obsidian/orbit/src/modules/auth/README.md).

### One operation for people and agents

Buttons, commands, and agent tool calls pass through the same operation registry and permission checks. People confirm votes, approvals, conclusions, and work acceptance, and every write records who initiated it. [Kernel guide](Obsidian/orbit/src/kernel/README.md).

Work still in progress or planned is tracked in [Development milestone 1](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1).

## Why it is built this way

- Your notes stay ordinary Markdown files in your vault. Orbit stores its own structured records inside `Orbit/log/` and `Orbit/private/log/`, and removes nothing from your notes if you disable the plugin.
- Everything runs locally first. Tasks, comments, decisions, review, and export need no Orbit server. Unsent drafts and the local index sit outside the vault in this device's IndexedDB.
- Sync is optional for personal vaults: use Obsidian Sync, optional Git sync and live backup on a computer, both, or neither. Team spaces require Git; Obsidian Sync is for personal vaults only.
- One plugin replaces separate Team and Personal packages. When you work alone, Orbit hides colleague lists, assignment controls, and voting rules instead of asking you to choose a second installer.

## Installation in three steps

> Install this development build only in a new, empty test vault. Do not copy it into a vault with real notes, and do not enable earlier Orbit plugins in the same vault.

1. Unpack the release zip (to get an `orbit` folder with `main.js`, `manifest.json`, and `styles.css`), or build from source with Node.js 22.19 or newer:

   ```sh
   npm ci --ignore-scripts && npm run build
   ```

   The built files are written to `Obsidian/orbit/dist/`.
2. Copy the `orbit` folder containing those three files into `<vault>/.obsidian/plugins/`.
3. Open Obsidian, go to Settings then Community plugins, turn off Restricted mode, reload plugins, and enable Orbit in Obsidian.

For full step-by-step instructions, see [Install Orbit](docs/install.md) and [Start with Orbit](docs/guide/start.md).

## The first ten minutes

Open the command palette (`Cmd+P` on macOS, `Ctrl+P` on Windows and Linux) and type `orbit`:

1. Choose "Open the board", press **New task**, enter a title (the due date defaults to seven days ahead), and press **Create**.
2. Open a task, change its status or mark it complete, and press **Undo** in the notice to confirm changes revert cleanly.
3. Select a few words in a note, run "Comment on the selection or the note", write a comment, and leave a reply unsent to verify drafts survive a restart.
4. Run **New decision**, add two or three options, choose one, and confirm the outcome.
5. Open a note and run "Submit for review" to see the review row at the top of the page.
6. Run "Export this note" and choose PDF or Word document.
7. Optional: open Settings, select Orbit in Obsidian then Agent, connect an Anthropic, OpenAI, or Google API key, approve the sending disclosure, and ask `@AlphainO` a question on a throwaway note.

## Platforms and requirements

Orbit requires Obsidian `1.15.0` or newer (`isDesktopOnly: false`). Building from source requires Node.js `>=22.19.0`; GitHub workflows run Node.js `26`.

| Platform | Minimum requirement | Current verification status |
| --- | --- | --- |
| macOS | Obsidian `1.15.0` or newer | Tested in Obsidian `1.16.2` (desktop, Chinese and English, light and dark). |
| Windows | Obsidian `1.15.0` or newer | Install, restart, and crash recovery checked; CI workflow configured; full interactive walkthrough ongoing. |
| iPhone (iOS) | iOS `17.4+` (ES2024, Web Locks) and Obsidian `1.15.0+` | Checked in Obsidian mobile mode; real device check pending. |
| iPad (iPadOS) | iPadOS `17.4+` (ES2024, Web Locks) and Obsidian `1.15.0+` | Checked in Obsidian mobile mode; real device check pending. |
| Linux | Obsidian `1.15.0` or newer | Not yet verified in Obsidian Desktop. |
| Android | Current WebView (ES2024, Web Locks) | Deferred until further notice; no device tests run. |

<!-- markdownlint-disable-next-line MD033 -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/board-phone-dark.png">
    <img src="docs/assets/readme/board-phone-light.png" alt="Orbit in Obsidian task board at 390 px phone width showing synthetic tasks" width="240">
  </picture>
</p>

<!-- markdownlint-disable-next-line MD033 -->
<p align="center"><sub>Task board at 390 px viewport (synthetic vault data, captured 2026-12-29).</sub></p>

## How it is built

<!-- markdownlint-disable-next-line MD033 -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/architecture-en-dark.svg">
    <img src="docs/assets/readme/architecture-en-light.svg" alt="Orbit in Obsidian architecture diagram showing callers, the unified operation and access layer, separate shared and private vault logs, local IndexedDB and keychain storage, sync carriers, and model API boundary" width="680">
  </picture>
</p>

Every button, command, and AlphainO tool call enters one operation and access layer before touching any record. That layer enforces visibility, dry-run confirmations, undo, and the rule that people confirm final acts. Team spaces require Git, and private records under `Orbit/private/` stay on the device where they were written instead of being shared with teammates. Obsidian Sync is for personal vaults, where it carries `Orbit/private/` across your own devices. For internal module boundaries and build commands, see the [architecture overview](docs/architecture.md), [package README](Obsidian/orbit/README.md), and [kernel guide](Obsidian/orbit/src/kernel/README.md).

## Privacy in five lines

1. Notes remain Markdown files in your vault; Orbit records live in `Orbit/log/` (shared) and `Orbit/private/log/` (private), and unsent drafts stay outside the vault in this device's IndexedDB.
2. Folder separation is not encryption: Orbit keeps `Orbit/private/` out of team Git sync, but manually sharing a vault folder or an uncleaned Git history exposes prior contents of `Orbit/private/`.
3. Network requests and child processes stay off until you enable a feature that needs them, such as Git sync, GitHub, or AlphainO.
4. Model API keys live only in Obsidian's device keychain (which other plugins in the same vault can read) and never enter the vault or sync; prompts go directly to your chosen provider only after you approve the disclosure and within your estimated monthly cap.
5. Optional usage reporting (`Obsidian/orbit/src/modules/telemetry/` and the `127.0.0.1` collector `Obsidian/orbit/server/telemetry/pulse.ts`) lives in this repository and is excluded from default community builds; no public server is open. Full details stand in [docs/privacy.md](docs/privacy.md).

## Documentation, roadmap, and community

| Topic | Link |
| --- | --- |
| Document index | [docs/README.md](docs/README.md) |
| Install | [docs/install.md](docs/install.md) |
| Update and migration | [docs/update.md](docs/update.md) |
| Privacy | [docs/privacy.md](docs/privacy.md) |
| Troubleshooting and FAQ | [docs/troubleshooting.md](docs/troubleshooting.md), [docs/faq.md](docs/faq.md) |
| Team guide | [docs/team.md](docs/team.md) |
| Maintainer guide | [docs/maintainers.md](docs/maintainers.md) |
| Settings guide | [docs/guide/settings.md](docs/guide/settings.md) |
| Package and build guide | [Obsidian/orbit/README.md](Obsidian/orbit/README.md) |
| Roadmap | [ROADMAP.md](ROADMAP.md), [Development milestone 1](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1) |
| Releases and changelogs | [CHANGELOG.md](CHANGELOG.md), [docs/releases.md](docs/releases.md) |
| Contributing | [CONTRIBUTING.md](CONTRIBUTING.md) |
| Governance and maintainers | [GOVERNANCE.md](GOVERNANCE.md), [MAINTAINERS.md](MAINTAINERS.md) |
| Support | [SUPPORT.md](SUPPORT.md) |
| Rules for coding agents | [AGENTS.md](AGENTS.md) |
| Code of conduct | [.github/CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md) |
| Security policy | [.github/SECURITY.md](.github/SECURITY.md) |
| License | [MIT License](LICENSE) |
| Notices and trademarks | [NOTICE.md](NOTICE.md), [TRADEMARKS.md](TRADEMARKS.md) |
| Third-party notices | [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), [THIRD_PARTY_NOTICES.txt](Obsidian/orbit/THIRD_PARTY_NOTICES.txt) |

### Roadmap

Planned work, milestones, and directory submission status stand in [ROADMAP.md](ROADMAP.md) and [Development milestone 1](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1).

### License

Orbit in Obsidian is released under the [MIT License](LICENSE). Attribution notices live in [NOTICE.md](NOTICE.md) and trademark terms in [TRADEMARKS.md](TRADEMARKS.md). Bundled dependencies and static language data (including Unicode Unihan `18.0.0` and opencc-data TSCharacters `1.4.2`) are summarized in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), with full license texts in [`Obsidian/orbit/THIRD_PARTY_NOTICES.txt`](Obsidian/orbit/THIRD_PARTY_NOTICES.txt).

### Acknowledgments

Thank you to Alphainfix, founding member of Orbit and author of [AlphainO](https://github.com/Alphainfix/AlphainO), for the red panda mascot 美美 documented in the [asset notes](docs/assets/readme/README.md) (written redistribution consent is tracked on the release checklist). Thank you to the [Obsidian](https://obsidian.md/) community and to the maintainers of the open-source libraries listed in the third-party notices.
