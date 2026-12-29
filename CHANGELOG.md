---
added: 2026-12-29
updated: 2026-12-29
---

# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

All notable changes to Orbit in Obsidian are recorded here, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Version rules and publishing steps live in [docs/releases.md](docs/releases.md).

Starting with `0.1.0-dev.24`, Orbit in Obsidian ships as one plugin (`orbit`). Changelogs of the earlier separate plugins stay linked under [Earlier release lines](#earlier-release-lines) and are not copied here.

## [Unreleased]

See the [roadmap](ROADMAP.md) for work still planned.
- [Projects](docs/guide/projects.md) check folder privacy before lookup and stop publishing to disputed destinations. Only team maintainers can change team repositories. Agents ask before changing bindings, including the whole vault at project creation, and opening a shared project no longer counts as reading private content.
- PDF, Word and Markdown now share one toolbar above the preview. In narrow windows, switch between Preview and Options without leaving the export window.
- PDF export keeps the Personal edition’s extra CSS and choice of export window until you change or reset each setting. Changing the paper size keeps your place in the preview.
- Conflict review now shows which version is in the file without guessing who wrote it. If only one unnamed version matches, choose **Keep what is in the file** or **Use the other version**.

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
- After migration, team maintainers can review obsolete indexes and silent device markers in Maintenance and remove the approved files in one Git commit. A changed preview stops cleanup.

### Changed

- The [Inbox](docs/guide/waiting.md) shows one notice at a time and expands excerpts on request. [Comments](docs/guide/comment.md) keep Resolve below Reply even for multiple passages, and the phone block selector fits on one line.
- [Switching from earlier versions](docs/guide/earlier.md) keeps reviews, card positions and task completion dates. An earlier approval does not confirm the current note.
- Board search opens from the magnifying glass, Tab or `/`. An active search stays highlighted. Long view names get more room before **Filter** and **Display** lose their labels.
- The switch dialog names missing import and sync requirements. A task link can follow two earlier renames even when the task was edited later.
- Earlier daily task counts and Personal word counts carry over without sharing private writing data. Daily mention totals accept a count for each person.
- On touchscreens, a task’s expand button no longer overlaps its status control. Comment boxes now have a single underline, and the send button is filled only when enabled.

### Fixed

- Opening a team vault no longer writes an empty day of statistics on restart. Writing counts stay private until the team’s private folder policy is settled.
- Permanently erasing a record now counts and clears the follow-up questions, proposals and change plans stored on this device for the affected requests. Other requests are untouched.
- GitHub publishing now stops when Orbit cannot verify that the note, its attachments, embeds and linked files are shared. Issues, comments and reviews also check vault links before sending.
- Undo and conflict choices now respect who owns a saved board view, who leads a project, and who can change team settings. They cannot remove someone else’s review decision.
- The consent notice now explains that a hosted model with an unknown price adds nothing to the estimate but still stops receiving requests when the monthly limit is reached.
- A local model server that needs no key now works without a cloud account. Only you can check its model list. Sending content still requires separate consent.
- Only the author can remove or merge shared memories. After joining a team, your agent can still merge private entries and forget them with your approval. Sharing or taking back a changed entry requires another review. Shared answers can use relevant lent sentences without exposing private sources, details or state errors.
- Private chat summaries now cite the selected memories instead of relying on automatic matches. Shared questions exclude those selections.
- When a colleague’s device reaches its daily request limit, the receipt names the colleague and tells you to try again after local midnight.
- Undoing a checkbox on the board now leaves similar lines and later edits untouched.
- Copied board links no longer include private note or folder names or keys. Orbit tells you when it leaves out a filter.
- A colleague’s request now omits private quotes from shared notes. Orbit also rejects stale context when a file moves, disappears, or changes sharing scope.
- PDF export checks the requested pages against the final layout even when **Options** replaces **Preview**. The vault-link warning is available on both tabs.
- **Sync and backup** distinguishes Obsidian Sync, Git sync and Git backup. Pending conflicts count as decisions, not successful syncs.
- Settings keep the back button beside the page name, hide the Advanced summary when expanded and fit controls and reset labels on narrow screens. Open locks identify unlocked settings. Editable dialog titles show keyboard focus, and tablets show both resize corners.
- After local storage is cleared, Orbit waits for you to choose an identity even if the vault has only one author. It warns about missing local drafts and no longer opens that author’s private records automatically.

## [0.1.0-dev.24] — in preparation

Internal development build for isolated tests. [Read the limitations](docs/release-notes/0.1.0-dev.24.md#known-issues-and-what-is-not-ready-yet) before testing an import or team features.

### Added

- **Single unified plugin**: One `orbit` plugin (`Obsidian/orbit/`) replaces the 10 legacy `orbit-collab` plugins and 8 legacy `orbit-personal` plugins, serving both solo and team vaults from one package. Solo vaults hide colleague controls.
- **Built-in AlphainO agent**: Written anew on `@earendil-works/pi-durable` and `@earendil-works/pi-ai`. Supports API keys for 10 cloud providers (Anthropic, OpenAI, Google, DeepSeek, Moonshot AI, MiniMax, xAI, OpenRouter, Groq, and Mistral) stored in your device keychain and never synced, plus local or self-hosted OpenAI-compatible model servers (with or without a key). Adds sending-and-cost confirmation (default 20 USD monthly estimate limit), a daily remote request limit (default 20 requests), streaming `@AlphainO` replies in notes, comments, tasks, and the chat view with stop, replace or append in notes, and undo.
- **Shared team chats, remote delivery, memory, logs, and tools**: **New team chat** shares new questions and complete answers under each member's name (repeated sends appear once; only the owner resolves conflicts; existing private chats, instructions, drafts, and attachments stay private; provider keys and OAuth tokens are filtered out of prompts and shared replies). Adds cross-device remote agent delivery in shared comments, a Memory page (current entries, timeline, sources, private save, correction/undo, and review before sharing), agent logs and state views, and built-in tools and skills.
- **Tasks, projects, decisions, review, and GitHub**: Refreshed task dialog (title, status and date summary, rich text body, collapsible details, subtasks, repeat schedules, and a default due date one week ahead), Board views including resizable **Table** and **Dependency graph**, folder-based Projects, structured Decisions, human-only Note review, and GitHub issue/pull-request integration and publishing.
- In [comments](docs/guide/comment.md), follow a passage from the margin, filter threads and keep drafts across restarts. Team tools include mentions, a message board, a folding inbox, notifications, and identity and device settings.
- Use Git for sync or backup on a computer. Team spaces require Git; personal vaults can also use Obsidian Sync with Git as backup only. [Note history](docs/guide/versions.md) can show earlier versions from Git, Obsidian Sync and local recovery. Personal vaults have archive, delete and restore commands.
- Insert interactive blocks, charts, diagrams, heatmaps and templates, turn [links into cards](docs/guide/cards.md) or back, tidy [note properties](docs/guide/properties.md) and run writing checks. [Citations](docs/guide/cite.md) use Markdown footnotes with offline search, optional online or local Zotero lookup and bibliography formatting.
- [Search](docs/guide/find.md) can use local EmbeddingGemma 2 on supported computers. Review the license and available disk space before downloading, stop the download or remove the model. Remote embeddings are optional.
- See tasks and decisions on the [calendar](docs/guide/calendar.md), review changes in [Activity](docs/guide/done.md), check [writing and task totals](docs/guide/numbers.md) and set up [automation](docs/guide/automate.md).
- [Arrange the file list](docs/guide/panes.md) into collapsible panes, choose folders for each pane and return to one list without moving any files.
- Read the guide inside Orbit, check diagnostics and preview obsolete files in [Maintenance](docs/guide/lead-care.md). The community build omits the usage-data sender. A direct build with `--usage` requires [disclosure and opt-in](docs/privacy.md#usage-data) before counting or sending.
- **Appearance, settings, and undo**: One searchable **Orbit in Obsidian** settings entry with feature toggles that keep stored data when turned off, Orbit's own light and dark appearance alongside your Obsidian theme, and immediate reversible actions (such as deleting tasks and decisions) with an **Undo** notice in the corner.
- **Unified installer, release, and provenance checks**: Adds the offline desktop installer (`orbit-installer.zip`), `draft-release.yml` for `orbit-v<version>` tags, `scripts/provenance-guard.mjs`, `scripts/public-readiness.mjs`, and automated third-party notices (`npm run notices` and `npm run check:notices`).
- PDF, Word and Markdown now share one toolbar above the preview. In narrow windows, switch between Preview and Options without leaving the export window.
- Each member can select separate Pi subscription profiles on a computer. Pi keeps the login outside the vault and uses it for `@Pi`, not AlphainO. Orbit also separates API accounts and local model servers by member and device.
- On a computer, each member can choose and approve separate Google or personal server models for semantic search and result ranking. Switching the paying account stops a pending search. Turning either model off withdraws its permission without affecting the other model or chat.
- After migration, team maintainers can review obsolete indexes and silent device markers in Maintenance and remove the approved files in one Git commit. A changed preview stops cleanup.

### Changed

- **Minimum Obsidian version**: Requires Obsidian `1.15.0` or later (`minAppVersion: "1.15.0"`), removing the Obsidian `1.14` fallback.
- **Unified data root (`Orbit-Ob/`)**: Orbit now stores records in `Orbit-Ob/`. On upgrade, it copies verified records from `Orbit/` once, leaves the originals and unrelated notes in place, and reports conflicts without overwriting files. Team Git excludes both `Orbit-Ob/private/` and `Orbit/private/`.
- **Single language setting**: All features share Orbit's single global language setting (English or Simplified Chinese).
- **Legacy switchover and record import**: While earlier Orbit plugins are enabled, Orbit stays asleep so old and new versions never write together. Once awake on a computer (after disabling earlier Orbit plugins in Settings → Community plugins), Orbit translates `hotkeys.json` once without overwriting existing or unrelated shortcuts, reads saved PDF layout and format options from `orbit-pdf/data.json`, keeps legacy `orbit-decision` and `orbit-choice` blocks rendering in place, and provides **Review legacy plugins** → **Check only** → **Import records** and **Import old drafts on this device** ([details](docs/guide/earlier.md)).
- **Board toolbar and mobile input**: Board search opens from the magnifying glass, Tab, or `/`, stays highlighted while active, and gives long view names more room before **Filter** and **Display** lose their labels. On touchscreens, a task's expand button no longer overlaps its status control, comment boxes have a single underline, and the send button is filled only when enabled.
- [Projects](docs/guide/projects.md) check folder privacy before lookup and stop publishing to disputed destinations. Only team maintainers can change team repositories. Agents ask before changing bindings, including the whole vault at project creation, and opening a shared project no longer counts as reading private content.
- PDF export keeps the Personal edition’s extra CSS and choice of export window until you change or reset each setting. Changing the paper size keeps your place in the preview.
- Conflict review now shows which version is in the file without guessing who wrote it. If only one unnamed version matches, choose **Keep what is in the file** or **Use the other version**.
- Orbit checks edit rules for open notes, task moves, conflict choices and publication. Git holds restricted changes on this device and keeps a local copy before replacing them. Imported names need confirmation before they grant access.
- Ask about selected text without inserting an agent’s name, or choose **Save and ask** in a task or decision. The @ list includes team names, skills and available tools. Note checks flag unclear names and broken links.
- Import earlier notices without repeating alerts. Personal agent reports stay private, and only confirmed recipients see late Team notices in their Inbox.
- The [Inbox](docs/guide/waiting.md) shows one notice at a time and expands excerpts on request. [Comments](docs/guide/comment.md) keep Resolve below Reply even for multiple passages, and the phone block selector fits on one line.
- **Consistent terminology and release docs**: Standardizes English and Simplified Chinese labels (such as `Vault`, `Note`, `Board`, `Thread`, `Message`, `Owner`, `Assignee`, `Maintainer`, `this device`, and American English spelling) and moves active release tracking to this root changelog and [docs/releases.md](docs/releases.md).

### Fixed

- The GitHub sign-in dialog closes when a retry reconnects the same account. When you switch accounts, Orbit stops showing the previous account as connected and removes its cached review requests, pull request status and news, even if cleanup was interrupted.
- **Private content in shared prompts**: A colleague's request now omits private quotes from shared notes, and Orbit rejects stale context when a file moves, disappears, or changes sharing scope.
- **Keyless local model servers**: A local model server that needs no key now works without a cloud account; only you can check its model list, and sending content still requires separate consent.
- **Shared memory ownership and boundaries**: Only the author can remove or merge shared memories. After joining a team, your agent can still merge private entries and forget them with your approval. Sharing or taking back a changed entry requires another review, and shared answers can use relevant lent sentences without exposing private sources, details, or state errors.
- **Private chat summary memories**: Private chat summaries now cite the selected memories instead of relying on automatic matches. Shared questions exclude those selections.
- **Daily remote request limit receipt**: When a colleague's device reaches its daily request limit, the receipt names the colleague and tells you to try again after local midnight.
- **Identity recovery after local reset**: After local storage is cleared, Orbit waits for you to choose an identity even if the vault has only one author, warns about missing local drafts, and no longer opens that author's private records automatically.
- **Export, ribbon, and first-start fixes**: PDF export defaults to A4, corner Undo notices stay clear of Export dialog controls, Orbit ribbon hide/reorder preferences reapply on Obsidian `1.16.2`, and marked first-start appearance choices persist on exit.
- GitHub publishing now stops when Orbit cannot verify that the note, its attachments, embeds and linked files are shared. Issues, comments and reviews also check vault links before sending.
- Undo and conflict choices now respect who owns a saved board view, who leads a project, and who can change team settings. They cannot remove someone else’s review decision.
- The consent notice now explains that a hosted model with an unknown price adds nothing to the estimate but still stops receiving requests when the monthly limit is reached.
- Undoing a checkbox on the board now leaves similar lines and later edits untouched.
- Copied board links no longer include private note or folder names or keys. Orbit tells you when it leaves out a filter.
- PDF export checks the requested pages against the final layout even when **Options** replaces **Preview**. The vault-link warning is available on both tabs.
- **Sync and backup** distinguishes Obsidian Sync, Git sync and Git backup. Pending conflicts count as decisions, not successful syncs.
- Settings keep the back button beside the page name, hide the Advanced summary when expanded and fit controls and reset labels on narrow screens. Open locks identify unlocked settings. Editable dialog titles show keyboard focus, and tablets show both resize corners.

### Removed

Confirmed removals by owner decision on 2026-12-29 and items already retired before `0.1.0-dev.24`:

- Separate language settings for cards, diagrams, and standalone PDF export (replaced by the single global language setting).
- Separate `orbit-pdf` package, individual sub-plugin installers and wrappers, and cross-branch shared-core sync checks (replaced by the single `orbit` package).
- Resizable inbox pane heights (replaced by one list with collapsible headings) and external third-party plugin inbox providers (internal modules supply rows now, while standard interfaces stay for agents).
- Agents submitting final review verdicts on behalf of people (final verdicts stay with people).
- Git text merges for `.split-explorer` and silent activation of a separate sync plugin.
- Legacy Obsidian `1.14` Mermaid fallback, early startup scanning of the retired hidden event folder, separate comment-service registration into Identity, and legacy per-plugin flush/lifecycle/identity-change workarounds handled by the unified kernel.
- Already-retired legacy items: `board.bases-view`, `board.old-display`, `diagram.old-crop`, `detail.old-dialog`, `split.legacy-header-controls`, `task.db-copy`, `decision.manual-result`, retired comments sidebar, legacy UI stylesheet ID, and unsupported `0.0.1` store / `orbit-service` formats (blocked safely before start).

### Known limitations

See the [release notes](docs/release-notes/0.1.0-dev.24.md) for what does not work yet and which systems were tested with the exact package.

## Earlier release lines

Historical changes from before the unified `0.1.0-dev.24` plugin remain in their original files:

- **Earlier Team suite (`orbit-collab`, 10 plugins)**: [Obsidian/orbit-collab-core/CHANGELOG.md](Obsidian/orbit-collab-core/CHANGELOG.md) (through `0.1.0-dev.23`, 2026-12-23), [0.0.1 to 0.0.9](Obsidian/orbit-collab-core/CHANGELOG-0.0.md), and the [0.1.0-dev.23 defect repair list](Obsidian/orbit-collab-core/CHANGELOG-0.1.0-dev.23.md).
- **Individual legacy plugins**: [Identity](Obsidian/orbit-identity/CHANGELOG.md), [Board](Obsidian/orbit-board/CHANGELOG.md), [Decisions](Obsidian/orbit-decisions/CHANGELOG.md), [Comments](Obsidian/orbit-comments/CHANGELOG.md), [Notify](Obsidian/orbit-notify/CHANGELOG.md), [Sync](Obsidian/orbit-sync/CHANGELOG.md), [Projects](Obsidian/orbit-projects/CHANGELOG.md), [Split View](Obsidian/split-explorer/CHANGELOG.md), [Diagrams](Obsidian/diagrams/CHANGELOG.md), and [Tweet Card](Obsidian/tweet-card/CHANGELOG.md).
- **Earlier Personal line (`orbit-personal`, 8 plugins)**: [Obsidian/orbit-personal/CHANGELOG.md](Obsidian/orbit-personal/CHANGELOG.md) (snapshot on this branch through `0.0.8`; `0.0.12` dated 2026-12-23 and `CHANGELOG-0.0.md` (with `CHANGELOG-0.0.zh-CN.md`) are preserved on the [`orbit-personal` branch](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/CHANGELOG.md)).
