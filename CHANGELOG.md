---
added: 2026-12-29
updated: 2026-12-30
---

# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

All notable changes to Orbit in Obsidian are recorded here, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Version rules and publishing steps live in [docs/releases.md](docs/releases.md).

Starting with `0.1.0-dev.24`, Orbit in Obsidian ships as one plugin (`orbit`). Changelogs of the earlier separate plugins stay linked under [Earlier release lines](#earlier-release-lines) and are not copied here.

## [Unreleased]

### Added

- **Private notes when alone**: Your own notes in private folders (`Private/`, `私有/` or `私人/`) can now be exported to Markdown, Word and PDF when you are alone in your vault, while choosing a private note to export in a team vault is still refused.
- **Private vault destinations**: A private note exported into the vault on a phone or tablet goes into a private folder such as `Private/`, and choosing a shared or backed-up folder in the vault tells you before anything is written.
- **Private and missing links and embeds**: A link, embed or picture to a private or missing target is left out with an omission entry instead of stopping the export, without leaving a private title, text or path in the file, while a source turning private before saving still stops it.
- **Swarm parts in the connected programs**: Claude Code, Codex, Antigravity and Pi take parts of a request beside AlphainO, each with its brief alone and through the same process handling, Stop and cost. At most four parts run at once on the device for all requests together, a part that fails keeps its reason, and after a restart a waiting part of a program goes on while one at work is closed as interrupted.
- **Message board agent wake and replies**: Messages can explicitly call a picked local or colleague agent (via **To** or `@` outside quotes and code) with selectable model and thinking level before sending, first-time confirmation for a colleague’s agent, live local and remote status under the message, replies displayed below the message strictly within its circle of readers, single-wake enforcement across restarts and duplicate deliveries, and automatic cancellation of queued or running requests when the message is withdrawn. The `agents-of` wildcard is retired from recipient pickers (API callers expand to today’s concrete agents while legacy records remain readable and never wake remote agents).
- **Erase for good from the item menu**: Every record that can be erased now offers **Erase for good…** as the last entry apart from Delete in its More menu; a conversation offers it beside its Delete. The dialog says how it differs from Delete (which moves to the trash and can be undone), lists what goes and the places Orbit cannot reach, and one person's press erases it. The entry is absent where the person may not erase, agents are refused, and the store page names any device that has not followed the erasure, for which log and since when.

### Changed

- **Settings pages**: Explanations stand quietly below the name of each setting and use the free width. On a phone the control stands at the right of the name with the explanation below it, and the list of pages shows each page in two lines. Settings with unclear names or explanations say what they do.
- **Rows of lists, the board and the inbox**: State and date end at the edge of the page, and the actions of a row appear before them when you point at it. In a narrow pane one line stands below a name: the whole date first, then the kind and the project. On a phone a row shows no box and no "…"; hold it to open its actions, among them **Choose several**, now also in Today. A task's date or priority is changed there from that menu or in the open task.
- **Statistics, calendar and dependency graph**: Statistics shows its figures in one row, the chosen one large, and draws a chart only when there is data; the state of Git stands by itself at the foot. The calendar keeps its name as title, and the project that narrows it is chosen beside **Overdue**, on a phone in **More**. In the dependency graph, lines to the same task share one lane, and the word for folded steps names the tasks behind it.
- **Interactive blocks in a note**: The signs of an interactive block stand in the margin beside it and lie over nothing it shows; on a phone a long press opens them. Links to Orbit items no longer look like links to the web, and the number of comments stands beside the text instead of at the edge of the window.
- **References, templates and file sections**: The path for exporting references is entered at its tool, the template dialog shows its search only when there are more than 7 templates, and the history of file sections shows each step in your language with its time.
- **Installer takeover**: The unified installer now installs and enables `orbit` beside enabled old Team or Personal plugins, leaving every old plugin folder, `data.json` and `community-plugins.json` entry byte for byte, and tells the person to choose **Orbit is asleep. Check the switch** in Obsidian's status bar. In a team vault that shares its plugin list through Orbit Sync or Git, it leaves the shared list unchanged and says how to proceed. Unsupported Personal 0.0.1 stores, including its `Orbit Personal` manifest and `Collaboration/store.json`, stay refused; `main.js` is written last among program files and `community-plugins.json` after it.
- **Search by meaning and ranking**: A ranking model you chose keeps working beside the local EmbeddingGemma 2. Switching the local model on binds the ranking terms to that choice: an agreement from before the switch does not count, and the text of a new agreement says that the finds come from the local model and where they go. Removing or turning off the local model does not bring an older agreement back.
- **Local search by meaning**: The model stays loaded in one llama.cpp process for all batches instead of starting one for every four texts. It runs on a free port on this computer only, with a key of its own, and ends after a few idle minutes, when the model is removed or when Orbit closes.

### Fixed

- **Private export destinations on desktop**: Exporting a private note to Word, Markdown (folder or archive) or PDF on a computer now refuses any non-private folder inside the vault (including symlinks leading into it) before writing anything, keeping the export window open with the refusal message so another place can be picked right away.
- **Notices, signs and page heads**: a notice stands in the corner of the notes area beside an open side pane, never over the field you write in, and waits until a dialog without a free corner is closed unless it reports a failure or offers Undo; Undo keeps its full time when another notice arrives. On a phone, actions show their icon in the text colour and say their name when held. The first screen of a chat no longer shows a stray 0, and the views of a page keep the same edges in panes narrower than 1160 pixels.
- **Link cards behind a proxy and fake-IP TUN networks**: card fetches now verify the site's addresses as public with a trusted resolver (through a proxy by resolver name, then by number), connect through a proxy by the site's name, dial a TUN fake address only with explicit permission from the system lookup, refuse any private or reserved answer from any source, keep IPv4 answers when IPv6 fails, and check the site's TLS certificate on every path.
- Permanent erasure now validates reviewed revisions atomically with committing the erase act so edits or incoming sync changes arriving in between stop the erase and survive, persists pending private attachment removals across crashes for next-start cleanup, sets aside a damaged local device record file once without blocking remaining cleanup, and reports every unreachable copy accurately in the preview (including Obsidian Sync with Git backup, other devices on shared records, and an explicit notice when Git history of private items cannot be checked).

See the [roadmap](ROADMAP.md) for work still planned.

### Added

- **Incoming edit-rule enforcement and one-press review**: When **Enforce folder edit rules** is on in a team workspace, arriving Git edits, deletions and moves are checked on arrival against the rules that stood at each commit (replayed from the commit’s verified `Orbit-Ob/log/` tree, defeating clock backdating and log-deletion bypasses) and against proven authorship (device-signed Orbit push attestations bound to parent commit and blob OIDs, or verified SSH commit signatures; never spoofable Git emails). Unknown authors are shown as unknown and held only where a rule names people or locks the place. Local text stays untouched until someone who looks after the place compares both versions on the Sync page and presses **Take it back** or **Keep it** (keeping a 30-day local backup and writing a signed approval so every device converges). Also removes three unused guard helpers (`quarantineUnapprovedPluginBuild`, `guardOutOfAppWrite`, `ProtectedLoopGuard`) and rewrites their tests against the live guard paths.
- **Swarm parts in the connected programs**: Claude Code, Codex, Antigravity and Pi take parts of a request beside AlphainO, each with its brief alone and through the same process handling, Stop and cost. At most four parts run at once on the device for all requests together, a part that fails keeps its reason, and after a restart a waiting part of a program goes on while one at work is closed as interrupted.
- **Message board agent wake and replies**: Messages can explicitly call a picked local or colleague agent (via **To** or `@` outside quotes and code) with selectable model and thinking level before sending, first-time confirmation for a colleague’s agent, live local and remote status under the message, replies displayed below the message strictly within its circle of readers, single-wake enforcement across restarts and duplicate deliveries, and automatic cancellation of queued or running requests when the message is withdrawn. The `agents-of` wildcard is retired from recipient pickers (API callers expand to today’s concrete agents while legacy records remain readable and never wake remote agents).
- **Erase for good from the item menu**: Every record that can be erased now offers **Erase for good…** as the last entry apart from Delete in its More menu; a conversation offers it beside its Delete. The dialog says how it differs from Delete (which moves to the trash and can be undone), lists what goes and the places Orbit cannot reach, and one person's press erases it. The entry is absent where the person may not erase, agents are refused, and the store page names any device that has not followed the erasure, for which log and since when.

## [0.1.0-dev.24] — 2026-12-30

Internal development build for isolated tests. [Read the limitations](docs/release-notes/0.1.0-dev.24.md#known-issues-and-what-is-not-ready-yet) before testing an import or team features.

### Added

- Each of the 14 module surfaces now offers a short first-entry walkthrough with a non-blocking card that points at its main controls, including dialogs, Settings and the dependency graph. Replay or reset any module guide from the guide, or turn automatic guides off with **Guide on first entry** under **General → Advanced**.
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


- Board, calendar, dependency graph and statistics are set on one grid. Cards in Columns keep project and parent on one line; subtasks show as a sign with 4/8; the calendar puts its views at the left and the period at the right, with weeks of even height; the dependency graph names what is ready now and the goal; the statistics page says a Git problem once. Beside the views stand the counts that press (overdue, mine to accept, waiting, with my agents); ready, repeats and no project are in the filter.
- **Minimum Obsidian version**: Requires Obsidian `1.15.0` or later (`minAppVersion: "1.15.0"`), removing the Obsidian `1.14` fallback.
- **Unified data root (`Orbit-Ob/`)**: Orbit now stores records in `Orbit-Ob/`. On upgrade, it copies verified records from `Orbit/` once, leaves the originals and unrelated notes in place, and reports conflicts without overwriting files. Team Git excludes both `Orbit-Ob/private/` and `Orbit/private/`.
- **Single language setting**: All features share Orbit's single global language setting (English or Simplified Chinese).
- **Legacy switchover and record import**: While earlier Orbit plugins are enabled, Orbit stays asleep so old and new versions never write together. Once awake on a computer (after disabling earlier Orbit plugins in Settings → Community plugins), Orbit translates `hotkeys.json` once without overwriting existing or unrelated shortcuts, reads saved PDF layout and format options from `orbit-pdf/data.json`, keeps legacy `orbit-decision` and `orbit-choice` blocks rendering in place, and provides **Review legacy plugins** → **Check only** → **Import records** and **Import old drafts on this device** ([details](docs/guide/earlier.md)).
- **Menus and the ribbon**: Every line of a menu keeps its icon, and a check at the end marks what is chosen. The menu at the title of the board lists views, projects and, in two columns, the other pages; **More** now has the acts on the open view (copy link, save, rename, delete). Decisions have one entry, and their page leads to the table and the columns. The ribbon shows the board, AlphainO and the inbox with the number of waiting items; where the ribbon is hidden, that number stands on the pages instead. GitHub and export stay in the command palette and the menus.
- **Board toolbar and mobile input**: Board search opens from the magnifying glass, Tab, or `/`, stays highlighted while active, and leaves the room to long view names. Tools rest as icons and say their names when you point at them, reach them by keyboard or hold them. On touchscreens, a task's expand button no longer overlaps its status control, comment boxes have a single underline, and the send button is filled only when enabled.
- [Projects](docs/guide/projects.md) check folder privacy before lookup and stop publishing to disputed destinations. Only team maintainers can change team repositories. Agents ask before changing bindings, including the whole vault at project creation, and opening a shared project no longer counts as reading private content.
- PDF export keeps the Personal edition’s extra CSS and choice of export window until you change or reset each setting. Changing the paper size keeps your place in the preview.
- Conflict review now shows which version is in the file without guessing who wrote it. If only one unnamed version matches, choose **Keep what is in the file** or **Use the other version**.
- Orbit checks edit rules for open notes, task moves, conflict choices and publication. Git holds restricted changes on this device and keeps a local copy before replacing them. Imported names need confirmation before they grant access.
- Ask about selected text without inserting an agent’s name, or choose **Save and ask** in a task or decision. The @ list includes team names, skills and available tools. Note checks flag unclear names and broken links.
- Import earlier notices without repeating alerts. Personal agent reports stay private, and only confirmed recipients see late Team notices in their Inbox.
- The [Inbox](docs/guide/waiting.md) shows one notice at a time and expands excerpts on request. [Comments](docs/guide/comment.md) keep Resolve below Reply even for multiple passages, and the phone block selector fits on one line.
- **Consistent terminology and release docs**: Standardizes English and Simplified Chinese labels (such as `Vault`, `Note`, `Board`, `Thread`, `Message`, `Owner`, `Assignee`, `Maintainer`, `this device`, and American English spelling) and moves active release tracking to this root changelog and [docs/releases.md](docs/releases.md).
- [Comments](docs/guide/comment.md) now switch by status above one list. Pressing Escape and opening another thread keeps the reply box available. Inbox rows put the next step first, waiting devices keep removal under More actions, and file previews show the destination separately.
- [Switching from earlier versions](docs/guide/earlier.md) keeps reviews, card positions and task completion dates. An earlier approval does not confirm the current note.
- The switch dialog names missing import and sync requirements. A task link can follow two earlier renames even when the task was edited later.
- Earlier daily task counts and Personal word counts carry over without sharing private writing data. Daily mention totals accept a count for each person.

### Fixed

- Open tabs that earlier builds saved into shared history while you worked alone are removed from it when Orbit opens, when such a file arrives, and before Git sends or backs up. Other people no longer receive those note paths, also after a solo vault becomes a team vault. Your other records and their signatures stay as they were. Obsidian Sync can still carry tabs that an old build saves while the vault is open; every device removes them when it opens or receives them.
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
- In a solo vault, you can now set the interval for [grouping repeated notifications](docs/guide/notices.md) in the **Advanced** section of **Notifications**.
- A maintainer can set a default tie-breaker for new team decisions. A decision’s own choice takes precedence. Existing votes and solo decisions are unchanged.
- With automatic authorship off, **New note** lets you [credit yourself on one shared note](docs/guide/together.md) without changing the team setting.
- Opening a team vault no longer writes an empty day of statistics on restart. Writing counts stay private until the team’s private folder policy is settled.
- Permanently erasing a record now counts and clears the follow-up questions, proposals and change plans stored on this device for the affected requests. Other requests are untouched.
- The [file list](docs/guide/panes.md) now opens the assigned member folder even when the panes load late. It no longer shows a startup error while waiting for the window session.
- The [file list](docs/guide/panes.md) keeps both section commands available after switching a note, and link commands follow the cursor. Orbit puts protection controls first in the file menu and shows each archive, delete or restore action once per selection.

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
