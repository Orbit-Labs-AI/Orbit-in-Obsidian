---
added: 2026-12-29
updated: 2026-12-29
---

# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

All notable changes to Orbit in Obsidian are recorded here, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Version rules and publishing steps live in [docs/releases.md](docs/releases.md).

Starting with `0.1.0-dev.24`, Orbit in Obsidian ships as one plugin (`orbit`). Changelogs of the earlier separate plugins stay linked under [Earlier release lines](#earlier-release-lines) and are not copied here.

## [Unreleased]

- [Projects](docs/guide/projects.md) check folder privacy before lookup and stop publishing to disputed destinations. Only team maintainers can change team repositories. Agents ask before changing bindings, including the whole vault at project creation, and opening a shared project no longer counts as reading private content.

- **New team chat** shares new questions and complete answers under each member’s name. Repeated sends appear once. Only the owner can resolve conflicts. Existing private chats, instructions, drafts and attachments stay private. Orbit filters provider keys and OAuth tokens out of prompts and keeps interrupted or credential-bearing replies out of team chats.

- Memory now shows current entries, a timeline and sources. Save a selection privately, correct or undo what an agent remembered, and review an entry before sharing it.
- [Citations](docs/guide/cite.md) use ordinary Markdown footnotes with offline search, optional register and local Zotero lookup, and bibliography formatting.

Work in progress on `next` toward finishing the `0.1.0-dev.24` consolidation:

- Bringing the remaining features of the Team and Personal plugins into the unified plugin (`Obsidian/orbit/`).
- Enforcing edit rules across open notes, task moves, conflict choices and publication. Git holds restricted changes on this device and keeps a local copy before replacing them. Imported names need confirmation before they grant access.
- Finishing automatic import of earlier tasks, comments, and records into the unified store.
- Orbit now stores records in `Orbit-Ob/`. On upgrade, it copies verified records from `Orbit/` once, leaves the originals and unrelated notes in place, and reports conflicts without overwriting files. Team Git excludes both private folders.
- Ask about selected text without inserting an agent’s name, or choose **Save and ask** in a task or decision. The @ list includes team names, skills and available tools. Note checks flag unclear names and broken links.
- Import earlier notices without repeating alerts. Personal agent reports stay private, and only confirmed recipients see late Team notices in their Inbox.
- Completing settings and history pages for Git sync (required for team spaces) and real-time Git backup, remaining team collaboration features, Markdown export dialog wiring, link cards, note properties, lint rules, and the split-pane file explorer (note history, interactive note blocks, and remote agent delivery have landed on `next` awaiting walkthroughs).
- Testing AlphainO with live provider APIs, clarifying billing and API key errors, and checking that prompts for shared notes exclude private note text before the next preview ships.
- Testing the unified plugin on real Windows, iPhone, and iPad devices.
- Each member can select separate Pi subscription profiles on a computer. Pi keeps the login outside the vault. Orbit also separates API accounts and local model servers by member and device.
- On a computer, each member can choose and approve separate Google or personal server models for semantic search and result ranking. Switching the paying account stops a pending search. Turning either model off withdraws its permission without affecting the other model or chat.

### Added

- On supported computers, search by meaning offers EmbeddingGemma 2 for local use. You can check the licence and disk space, approve or stop the download, and remove the model.

### Changed

- Board search opens from the magnifying glass, Tab or `/`. An active search stays highlighted. Long view names get more room before **Filter** and **Display** lose their labels.
- On touchscreens, a task’s expand button no longer overlaps its status control. Comment boxes now have a single underline, and the send button is filled only when enabled.

### Fixed

- The consent notice now explains that a hosted model with an unknown price adds nothing to the estimate but still stops receiving requests when the monthly limit is reached.
- A local model server that needs no key now works without a cloud account. Only you can check its model list. Sending content still requires separate consent.
- Only the author can remove or merge shared memories. After joining a team, your agent can still merge private entries and forget them with your approval. Sharing or taking back a changed entry requires another review. Shared answers can use relevant lent sentences without exposing private sources, details or state errors.
- Private chat summaries now cite the selected memories instead of relying on automatic matches. Shared questions exclude those selections.
- When a colleague’s device reaches its daily request limit, the receipt names the colleague and tells you to try again after local midnight.
- A colleague’s request now omits private quotes from shared notes. Orbit also rejects stale context when a file moves, disappears, or changes sharing scope.
- After local storage is cleared, Orbit waits for you to choose an identity even if the vault has only one author. It warns about missing local drafts and no longer opens that author’s private records automatically.

## [0.1.0-dev.24] — in preparation

Development preview line. No final release tag has been published yet. Changes listed under Added and Changed reflect what is already in the fifth preview package or on `next` as of 2026-12-29; features still on branches appear under [Unreleased](#unreleased).

### Added

- **Single unified plugin**: One `orbit` plugin (`Obsidian/orbit/`) replaces the 10 legacy `orbit-collab` plugins and 8 legacy `orbit-personal` plugins, serving both solo vaults and team vaults from one package. Solo vaults hide colleague controls.
- **AlphainO built-in agent**: Newly built on `@earendil-works/pi-durable` and `@earendil-works/pi-ai`. Supports connecting Anthropic, OpenAI, or Google API keys stored in the device keychain (never written to the vault or synced), choosing a model, reviewing a sending-and-cost confirmation dialog (default monthly estimate limit of 20 USD, adjustable), and asking `@AlphainO` in notes, comments, and tasks with streaming replies, stop, and undo. Tested with stub providers only so far.
- **Tasks and planning**: Task dialog showing title, status and date summary, rich text body, expandable details, repeating tasks, and a default due date one week ahead (changeable or clearable). Board view adds a resizable **Table** view and a **Dependency graph** view.
- **Comments, decisions, and review**: Anchored note comments with drafts that persist across restarts, structured decisions with options and rationale, and note review (Submit for review, approve, or request changes).
- **Export and diagrams**: PDF and Word export combined in one window, plus diagrams, heatmaps, and folder maps.
- **Appearance and settings**: One searchable **Orbit in Obsidian** settings entry with module pages and feature toggles that keep stored data when turned off. Adds Orbit's own light and dark look alongside following the active Obsidian theme.
- **Fewer confirmations**: Reversible actions such as deleting tasks and decisions complete immediately and show an **Undo** notice in the corner.
- **Unified release and provenance checks**: Adds `draft-release.yml` for `orbit-v<version>` tags, `scripts/provenance-guard.mjs`, `scripts/public-readiness.mjs`, and automated generation and verification of third-party notices (`npm run notices` and `npm run check:notices`).

### Changed

- **Minimum Obsidian version**: Requires Obsidian `1.15.0` or later (`minAppVersion: "1.15.0"`), removing the Obsidian `1.14` fallback.
- **Single language setting**: All modules share Orbit's global language setting (English or Simplified Chinese).
- **Safe legacy switchover**: On desktop, Orbit stays asleep while earlier Orbit plugins are active, keeps legacy folders, settings, and drafts untouched, translates `hotkeys.json` entries without overwriting existing or unrelated shortcuts, reads `replaceBuiltin` and `customCss` from `orbit-pdf/data.json`, and supports returning via **Switch back to legacy plugins** ([details](docs/guide/earlier.md)). Automatic import of legacy tasks and comments is still in progress.
- **Consistent terminology**: Standardizes English and Simplified Chinese labels (such as `Vault`, `Note`, `Board`, `Thread`, `Message`, `Owner`, `Assignee`, `Maintainer`, `this device`, and American English spelling).
- **Release documentation**: Moves active release tracking to this root changelog and updates [docs/releases.md](docs/releases.md) for the single `orbit-v<version>` release line.

### Removed

Confirmed removals by owner decision on 2026-12-29 and items already retired before `0.1.0-dev.24`:

- Separate language settings for cards, diagrams, and standalone PDF export (replaced by the single global language setting).
- Separate `orbit-pdf` package, individual sub-plugin installers and wrappers, and cross-branch shared-core sync checks (replaced by the single `orbit` package).
- Resizable inbox pane heights (replaced by one list with collapsible headings) and external third-party plugin inbox providers (internal modules supply rows now, while standard interfaces stay for agents).
- Agents submitting final review verdicts on behalf of people (final verdicts stay with people).
- Git text-merge collaboration on the `.split-explorer` file (moved to per-device kernel store collections; legacy `.split-explorer` files remain readable during transition) and silently enabling a separate sync plugin.
- Legacy Obsidian `1.14` Mermaid fallback, early startup scanning of the retired hidden event folder (imported once during migration), and separate comment-service registration into Identity.
- Already-retired legacy items: `board.bases-view`, `board.old-display`, `diagram.old-crop`, `detail.old-dialog`, `split.legacy-header-controls`, `task.db-copy`, `decision.manual-result`, and unsupported `0.0.1` store / `orbit-service` formats (blocked safely before start).

### Known limitations

- Preview builds are for a new, empty test vault only. Do not install them into a vault containing important notes.
- AlphainO has not yet been tested against real Anthropic, OpenAI, or Google APIs, and does not import subscription credentials. To use a supported subscription, ask Pi on a computer. This route has only been tested with stand-ins.
- Team collaboration (members, notifications, GitHub integration, Git sync and live backup), note history, link cards, the split-pane file explorer, Markdown export, and editing posted comments are not yet available in the preview package.
- Avoid bulk note-reorganization actions until multi-file crash-safety fixes land.
- Verified on macOS with Obsidian `1.16.2` (Chinese and English, light and dark). Real-device checks on iPhone and iPad have not run yet; Windows installation and recovery were tried; Android is deferred.

## Earlier release lines

Historical changes from before the unified `0.1.0-dev.24` plugin remain in their original files:

- **Earlier Team suite (`orbit-collab`, 10 plugins)**: [Obsidian/orbit-collab-core/CHANGELOG.md](Obsidian/orbit-collab-core/CHANGELOG.md) (through `0.1.0-dev.23`, 2026-12-23), [0.0.1 to 0.0.9](Obsidian/orbit-collab-core/CHANGELOG-0.0.md), and the [0.1.0-dev.23 defect repair list](Obsidian/orbit-collab-core/CHANGELOG-0.1.0-dev.23.md).
- **Individual legacy plugins**: [Identity](Obsidian/orbit-identity/CHANGELOG.md), [Board](Obsidian/orbit-board/CHANGELOG.md), [Decisions](Obsidian/orbit-decisions/CHANGELOG.md), [Comments](Obsidian/orbit-comments/CHANGELOG.md), [Notify](Obsidian/orbit-notify/CHANGELOG.md), [Sync](Obsidian/orbit-sync/CHANGELOG.md), [Projects](Obsidian/orbit-projects/CHANGELOG.md), [Split View](Obsidian/split-explorer/CHANGELOG.md), [Diagrams](Obsidian/diagrams/CHANGELOG.md), and [Tweet Card](Obsidian/tweet-card/CHANGELOG.md).
- **Earlier Personal line (`orbit-personal`, 8 plugins)**: [Obsidian/orbit-personal/CHANGELOG.md](Obsidian/orbit-personal/CHANGELOG.md) (snapshot on this branch through `0.0.8`; `0.0.12` dated 2026-12-23 and `CHANGELOG-0.0.md` (with `CHANGELOG-0.0.zh-CN.md`) are preserved on the [`orbit-personal` branch](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/CHANGELOG.md)).
