# Orbit Tools

English | [简体中文](./README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/translator?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/translator)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Integrations](https://img.shields.io/badge/integrations-Pi%20%7C%20Claude%20Code%20%7C%20Obsidian-8A2BE2)](#tools)
[![Documentation](https://img.shields.io/badge/docs-English%20%7C%20Simplified%20Chinese-blue)](CONTRIBUTING.md#language-and-documentation-policy)

**Small, practical tools for everyday work with AI agents.**

Orbit Tools is a collection of independent utilities from [Orbit Labs](https://github.com/Orbit-Labs-AI). Each one solves a concrete problem in everyday AI-assisted work, such as smoother interaction with AI, extending an agent, richer notes, or removing repetitive steps. Every tool lives in its own directory with its own installer, configuration, tests, and documentation in English and Simplified Chinese, so you can use one without adopting the rest.

## Tools

| Tool | What it does | Works with | Documentation |
| --- | --- | --- | --- |
| [Translator](Hooks/translator/) | Write prompts in Chinese and send English to the model; optionally read each answer in Chinese. Original prompts and display translations stay out of model context | Pi, Claude Code | [English](Hooks/translator/README.md) · [简体中文](Hooks/translator/README.zh-CN.md) |
| [Orbit Cards](Obsidian/tweet-card/) | Paste a link on its own line and see it as a card: an X post with its text, uncropped media, quoted post, link preview, poll, article or Community Note, and, for links titled "card", GitHub issues, pull requests, repositories and commits and other web pages. Formerly Tweet Card; part of the Team edition of Orbit in Obsidian from 0.0.6 on | Obsidian | [English](Obsidian/tweet-card/README.md) · [简体中文](Obsidian/tweet-card/README.zh-CN.md) |
| [Diagrams](Obsidian/diagrams/) | Mermaid diagrams in calm colours read from the current theme, natively in light and dark mode, sized to their space, with a full-size view with zoom and pan and a heatmap diagram type. Part of the Team edition of Orbit in Obsidian from 0.0.5 on | Obsidian 1.14+ | [English](Obsidian/diagrams/README.md) · [简体中文](Obsidian/diagrams/README.zh-CN.md) |
| [Orbit Split View](Obsidian/split-explorer/) | Split the file explorer into Human and Agent with the same folders and no new ones, in three sidebar panes, two tiers of top-level folders each chosen by one row of icons and Agent below (formerly Split Explorer); records and AI audits have views of their own, dated names list newest first; notes are sorted by a property, other files and folders by rules; drops move items into the folder under the pointer, archiving keeps the folder path, hidden items such as `.claude` are shown in the Agent section by default, and Git-syncable history undoes every drop and keeps saved restore points. Part of the Team edition of Orbit in Obsidian from 0.0.3 on | Obsidian (desktop) | [English](Obsidian/split-explorer/README.md) · [简体中文](Obsidian/split-explorer/README.zh-CN.md) |
| [Orbit Identity](Obsidian/orbit-identity/) | Git identity, aliases and colored mentions, managed member folders, guarded attribution and structural Markdown indexes | Obsidian (desktop) | [English](Obsidian/orbit-identity/README.md) · [简体中文](Obsidian/orbit-identity/README.zh-CN.md) |
| [Orbit Board](Obsidian/orbit-board/) | Status-based personal tasks and subtasks, rich mention rows, grouped decisions and inline threaded discussions | Obsidian + Orbit Identity | [English](Obsidian/orbit-board/README.md) · [简体中文](Obsidian/orbit-board/README.zh-CN.md) |
| [Orbit Decisions](Obsidian/orbit-decisions/) | Markdown/slash decisions, member proposals, attributed ballots/Other and explicitly applied outcomes | Obsidian + Orbit Identity | [English](Obsidian/orbit-decisions/README.md) · [简体中文](Obsidian/orbit-decisions/README.zh-CN.md) |
| [Orbit Comments](Obsidian/orbit-comments/) | Sticky-note comments in a margin beside the text with live Markdown/LaTeX, selection comments, member-colored stacked underlines, like/dislike, and the comment service behind Board and Decisions threads | Obsidian + Orbit Identity | [English](Obsidian/orbit-comments/README.md) · [简体中文](Obsidian/orbit-comments/README.zh-CN.md) |
| [Orbit Notify](Obsidian/orbit-notify/) | Native macOS/Windows banners from read-only Git activity (mentions including `@all`, comments, edits, decision results), Orbit reminders and agent review requests; a two-section inbox, folding, snooze and local deduplication | Obsidian desktop + Orbit Identity | [English](Obsidian/orbit-notify/README.md) · [简体中文](Obsidian/orbit-notify/README.zh-CN.md) |
| [Orbit Sync](Obsidian/orbit-sync/) | Desktop Git sync for a shared vault: commit, fetch, merge simultaneous edits without conflict markers and push in one cycle, with conflict records and the team's shared plugin settings | Obsidian desktop + Orbit Identity | [English](Obsidian/orbit-sync/README.md) · [简体中文](Obsidian/orbit-sync/README.zh-CN.md) |
| [Orbit Projects](Obsidian/orbit-projects/) | Project folders of a team vault bound to GitHub repositories: issues and pull requests in Obsidian, shown at once from this device's saved lists, one-step actions and reviews with your own GitHub account, review requests in Orbit Notify, and final pages published as pull requests; nothing from GitHub is written into the vault. Part of the Team edition of Orbit in Obsidian from the 0.1.0 development builds on | Obsidian desktop + Orbit Identity | [English](Obsidian/orbit-projects/README.md) · [简体中文](Obsidian/orbit-projects/README.zh-CN.md) |
| [Orbit in Obsidian Personal](Obsidian/orbit-personal/) | Five plugins for one person's vault: tasks, reviews of pages that agents wrote, to-dos with due-date banners, a view of what changed in the vault, the file explorer split into Human and Agent, and an export to PDF that looks like the note on screen. No accounts, no names, no Git | Obsidian desktop 1.14+ | [English](Obsidian/orbit-personal/README.md) · [简体中文](Obsidian/orbit-personal/README.zh-CN.md) |
| [Pi Metrics](Pi/pi-metrics/README.md) | Activity TTFT/TPS and a performance-first single-line footer; opt-in child/other-agent observations, native usage and separate Translator receipt subtotals | Pi 1.1.0+ | [English](Pi/pi-metrics/README.md) · [简体中文](Pi/pi-metrics/README.zh-CN.md) |
| [pi-notify](Pi/pi-notify/README.md) | Native macOS banners by default, optional sound/bell, a Pi adapter and the shared native module used by Orbit Notify; OS permissions govern visibility | macOS 12+, Python 3.10+; adapter 0.0.7 verified on Pi 1.6.1; desktop JS adapter | [English](Pi/pi-notify/README.md) · [简体中文](Pi/pi-notify/README.zh-CN.md) |
| [Rich Markdown (richmd)](Pi/rich-markdown/) | Rich Markdown/math, local input assistance and zoomable diagrams/images, plus private previews; saved messages stay unchanged | Pi; runtime API/conflict checks (1.7.0 verified) | [English](Pi/rich-markdown/README.md) · [简体中文](Pi/rich-markdown/README.zh-CN.md) |
| [Pi Antigravity](Pi/pi-antigravity/) | Antigravity (`agy`) ACP/stream-json provider for Pi with real-time mid-turn steering delivery, codemode/MCP bridging and non-destructive legacy migration | Pi 1.5.1+ (1.7.0 verified), `agy` CLI | [English](Pi/pi-antigravity/README.md) · [简体中文](Pi/pi-antigravity/README.zh-CN.md) |

### Translator

You type in Chinese; your agent's model receives clear English. Answers stay in English for the model and, if you want, also appear in Chinese for you.

Version **0.7.4** requires and follows **Pi 1.7.0** and **Claude Code 2.1.334**: a Pi prompt with images shows its original again, and support for older hosts ends (they keep 0.7.3). Verified on **unmodified official Pi 1.7.0** and Claude Code CLI **2.1.334** with local fixtures on **2026-12-03**, without changing preferences or requiring a Pi core patch. GitHub and npm publication are separate from local verification; existing installations do not update automatically. See the [verification and limits](Hooks/translator/docs/testing.md#verification-record-for-074).

- **Translates before sending.** Chinese prose is translated in a separate, isolated request; English passes through untouched.
- **Keeps contexts apart.** Your original text and any Chinese answers are display-only records that the model never reads.
- **Protects code and data before translation.** Recognized code, math, links, filenames, paths and identifiers are excluded from language detection and masked before either translation direction. Literals are restored byte for byte; no post-translation language review or repair call blocks retained names.
- **Shows both texts together.** Pi displays your original Chinese after the translated user prompt is delivered, not while steer/follow-up input is queued. Claude Code keeps its synchronized display under the English prompt, restored when you resume a session.
- **Unified settings.** `/translator` opens a native five-option panel: input, instruction, output, translator model and thinking. Existing toggle rows and shortcuts stay synchronized; model and thinking changes affect only the translator.
- **Fails safe.** If a prompt cannot be translated, it is not sent; if an answer cannot be translated, the original stays as it is.
- **Reuses work.** An identical prompt reuses its earlier translation instead of calling a model again, even after changing the translator model.

Quick start:

```sh
git clone https://github.com/Orbit-Labs-AI/Orbit-Tools.git "Orbit Tools"
cd "Orbit Tools/Hooks/translator"
./install.sh
```

Then restart your agent and see the [Translator guide](Hooks/translator/README.md#quick-start) for commands and settings. The [changelog](Hooks/translator/CHANGELOG.md) lists what changed in each version.

> Isolated does not mean offline: the text being translated is sent to your configured model provider, and originals and translations are stored on your machine in plain text. See [Data and privacy](Hooks/translator/README.md#data-and-privacy).

### Orbit Cards

An Obsidian plugin for notes that cite posts and pages, formerly Tweet Card (the plugin ID stays `orbit-tweet-card`). Paste a link on its own line and it becomes a card, in Live Preview and in Reading view.

- **Cards only where you want them.** An X post link that stands alone becomes a card, and so does any link titled `card`; links inside sentences and links in code stay ordinary links, and each card's menu turns it back into a link.
- **The whole post, uncropped.** Author, text with links, photos, videos and GIFs shown whole in their own proportions, quoted posts, link previews, polls, X Articles and Community Notes.
- **GitHub and web pages too.** Issues, pull requests, repositories and commits (through Orbit Projects when it is enabled), and other https pages with their title and description. A pasted URL becomes a short link.
- **Yours to adjust.** A settings page with a live preview controls width, media height, colours, density, language, what each card shows and how much is cached.
- **Light and local.** No dependencies; the suite's builder bundles its sources from `src/`. Requests go out only for cards near the view, and the cache stays on your device.

Quick start:

```sh
node "Orbit Tools/Obsidian/orbit-collab-core/build.mjs"
cd "Orbit Tools/Obsidian/tweet-card"
./install.sh /path/to/vault
```

Then turn on **Orbit Cards** in **Settings → Community plugins**. In a team vault that runs the Team edition of Orbit in Obsidian, such as TeamHub, the suite installs and updates it instead. The [Orbit Cards guide](Obsidian/tweet-card/README.md) covers usage and settings, and the [changelog](Obsidian/tweet-card/CHANGELOG.md) lists what changed in each version.

### Orbit Split View

An Obsidian plugin for vaults shared with AI agents, formerly Split Explorer. The file explorer becomes two sections, Human and Agent, in three panes: an upper and a middle pane, each with one row of icons for its own top-level folders, and the Agent pane below (or, in the Two lists layout, Agent sits below Files).

- **No new folders.** Both sections show the vault's real folders; each lists only its own files and the folders that lead to them.
- **Sorted by property or rule.** A note with `workspace: agent` goes to Agent, and rules written like `.gitignore` send folders and other files there. Everything else is Human.
- **Tiers instead of a pile of folders.** In each of the upper and middle panes, icons for its own top-level folders list one of them as the pane's root, without changing the other pane; dated names list newest first; in the member root (`团队`) your own folders open. Records and AI audits and research, named by `record:` and `audit:` lines, are left out of the list and have views of their own behind two header buttons.
- **Dragging works as in Obsidian.** Drop files or folders on a folder in the list, or on a folder's icon, and they move into that folder on disk, with links updated; they stay in the section they were dropped in. Drop them on the Agent icon (or a section's label in Two lists), or right-click → **Move to Agent section**, to change only their section. Agents can file their own notes by setting the property.
- **Archiving keeps the folder path.** Items dropped into `Archive` (or archived from their menu) go to `Archive/<their path>`, reusing archived folders that exist; no folder is created twice, and every drop can be undone.
- **Hidden items in Agent.** Files and folders whose names start with a dot, such as `.claude`, `.agents` or `.github`, are shown in the Agent section by default; each can be shown in either section or hidden.
- **Shared and undoable.** Vault rules live in `.split-explorer`, with recorded changes and restore points in `.split-explorer-history/`. Track these files with Git to share them; undo protects later edits, and restores show a preview.
- **Still Obsidian's explorer.** Right-click pane options (**New folder**, sort orders including natural date-prefix order, **Collapse all**, **Expand all**, **Auto-reveal current file**), 26 px horizontally scrollable folder icons with full folder menus, drag and drop with its folder highlight, renaming and Iconic icons work in every view.
- **Part of the Orbit suite.** With the Orbit plugins it follows Identity's language and the member's GitHub login (also to open the member's folders), and Orbit Sync's team settings (such as the maintainers' hidden-item choice) reach every device; on its own it works as before.

Quick start:

```sh
node "Orbit Tools/Obsidian/orbit-collab-core/build.mjs"
cd "Orbit Tools/Obsidian/split-explorer"
./install.sh /path/to/vault
```

Then turn on **Orbit Split View** in **Settings → Community plugins**. The [Orbit Split View guide](Obsidian/split-explorer/README.md) covers rules, settings and limitations, and the [changelog](Obsidian/split-explorer/CHANGELOG.md) lists what changed in each version.

### Orbit collaboration plugins

Ten separate plugins work together over [`Obsidian/orbit-core`](Obsidian/orbit-core/README.md) (shared zero-dependency runtime, UI widgets, standalone CSS layers, bundler and CLI transport) and [`Obsidian/orbit-collab-core`](Obsidian/orbit-collab-core/README.md) (versioned collaboration protocol, builder and local agent router). Identity supplies attribution, folder ownership rules and reminders, Board supplies multi-view task coordination, Decisions supplies decentralized voting, Comments supplies sticky-note margin discussions and inline Git change rails, Notify turns Git activity and the inbox into native system banners and calibrated team analytics, Sync commits, merges and pushes the vault through Git and shares the team's configuration, Orbit Split View splits the file explorer into Human and Agent sections, Diagrams draws Mermaid diagrams in the theme's colours, sized to their space, Orbit Cards (formerly Tweet Card) shows X posts, GitHub items and web pages as cards, and Orbit Projects binds project folders to GitHub repositories with zero-config Git-identity auto-connection. Git distributes immutable event files and the three built files per plugin (`main.js`, `manifest.json`, `styles.css`, with standalone `orbit-core-styles` layers bundled into each plugin). Identity, device bindings and delivery receipts stay on each device; what one GitHub account must see the same everywhere (read marks, archived to-dos, reminder receipts, open tabs) follows the account to each of its devices as account state.

Comments shows threads as sticky notes in a margin beside the text, with selection actions without right-click, live Markdown/LaTeX, identity-colored underlines that stack for overlapping authors, and shared like/dislike, replies and resolution across document/task/decision threads. Suggested shortcut: **Mod+Shift+M**. Uncertain source mappings are refused, not guessed. Notify reads Git history without writing it and raises one grouped native banner when other members mention you (including `@all`), comment on or edit your text or pages, reply to you or record a decision result; it also delivers reminders and agent review requests, folds bursts, supports snooze and never falls back to a centered dialog. Permission and Focus settings still govern visibility. Every device of one account shows the same activity history, and a new device loads the last 30 days quietly. While a member is still editing a section, the text syncs within seconds but the notification waits until the edit is finished, and others see "@x is editing" on the note. Plugin settings are team settings shared from the maintainers' devices and applied live, the maintainers' sidebars become the team layout at startup, and conflicts show as one concise card from your side (**Keep mine** · **Use @x's** · **Keep both**). When a release is installed, every member gets an update to-do with a copyable agent prompt. **Acceptance is incomplete:** an isolated Obsidian check passed on 2026-10-20, but visible OS banners, Windows and real two-device sync remain unverified; see the [verification record](docs/orbit-upgrade-verification.md).

All ten plugins default to Simplified Chinese, with English selectable in Identity. New formal tasks preserve their source content and live in personal Markdown documents; permissions are local collaboration guards, not repository ACLs.

Read the full **[Product Documentation Library](docs/README.md)**: [English Product Guides](docs/human/en-US/orbit-collab/index.md), [简体中文产品指南](docs/human/zh-CN/orbit-collab/index.md), and [Agent & Engineering Specifications](docs/agent/orbit-collab/README.md).

The plugins are released together as the suite **Orbit in Obsidian Team**, latest version release **0.0.9** (Identity, Board and Decisions 0.0.9; Comments, Notify and Sync 0.0.8; Orbit Split View 0.0.7; Diagrams 0.0.2; Orbit Cards 0.0.5; and Orbit Projects 0.0.1 in the **0.1.0-dev.12** development builds on `orbit-collab`). The suite version and the plugin versions of each release are in [`suite.json`](Obsidian/orbit-collab-core/suite.json); a plugin's version rises only when its shipped files change ([version rules](docs/releases.md#orbit-collab-versions)). This implementation adapts Linear/Notion patterns, not their complete feature sets. Git identity is not authentication, sync is not real-time, and outcomes are explicit owner decisions. See the [shared design, references, build, checks and trust limits](Obsidian/orbit-collab-core/README.md). Build and check without dependency downloads:

```sh
pnpm --dir Obsidian/orbit-collab-core run build
pnpm --dir Obsidian/orbit-collab-core test
```

The test command checks that the committed bundles match their sources and runs the offline suites of both cores and all ten plugins in one run ([development conventions](Obsidian/orbit-collab-core/docs/development.md#testing-rules)).

Use the installers only for an authorized vault. From 0.1.0 a release carries one-step installers: download `orbit-installer-macos-linux.zip` or `orbit-installer-windows.zip` from the release page, unpack it and open **Install-Orbit.command** (macOS), **Install-Orbit.cmd** (Windows) or `install.sh` (Linux). It chooses the vault from those that Obsidian knows, verifies every download against the release's `SHA256SUMS` before it writes, keeps each plugin's `data.json`, needs no administrator rights and restores the vault when a step fails ([details](Obsidian/orbit-collab-core/README.md#build-install-and-distribution)). The checksums come from the same release as the archives, so they show that a download is complete and undamaged, not who published it. The release also carries each plugin's built files as `<plugin id>-<version>.zip`; there is no Community Plugins listing.

### Orbit in Obsidian Personal

Five plugins for one person's vault: Orbit Board (tasks and reviews), Orbit Notify (to-dos, due-date banners, notices from agents and **My activity**, a view of what changed in the vault, with a statistics board), Orbit Split View, Orbit PDF (an export to PDF that looks like the note on screen, Chinese text included) and the record service behind them. Every task, review and notification belongs to the one person who uses the vault, so nothing in it names a person: no accounts, no `@`, no shared features. The vault does not have to be a Git repository, no plugin can start a process, and syncing stays with what you already use. Everything the plugins keep in the vault is in one folder, `Orbit/`. A vault runs either Orbit in Obsidian Personal or Orbit in Obsidian Team, never both.

[**0.0.8**](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-personal-v0.0.8) is the current release. Since 0.0.2 Orbit in Obsidian Personal has its own source tree; it was derived from Orbit Collab 0.1.0-dev.6 and no longer follows it.

```sh
cd "Orbit Tools/Obsidian/orbit-personal"
node build.mjs
node install.mjs "/path/to/your vault" --enable
```

The [Orbit in Obsidian Personal guide](Obsidian/orbit-personal/README.md) covers what each plugin does, what the plugins write in a vault, their settings and their limits; the [design](Obsidian/orbit-personal/docs/design.md) holds the rules of the product and its storage.

### Pi Metrics

A local Pi extension with activity TTFT that stays fixed across tool rounds, effective TPS estimating decode speed from reported output (including reasoning) over first-observed-token-to-completion time, excluding each request's TTFT, and a separate real-time approximate observed-stream rate. The performance-first one-line layout also shows explicitly instrumented child/other-agent TTFT/TPS. The shipped subagent details expose usage but not request clocks: those reports remain usage-only until their dispatcher uses the documented bridge; parent tool wall time is never substituted. Versioned session records retain individual requests, activity/tool timings and all sampled observations without downsampling or extra model calls. Its footer shows context, cache and native whole-session usage/cost; performance follows the current branch. Unobservable hidden-thinking details remain unknown: these are client-observed estimates, not exact server TTFT or decode-speed measurements.

**0.0.11** Antigravity/agy bridge models (ACP and `-p`/stream-json) resolve canonical catalog pricing from Pi's model registry without pricing free local models, exclude synthetic ACP Gate-B `toolUse` estimates from totals/cache HIT, and retain the active branch's latest real cache HIT across parked `toolUse` turns in both the footer and `/metrics`.

Requires Pi 1.1.0+ and Node.js 22.19+; the candidate is checked on the unmodified official Pi 1.5.1 and 1.5.0 SDKs. Host peers come from Pi, with no bundled Pi, separate dependency installation or build. **First public npm distribution is prepared** under `@orbit-labs-ai/pi-metrics`, alongside GitHub; publication is not yet confirmed. After the maintainer verifies npm availability:

```sh
pi install npm:@orbit-labs-ai/pi-metrics@0.0.11
```

The version is pinned. Before publication, or to try the source for one invocation from the repository root:

```sh
pi -e ./Pi/pi-metrics/index.ts
```

Existing local copies do not auto-update: remove their exact registration when idle before switching to npm, or register a fresh stable copy outside the branch-switching checkout. Never load two copies. The allowlisted npm tarball includes `translator.ts` and a local MIT license, not tests, logs, personal runtime data, generated host declarations or bundled dependencies. See the [Pi Metrics guide](Pi/pi-metrics/README.md) for installation/removal, metric definitions, footer conflicts, privacy and validation limits, and the [changelog](Pi/pi-metrics/CHANGELOG.md) for version history.

### Rich Markdown (richmd)

**Rich Markdown 0.0.14** Clears all remaining static-analysis errors and warnings across every TypeScript module, ESM worker and helper script (inert `DOMParser` SVG parsing, static literal regexes, explicit `URL`/`JSON.parse` guards, and `WeakKey` surface hooks) while preserving 0.0.13's direct Rex Kitty graphics and `[Image #N]` rich input support.

[Rich Markdown **0.0.7**](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/rich-markdown-v0.0.7) adds block-oriented rich input with source reveal, local list/pair/math completion, an opt-in separate draft dock, and full-engine Mermaid/image previews with a zoom/pan viewer. Mermaid uses installed local Chrome/Chromium without downloading a browser; pixel previews need direct Ghostty/Kitty. Fullscreen wheel/buttons and keyboard controls are supported, not native pinch. Rendering remains display-only; typing assistance explicitly edits draft text. Physical-terminal graphics, IME and Linux execution remain unverified.

Existing installations do not update automatically. For **0.0.10**, **0.0.9**, **0.0.8**, older releases or **local 0.0.7 candidates**, choose either [npm migration](Pi/rich-markdown/README.md#npm-installation-and-upgrades) or a [fresh-directory source upgrade](Pi/rich-markdown/README.md#upgrading-from-006-or-a-local-007-snapshot). Remove/replace only the old registration, preserve filters and the old stable source for rollback, and never load both copies. Stop sessions using a managed npm copy before upgrading it. A matching local version number is not proof that release features or fixes are installed; bare `pi update` updates Pi itself, not just this extension.

The read-only status overlay and explicitly approved guided installation from 0.0.6 remain available. The first repository source, **0.0.4**, was imported under `Pi/rich-markdown`. The original local README records 0.0.1–0.0.3, but their separate snapshots are unavailable; those versions remain documented history, not fabricated tags. After npm version **0.0.14** is published, a first installation with Pi's default npm backend is (check for existing registrations first):

```sh
pi list
npm_config_ignore_scripts=true pi install npm:fhgs-pi-rich-markdown@0.0.14
```

The npm package omits tests, developer/installer scripts, credentials, history and logs; the guided installer and fully locked dependencies remain source-snapshot options. These commands require publication; preparing this release does not publish it or change live installations. See the [Rich Markdown guide](Pi/rich-markdown/README.md) for npm/source installation, upgrades and removal outside Git, `/rich-markdown` commands, automatic local-image reads, privacy, compatibility and visual-test limits; see the [changelog](Pi/rich-markdown/CHANGELOG.md) for the complete recorded version sequence.

### Pi Antigravity

**Pi Antigravity 0.0.1** (`@orbit-labs-ai/pi-antigravity`) is Orbit Labs' independent Antigravity (`agy`) provider for Pi over official ACP (`agy acp`, default) or `stream-json`, forked from `@estebanforge/pi-antigravity-bridge@1.17.2` with selective upstream tracking documented in [docs/upstream.md](Pi/pi-antigravity/docs/upstream.md). It injects Pi mid-turn steering messages (text and attached images) directly into resolving MCP tool results, migrates legacy `~/.pi/agent/antigravity-bridge/` state atomically without overwriting or deleting old files, and exposes `/agy` controls plus `AskAntigravity`.

Install a release copy outside the branch-switching repository (for example `~/.local/share/orbit-tools/pi-antigravity-0.0.1`) and register only one Antigravity provider in `~/.pi/agent/settings.json`. See the [Pi Antigravity guide](Pi/pi-antigravity/README.md) for setup, migration, configuration, privacy and removal, and the [changelog](Pi/pi-antigravity/CHANGELOG.md) for release notes.

## Repository layout

The canonical GitHub repository and checkout directory are `Orbit-Labs-AI/Orbit-Tools` and `Orbit Tools`: Orbit Labs names local folders with spaces, while GitHub names keep their hyphens. Older lowercase GitHub links still resolve; rename an existing `Orbit-Tools` checkout instead of creating a second one.

```text
Orbit Tools/
├── README.md, README.zh-CN.md   # This overview, in English and Simplified Chinese
├── CONTRIBUTING.md              # How to contribute; documentation policy
├── AGENTS.md                    # Instructions for AI coding agents working in this repository
├── LICENSE                      # MIT license
├── Hooks/
│   └── translator/              # Translator: source, installer, documentation and tests
├── Obsidian/
│   ├── orbit-core/              # Shared foundation: runtime, UI, styles, bundler and CLI transport
│   ├── orbit-collab-core/       # Suite manifest, collaboration protocol, builder and agent router
│   ├── orbit-identity/          # Identity, member cards, folder ownership and new-note attribution
│   ├── orbit-board/             # Shared multi-view task board and discussion
│   ├── orbit-decisions/         # Markdown voting and decision controls
│   ├── orbit-comments/          # Margin notes, discussion threads, reactions and change rail
│   ├── orbit-notify/            # Git activity, native desktop banners, inbox and team analytics
│   ├── orbit-sync/              # Desktop Git sync, merging and shared plugin settings
│   ├── orbit-projects/          # Orbit Projects: project folders bound to GitHub repositories
│   ├── orbit-personal/          # Orbit Personal: five plugins for one person's vault, with their own sources
│   ├── diagrams/                # Diagrams (an Orbit Collab plugin): sources, installer and documentation
│   ├── split-explorer/          # Orbit Split View: sources, installer, documentation and tests
│   └── tweet-card/              # Orbit Cards, formerly Tweet Card: sources, installer, documentation and tests
├── Pi/
│   ├── pi-antigravity/          # Antigravity (agy) ACP/stream-json provider with mid-turn steering
│   ├── pi-metrics/              # Pi request metrics, terminal footer, guides and tests
│   ├── pi-notify/               # macOS notifications with a Pi adapter
│   └── rich-markdown/           # Rich Markdown/math, local typing help and private previews
├── scripts/                     # Release-policy validation and offline tests
└── docs/                        # Bilingual product guides (human/en-US, human/zh-CN), agent specs and releases.md
```

Each tool is self-contained; see [docs/README.md](docs/README.md) or a tool's own documentation for its internal layout, such as the [Translator architecture](Hooks/translator/docs/architecture.md). Runtime data, including personal configuration, translation history, session logs and generated type declarations, stays on your machine and is ignored by Git.

## Development

Translator needs Node.js 22.19 or newer and has no npm dependencies to install:

```sh
cd Hooks/translator
npm run test:all
```

The tests use local model fixtures and never make paid model calls. Integration tests run the real Pi and Claude Code installed on your machine; when one is missing, its tests are skipped and reported as skipped, not passed. The [testing guide](Hooks/translator/docs/testing.md) covers the full matrix and the results recorded for the current release.

Orbit Cards' tests also need Node.js 22.19 or newer; they load its source modules, use synthetic fixtures and never contact a network:

```sh
cd Obsidian/tweet-card
npm test
```

Diagrams has no npm dependencies; `Obsidian/orbit-collab-core/build.mjs` bundles its `src/` modules into `main.js`, and its offline check needs Node.js 22.19 or newer. Rendering is also checked in an isolated test vault, as its [development and tests](Obsidian/diagrams/README.md#development-and-tests) section records:

```sh
cd Obsidian/diagrams
npm test
```

Orbit Split View's tests also need Node.js 22.19 or newer; they use stub vaults and do not need Obsidian:

```sh
cd Obsidian/split-explorer
npm test
```

Pi Metrics uses offline core, real-SDK local-provider, and renderer/lifecycle fixtures without paid calls. From the repository root:

```sh
npm --prefix Pi/pi-metrics test
npm --prefix Pi/pi-metrics run typecheck
npm --prefix Pi/pi-metrics run test:package
```

Packaging checks cover dry-run/actual tarball contents and isolated SDK loading without installation or provider calls. Tests and development scripts are not shipped in the npm package. Host-dependent tests skip when Pi is missing; actual fullscreen/regular terminal tests also need tmux on macOS/Linux. Use `npm --prefix Pi/pi-metrics run test:cli` for the isolated install/uninstall, JSON, reload and terminal checks alone. Type checking requires the Pi SDK and an existing TypeScript compiler. The [test instructions](Pi/pi-metrics/README.md#development-and-tests) cover `PI_SDK_PATH`, `PI_TSC_PATH`, verified local results and remaining desktop-terminal/provider validation.

Rich Markdown's full suite requires macOS/Linux and an installed Pi SDK with its own TUI; use `PI_SDK_PATH` for Pi 1.5.0 and available older regression hosts, without a host-version gate; required host fixtures fail rather than skip. No paid models or personal settings are used:

```sh
cd Pi/rich-markdown
npm ci --ignore-scripts --legacy-peer-deps
npm run check
npm test
npm audit --omit=dev
```

See its [verification guide](Pi/rich-markdown/README.md#verification) for host overrides and remaining visual/platform checks.

Pi Antigravity runs strict host-aware type checking, offline steering/runtime/package unit tests, and dependency audits without paid API calls:

```sh
cd Pi/pi-antigravity
npm ci --ignore-scripts --legacy-peer-deps
npm run typecheck
npm test
npm audit --omit=dev
```

See its [development and verification section](Pi/pi-antigravity/README.md#development-testing-and-verification) for `PI_SDK_PATH` / `PI_TSC_PATH` overrides and upstream tracking notes.

Repository release-policy tests: `node --test scripts/release-policy.test.mjs`.

## Branches and releases

Use separate long-lived branches: `translator`, `pi-antigravity`, `pi-metrics`, `pi-notify`, `rich-markdown`, `orbit-personal`, and `orbit-collab` (the ten Orbit collaboration plugins with their core; Orbit Split View is released here from suite 0.0.3 on, Diagrams from suite 0.0.5 on, Tweet Card, now Orbit Cards, from suite 0.0.6 on and Orbit Projects from the 0.1.0 development builds on; the former `split-explorer`, `diagrams` and `tweet-card` branches were deleted on 2026-10-29). The former `wechat-gateway` tool was extracted to the standalone `Orbit-Labs-AI/Orbit-Durable` repository on 2026-11-20. Delete a short-lived branch once it is merged into `main`. Never bundle another tool's unpublished changes into a release. Commit frequently within a tool branch. Only tested version-release PRs go to `main`, with merge commits followed by `<tool>-v<version>` tags and GitHub Releases. Agents increment **only the patch** by default; minor/major changes require explicit authorization for that exact version. See [release checks and approval](docs/releases.md). Never run a live service from a checkout whose branch is being switched.

## Contributing

Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening an issue or a pull request. In short: keep each tool self-contained, include runnable tests, keep personal data out of commits, and update the English and Simplified Chinese documentation together. Work in small pull requests made of focused commits, add each change to the tool's changelog, and release by raising only the last version number; see [Design and iteration guidelines](CONTRIBUTING.md#design-and-iteration-guidelines).

## License

[MIT](LICENSE) © 2026 Orbit Labs.
