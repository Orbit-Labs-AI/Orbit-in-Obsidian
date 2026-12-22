---
added: 2026-11-15
updated: 2026-12-23
---

# Orbit in Obsidian Team Architecture and Runtime Contracts

Domain: Orbit in Obsidian Team. Type: Contract.

## 1. Suite Topology and Package Layers

Orbit in Obsidian Team (`0.1.0-dev.20`) uses a three-layer architecture inside `Obsidian/`. Each layer has strict dependency rules so shared foundations remain reusable across product lines while collaboration plugins stay loosely coupled.

### 1.1 Layer 1: Shared Foundation (`Obsidian/orbit-core/`)

`Obsidian/orbit-core/` holds runtime primitives, UI widgets, CSS layers, storage helpers, Markdown parsers, statistics math, Node bridge transport, and the zero-dependency bundler.

- `orbit-core` is shared across both `orbit-collab` and `orbit-personal`.
- No module in `orbit-core`, `orbit-core/collab/` included, may import from `Obsidian/orbit-collab-core/` or any plugin directory: both editions ship the whole folder.
- Inside `orbit-core`, a module MUST import only from its own folder and from the folders before it, in this order: `locales`, `styles`; `runtime`; `storage`, `node`, `tasks`; `markdown`; `ui`; `stats`, `collab`; `comments`, `projects`, `split-explorer`. Folders of one step MUST NOT import each other. `build/` holds tools and is imported by no other folder of `orbit-core`.
- `orbit-core` MUST NOT declare runtime npm dependencies. It uses only Node built-ins (`node:*`) and Obsidian host packages (`obsidian`, `electron`, `@codemirror/*`, `@lezer/*`).
- Subpackages in `orbit-core` cover distinct domains:
	- `build/`: CommonJS module bundler (`bundler.mjs`, which strips comments and turns required `.css` files into string modules), the comment policy tool (`comments.mjs`), the list of generated outputs (`outputs.mjs`) and the build label reader (`readBuildLabel`).
	- `runtime/`: `app.orbit` capability bus (`capabilities.js`), cross-plugin shared host registry (`shared.js`, `Symbol.for("orbit.shared.v1")`), cross-plugin navigation router (`router.js`), structured diagnostics (`diagnostics.js`), GitHub login validation (`login.js`), localization (`i18n.js`), sidebar tab singleton guard (`sidebar-tabs.js`), and the scheduling runtime: `frame.js`, `startup.js`, `change-bus.js`, `visibility.js`, and `schedule.js`.
	- `storage/`: account state, store layout, vault path checks with one physical path cache per app and atomic writes, and device-local snapshots (`view-snapshot.js`).
	- `markdown/`: single-pass OID-cached document AST (`doc-ast.js`), YAML frontmatter splitting (`frontmatter.js`, prototype-pollution safe), protected-text rules for code, math and `%%` comments (`fences.js`), task parsing/patching (`markdown.js`), and hardened HTML/Markdown sanitization (`safe-markdown.js`).
	- `projects/`: edition-neutral GitHub project workspace engine (`entities`, `store`, `engine`, `safe-gfm`, `smart-bind`, `widgets`, `projects.css`), zero `orbit-collab-core` imports and zero Personal-banned wording.
	- `comments/`: edition-neutral margin comment rail, structure selection, discussion threads, drafts, and sidebar core.
	- `ui/`: the UI kit (`ui-kit.js`) and its stylesheet injector (`kit-styles.js`), load states and loading visuals (`load-state.js`, `loading.js`), overlays (`floating.js`, `overlay.js`), controls, structures, timeline and composer, diff view, keyed, keyboard-navigable and virtual lists, optimistic edits, pickers, date picker, pooled data tables, incremental `.update()` SVG charts and the review trajectory.
	- `stats/`: pure numeric scoring curves (`sqrt`), daily caps, term ranking, and the shared Statistics dashboard (`stats-view.js`, `stats-widgets.js`).
	- `tasks/`: parameterized task-dependency graph engine (`task-graph.js`: parent, prerequisite and related edges, edge checks, cycle detection and layered layout) with an exact-signature cache and `prepare(records)`.
	- `split-explorer/`: mode-neutral Split View explorer core (`explorer-core.js`, prefix-trie `classifier.js`, rules, hidden filters, history, modals, settings, and hooks) shared by Collab (`Obsidian/split-explorer/src/collab/`) and Personal (`Obsidian/orbit-personal/plugins/orbit-split-explorer/src/`).
	- `collab/`: shared collaboration data helpers (`changes.js`, `changes-view.js`, `comment-anchor.js`, `comment-render.js`, `edit-refusal.js`, `flash.js`, `journal.js`, `mentions.js`, `personal-tasks.js`, `properties.js`, `resend.js`, `trajectory.js`).
	- `locales/` and `styles/`: shared, collaboration, and personal locale catalogs plus modular CSS layers (including `split-explorer.css`).
	- `node/`: temp-file CLI bridge transport (`agent.mjs`), the Git reader (`git-history.js`) and the Git binary rules (`git-binary.js`).
- `scripts/sync-orbit-core.mjs` synchronizes `Obsidian/orbit-core/` cleanly across the `orbit-collab` and `orbit-personal` release branches while respecting `scripts/release-policy.mjs` single-tool isolation.

### 1.2 Layer 2: Collaboration Core (`Obsidian/orbit-collab-core/`)

`Obsidian/orbit-collab-core/` holds the suite manifest (`suite.json`), the build entry (`build.mjs`), the agent CLI router (`agent.mjs`), wire-format schemas (`CONTRACT.md`), and the entry files of the collaboration domain modules (`store-layout.js`, `editing.js`, `notifications.js`, `review-state.js`, `vault-paths.js`, `stats.js`), most of which re-export code that lives in `Obsidian/orbit-core/`.

- `orbit-collab-core` is NOT an Obsidian plugin and has no `manifest.json`.
- `suite.json` is the single source of truth for the suite version and the 10 member plugin IDs. Every plugin `manifest.json` on the `orbit-collab` branch MUST match `suite.json.version`.
- Compatibility re-export shims in `orbit-collab-core/` (for example `changes.js`, `comment-anchor.js`, `comment-render.js`, `personal-tasks.js`, `stats.js`, `trajectory.js`, `ui-widgets.js` and `windowed-list.js`; `ui-charts.js` is gone, the folder `locales/` holds only re-exports that no bundle loads, and bundles require the catalogs of `orbit-core` directly; most `.js` files there are three-line re-exports) forward directly to `../orbit-core/*` and MUST remain thin wrappers rather than shadowing shared implementations.
- `orbit-collab-core/task-graph.js` is the one configuring wrapper: from 0.1.0-dev.10 it creates the team's instance with `createTaskGraph({ nonFormalKinds: ["mention", "request"], inlineReason })`. Collab code MUST import the task graph through this file. `orbit-core/tasks/task-graph.js` exports no default instance (from 0.1.0-dev.12), and `createTaskGraph` requires `inlineReason`, so no caller can get Orbit in Obsidian Personal's semantics by accident.
- The task graph's cache sees every in-place change of `id`, `nativeKind`, `values`, `parentId`, `blockedBy`, `related` and `relatedIds` and any replaced element (0.1.0-dev.12); `prepare(records)` gives `refusal`, `edges`, `cycleKeys` and `layered` over one graph.

### 1.3 Layer 3: Suite Plugins and Product Isolation

Ten Obsidian plugins form the Orbit in Obsidian Team suite:

| Plugin ID | Directory | Product Name | Primary Responsibility |
| --- | --- | --- | --- |
| `orbit-identity` | `Obsidian/orbit-identity` | Orbit Identity | Git identity detection, team roster, access rules, event/task/comment/review store, recovery journal, and central agent router. |
| `orbit-sync` | `Obsidian/orbit-sync` | Orbit Sync | Local-first Git pull/merge/push engine, 3-way word/YAML/JSON merge, live CM6 patching, commit-time access holds, and `私有/` sorting. |
| `orbit-split-explorer` | `Obsidian/split-explorer` | Orbit Split View | Three-pane Human/Agent file explorer, review/log/agent filter switches, scrollable 26 px folder switcher, and context-menu pane options. |
| `orbit-board` | `Obsidian/orbit-board` | Orbit Board | List, Table, Kanban, and Canvas Whiteboard task views, task relations, reminders, and personal board projection. |
| `orbit-comments` | `Obsidian/orbit-comments` | Orbit Comments | Margin-anchored sticky-note comment threads, reactions, review requests, and inline Git change history rail. |
| `orbit-decisions` | `Obsidian/orbit-decisions` | Orbit Decisions | Single-choice and multiple-choice decentralized voting, Decision Format 1/2 in-place editing and tie-breaks, quorum rules, and change/review trajectories. |
| `orbit-notify` | `Obsidian/orbit-notify` | Orbit Notify | Unified Activity and To-do inbox, deduplicated Git/collab feed, system banners, and calibrated team statistics dashboard. Page review cards wrap the full filename to the inbox width. |
| `orbit-projects` | `Obsidian/orbit-projects` | Orbit Projects | Folder-to-GitHub repository bindings, zero-config Git identity connection, PR/Issue review workspace, and sanitized note-to-PR export. |
| `orbit-diagrams` | `Obsidian/diagrams` | Diagrams | Pele (1.8.0 in Obsidian 1.15.0, 1.13.0 in Obsidian 1.15.1) light/dark theme alignment for Mermaid, loaded lazily, SVG zoom/export toolbar, and vault-only `heatmap` and `orbit-folders` blocks. |
| `orbit-tweet-card` | `Obsidian/tweet-card` | Orbit Cards | Rich reading/live-preview cards for X (Twitter), GitHub issues/PRs/repos, and web links with drag-resize width persistence. |

Product-line isolation rules:

- Orbit Board and Orbit Notify's team activity board MUST open their main-area views through `openInSharedTab(app, type)` of `orbit-core/collab/shared-tab.js`, so the two share one tab, and MUST draw the switch (`sharedTabSwitch`) only when the other view type is registered; neither plugin imports the other.
- Plugins MUST NOT import source files directly from another plugin's `src/` folder. Cross-plugin communication MUST go through `app.orbit`, `app.plugins.getPlugin(id)?.api`, the change bus (`orbit-core/runtime/change-bus.js`), or Obsidian workspace events (`orbit-collab:changed`, `orbit-workspace:changed`, `orbit-identity:changed`, `orbit-sync:pulling`, `orbit-sync:pulled`, `orbit-projects:changed` and the others that CONTRACT.md lists).
- A plugin MUST read only the `api` of another Orbit plugin, never another field of it (`manifest`, `onExternalSettingsChange` and `hasUnsavedWork` are open to all). `orbit-core` MUST NOT name a plugin ID: the plugin or the edition hands in the `api`, or registers a capability.
- `Orbit in Obsidian Personal` lives on the separate `orbit-personal` branch and ships standalone editions without `Collaboration/` stores or Git roster requirements. Shared `orbit-core` changes MUST preserve both product modes.

### 1.4 Structure Checks

Tests in `Obsidian/orbit-collab-core/test/` check the structure of every module: `rule-core-boundaries`, `rule-import-cycles`, `rule-foreign-methods`, `rule-plugin-interfaces`, `rule-registry-keys`, `rule-event-senders`, `rule-module-reach`, `rule-module-size` and `rule-unbound-names`. [Structure of the code](../../../Obsidian/orbit-collab-core/docs/development.md#structure-of-the-code) says for each what fails and what to do instead.

1. Code that predates a check is listed in `test/allowlists/<package>.json`. These lists MUST only shrink: new code MUST NOT add a line, and a change that removes a site MUST remove its line.
2. A site that moves to another file with its code takes its line along in the same change.

## 2. Capability Registry and Plugin Lifecycle

### 2.1 `app.orbit` Capability Bus

`Obsidian/orbit-core/runtime/capabilities.js` attaches a frozen capability registry at `app.orbit` with three runtime modes: `collab`, `standalone`, and `personal`.

- A provider plugin registers domain capabilities via `registerCapabilities(app, { mode, providerId, capabilities, ownerToken })` and calls the returned `unregister()` disposer on `onunload`.
- `registerCapabilities` MUST reject cross-provider overwrites while another provider token owns the capability key or mode.
- `orbitOf(app).capability(name)` (and `getCapability(app, name)`) MUST return `null` when the capability is unavailable. It MUST NOT return fake no-op stubs that hide missing security or storage providers.

### 2.2 Versioned Plugin APIs and Non-Blocking Startup

- `orbit-identity` exposes `plugin.api` (`version: 1`): the actor and roster, journal reads and writes (`mutate` with `onPending`, `warming(keys)`), the workspace service, `access` (with `editRefusal(path, { actor })`), `currentRefresh()`, `problems()`, `membersReady()`, `membersRevision()` and `request(input)` ([CONTRACT.md](../../../Obsidian/orbit-collab-core/CONTRACT.md#live-service)).
- Peer plugins (`orbit-decisions`, `orbit-notify`, `orbit-sync`, `orbit-projects`, `orbit-tweet-card`) expose `plugin.api.request(input)` for the domain operations that `agent.mjs` routes to them.
- Every plugin `onload()` MUST only register views, commands, ribbon icons, editor extensions, settings tabs, capabilities and listeners, and MAY await at most one batch of reads (a `Promise.all` of its settings and device-local snapshots). It MUST NOT start Git, the network or a renderer. Work after layout-ready MUST go through the startup scheduler (`orbit-core/runtime/startup.js`), never through a retry loop or a fixed timer. A view's class, a dialog, a settings tab, statistics, charts and migrations MUST be required where they are first used.
- A view MUST NOT await data in `onOpen`: it paints its device-local snapshot or a skeleton and loads through a load state (`orbit-core/ui/load-state.js`) whose indicator always ends.
- On `onunload()`, a plugin MUST cancel timers, abort in-flight requests, settle `api.ready` cleanly, detach registered capabilities, dispose its loggers, reset the startup milestones it owns, call `closeOverlays(this)` and then `releaseKitStyles(this)` last. The resource budget test fails a plugin that leaves a timer, interval, frame, idle callback, listener, observer, watcher or node behind.

## 3. Bundling and the Kit Stylesheet

### 3.1 Single-File CommonJS Bundling

`node Obsidian/orbit-collab-core/build.mjs` compiles all 10 suite plugins from `Obsidian/<dir>/src/plugin.js` into `Obsidian/<dir>/main.js` (`--check` verifies byte-for-byte freshness without writing).

- Every suite plugin, including `split-explorer` and `diagrams`, builds from `src/`. Developers MUST NOT edit generated `main.js` files directly.
- Host packages (`obsidian`, `electron`, `@codemirror/*`, `@lezer/*`, `node:*`) stay external `require(...)` calls resolved by Obsidian's Electron host.

### 3.2 One Kit Stylesheet per Document

A plugin's `styles.css` holds its own rules only. The kit's CSS layers in `Obsidian/orbit-core/styles/` reach the page through `Obsidian/orbit-core/ui/kit-styles.js`: the bundler turns each required `.css` file into a string module, and `ensureKitStyles(doc, layer)` places one `<style data-orbit-kit="<layer>" data-build="<suite build>">` per layer at the start of `<head>`; the newest build's text wins and is never downgraded.

- Developers MUST edit shared CSS in `Obsidian/orbit-core/styles/` and plugin CSS in the plugin's own stylesheet; the build fails when a plugin stylesheet repeats a kit rule.
- Every kit bundle carries the kit, so every plugin renders complete design tokens, modals, badges and panels even when `orbit-identity` is disabled. Each kit plugin calls `releaseKitStyles(this)` at unload.

## 4. Storage Tiers and State Ownership

### 4.1 Shared Vault Store (`Collaboration/`, Store Layout 2)

Shared team state lives under `Collaboration/` (`store-layout.js` Layout 2) and `Tools/obsidian/` on the `collab` Git branch:

| Path | Format | Owner / Mutator | Purpose |
| --- | --- | --- | --- |
| `Collaboration/store.json` | JSON | `orbit-identity` | Store layout marker (`layout: 2`). |
| `Collaboration/team/` | JSON + folders | `orbit-identity` | Shared scanner/roster scope (`scope.json`), decision format & tie-breaker (`team.json`), derived roster (`members.json`), and managed folder records (`folders/`). |
| `Collaboration/records/` | Markdown / Canvas / JSON / JSONL | `orbit-identity`, `orbit-decisions`, `orbit-board`, `orbit-projects`, `orbit-notify` | Priority, permission, editors, assignees, linked decision and pinned ID of pages (`tasks-db/<YYYY-MM>/<login>--<device>.jsonl`, append-only and never rewritten; written by Identity's document store and read by every plugin through `readDocument`; tasks themselves are blocks in the members' notes), decision reference notes (`decisions/`), Canvas snapshots (`canvases/`), release records (`releases/`), publication records (`publications/`, OC-36 B), notices (`notices/`, `notice-addresses/`), and read-compatible legacy task notes (`tasks/`). |
| `Collaboration/log/` | JSON / JSONL | `orbit-identity`, `orbit-comments`, `orbit-decisions`, `diagnostics.js` | Monthly causal journal events (`events/<YYYY-MM>/`), history (`history/<YYYY-MM>/`), compacted packs (`packs/events/`, `packs/history/`), deletion receipts (`purged/`), archive/tie-break flags (`flags/`), document operations (`lifecycle/<YYYY-MM>/`), `admin/`, `documents/`, Split View history (`explorer/`), and redacted diagnostics (`diagnostics/<YYYY-MM>/<login>--<device>.jsonl`, `SINK_VERSION = 2`). |
| `Collaboration/state/` | JSON / JSONL | Per-member / per-device | Monotonic account files (`accounts/<login>/notify--<device>.json`, `identity--<device>.json`, `workspace--<device>.json`). Writers MUST read their file or confirm its absence before replacing it, including on unload ([account state](../../../Obsidian/orbit-collab-core/CONTRACT.md#account-state)). Device readiness (`devices/<login>--<device>.json`), comment anchor hints (`anchors/`), derived snapshots (`index/`), sync conflict records (`conflicts/`), and whiteboard positions (`boards/<board>/<login>--<device>.jsonl`). |
| `Collaboration/reports/` | Markdown / JSON | Agents / maintainers | Sync and collaboration reports. |
| `Tools/obsidian/` | JSON | Maintainers / folder owners | Team sync policy (`sync.json`), sidebar layout (`layout.json`), protected paths (`protection.json`), folder owners & edit rules (`access.json`), and GitHub repository bindings (`projects.json`). |

Orbit Sync MUST treat a store record moved outside its place as missing, even if its bytes reappear elsewhere. The exceptions are the same path under another root spelling and the corresponding layout migration target. The deletion guard MUST exclude the receipts and archive flags named by completed restore steps, not whole directories. Identity and Sync use the same operation parser in `orbit-collab-core/lifecycle-records.js`.

### 4.2 Shared Plugin Config vs Device-Local State

In shared vaults where `.obsidian/plugins/<id>/data.json` may be tracked or copied across machines, plugins MUST enforce strict storage boundaries:

- **Shared plugin config (`data.json`)**: MUST contain only team-safe, non-secret defaults (for example, `"source": "auto"` in `orbit-projects`). It MUST NOT store tokens, filesystem paths outside the vault, machine hostnames, or custom API endpoints (`V3-21`).
- **OS Secret Storage (`app.secretStorage`)**: Holds credentials keyed per actor (`orbit-projects-github-<login>`, lower case, `[a-z0-9-]`, at most 64 characters; the ids `orbit-projects-github:<login>` and `orbit-projects-github` of earlier builds are still read).
- **Vault-scoped Local Storage (`app.saveLocalStorage`)**: Holds device-specific or per-actor UI preferences, including `orbit-projects:apiBase` (custom GitHub Enterprise endpoint confirmed via `confirmApiHost`) and `orbit-projects:device:<actor>` (per-actor connection source and `allowAccountMismatch`); Orbit Split View's pane heights and folds (`split-explorer-sections:<login>` = `{ v: 1, sizes: { upper, middle, agent }, folded }`, shares in percent, and `split-explorer-sections-account`), which a team layout that Orbit Sync brings MUST NOT change; and Orbit Identity's tour progress (`orbit-guide-progress:<login>` = `{ v: 1, path, seen, tour, solo }`) with a device copy of the guide's decision (`orbit-guide:<login>`; the account state's `onboarding.v1` stays the shared value).
- **Git-local & Ignored Plugin Caches**: `.git/orbit-sync/` holds machine-only sync locks, access holds, last-read access rules, and routine `perf` / `perf.summary` logs (`.git/orbit-sync/diagnostics/`), while `<config>/plugins/orbit-notify/stats-cache/days-v1.json` (version 4, with a persisted day index), Notify's delivery state (`delivery/<device>/`), Identity's parse cache (`index/sources.cache.json`) and moves index (`snapshots/moves-index.<device>.json`), Comments' locations (`snapshots/comment-locations.<device>.json`) and Projects' GitHub store (`snapshots/`) stay strictly Git-ignored on the local device; `.git/orbit-sync/trust-cache.json`, `held-config.json` and `transport.json` stay in the Git folder. Nothing device-local is ever committed.

## 5. Security, Degradation, and Fail-Closed Invariants

### 5.1 Standalone Degradation vs Fail-Closed Write Enforcement

- **Read/UI Degradation**: If `orbit-identity` is disabled or still loading, peer plugins MUST NOT crash. Views render an informational empty state or read-only local data.
- **Read-only copying**: The **Copy comment** control reads the visible, non-conflicted comment’s stored Markdown and writes plain text to the clipboard of the invoking window. Copying MUST NOT modify the thread or mark a notification as read.
- **Write Enforcement (`V2-COMP-06`)**: Any action that mutates shared vault files, Collaboration records, or external GitHub publications (including `orbit-projects` note-to-PR publishing) MUST read the edit rules first, through Identity's `api.access.editRefusal(path)` or `api.access.can("edit", path)` read by the core leaf `orbit-core/collab/edit-refusal.js` (`editRefusal(verdict, { managed })`), and fail closed in a managed vault when the answer is missing, still loading or incomplete (agents use `access.check`).
- **Page permissions**: Identity MUST use the maintainers verified by Sync even when Identity settings are local. After a conflicting save, the dialog MUST retain only the member's own changes over the current values. With edit rules enforced, Sync MUST NOT treat unreadable committed properties as permission to edit a page that the shared records may restrict.
- **Managed Board pages**: Identity and Sync MUST use `boardPageExempt` in `orbit-core/collab/board-page.js` for the folder-rule exception. Only a roster member's exact folder and a recognized page qualify. Editing needs a managed marker in the current scan (Identity) or HEAD (Sync); creation is exempt only for the folder's member. Task permissions still apply.
- **Protected and Hidden Paths**: Non-maintainers MUST NOT modify `AGENTS.md`, `Guides/`, `Tools/`, `Templates/`, `.obsidian/`, `.gitattributes` (OC-34 B maintainer-only), or another member's files under `Memory/Members/` (`Tools/obsidian/protection.json`, `Tools/obsidian/access.json`, and `orbit-sync` policy). Automated scans, notifications, search indexes, and bridge queries MUST skip `私有/` (`hiddenPath`) and `Archive/` (`archivedPath`) unless an archive file is explicitly targeted by a human command. `orbit-sync` automatically keeps `私有/` untracked and local.
- **Strict Seven-Property Page Invariant (OC-36 B)**: Human pages MUST carry only the seven canonical properties (`added`, `updated`, `Author`, `Owner`, `Agent`, `Reviewer`, `Types`, plus optional user-set `editor-width`). Plugins MUST NOT write `orbit_*` metadata fields to Human frontmatter; all workflow state (tasks, document policy/priority, reviews, publications, comments, decisions) lives inside the unified `Collaboration/` store.
- **Split View sections**: In a vault with maintainers, Orbit Split View MUST save section changes as rules and MUST NOT add `workspace` to notes. A legacy value still applies unless an exact path rule overrides it. Standalone vaults without maintainers keep property-based sections.

### 5.2 Cryptographic Verification and Untrusted Content Sanitization

- **Commit & Bundle Integrity**: `orbit-sync` judges every commit of the team configuration by the maintainers in force at that commit (the verified chain of `sync.json` versions), requires signatures once `allowed_signers` is active (the principal Git reports must be the author's address, login or noreply address, so a listed member key never signs for a maintainer), refuses before the fast-forward a pull that would write a second spelling of a tracked path or of the configuration folder (case, NFC, HFS+-ignored characters, trailing dots, 8.3 short names), pulls exactly the commit it checked, signs its own commits and in-memory merges on a maintainer device set up for SSH signing and holds signature-judged paths with "signing is unavailable" when Git cannot sign, ignores every unsigned or foreign-signed version of `allowed_signers` instead of failing closed (versions in history order, chained by signatures from the root this device pinned in `.git/orbit-sync/signers-pin.json`: on first use, at the maintainer's own activation, from a fingerprint pinned in advance or confirmed by the member; a device that sees two unrelated roots before it pinned one chooses neither and asks, and the pin and its changes go to diagnostics as fingerprints; `sync.signers` reads and sets it), and verifies `main.js` SHA-256 digests against the maintainers' manifests before loading updated plugins after a pull. A failed or impossible verification never deletes a file and never disables a plugin: the device keeps what it ran and reports the reason, also after a restart (`.git/orbit-sync/held-config.json`), and MUST NOT publish that version or undo a file to a refused one. A verdict belongs to one HEAD, a failed Git read is never an answer, and outside a cycle a file changes only under the vault lock. Verified results are kept in `.git/orbit-sync/trust-cache.json`, so a start verifies only what changed since the last session.
- **Per-Actor GitHub Isolation (`V3-19`)**: `orbit-projects` resolves credentials strictly for the active TeamHub Git actor (`secretStorage` -> `gh auth token --hostname <host> --user <actor>` -> `git credential fill`, each bounded). If the authenticated GitHub viewer login differs from the TeamHub actor, `orbit-projects` blocks requests unless the user explicitly enables `allowAccountMismatch` for that actor (`TeamHub @actor · GitHub @viewer`).
- **Installer Integrity (0.1.0)**: The one-step installers (`Obsidian/installer/`) MUST download over HTTPS only, MUST verify every archive against the release's `SHA256SUMS` before unpacking it, MUST accept only the expected plugin's three build files (no other entry, no link, nothing outside `<id>/`), MUST NOT overwrite `data.json`, MUST NOT run elevated or write outside the vault and a private temporary folder, and MUST restore the vault when any step fails. `SHA256SUMS` comes from the same release: it detects damaged downloads, not a replaced release.
- **Sync repository and outgoing checks**: Orbit Sync MUST ignore inherited repository selectors from the launching shell. A failed signing configuration read MUST NOT authorize unsigned protected changes. If the protection check throws, Sync MUST defer the commit rather than assume the vault has no protected paths.
- **DOM & Markdown Sanitization (`V3-01`, `V3-02`, `V3-13`)**: External GitHub Issue/PR bodies, comments, and web card metadata MUST render through sanitized DOM construction (allowlisted tags, stripped event handlers, `http:`/`https:` URL schemes only). Note-to-PR export (`publish.js`) strips vault-internal frontmatter, resolves or strips internal wikilinks, blocks path traversal, and requires explicit confirmation before contacting any non-default API host.

## 6. Performance and Caching Invariants

Every plugin MUST keep keystroke latency, pane switching, and background sync free of main-thread stalls:

- **`orbit-identity`**: Uses incremental metadata listeners, `mtime + size` keyed JSON/JSONL shard caches, precompiled access-rule matchers, and coalesced `orbit-collab:change` broadcasts.
- **`orbit-split-explorer`**: Memoizes path classification (`Classifier`), pre-parses `YYYY-MM-DD` date prefixes once per sort batch, memoizes `getSortedFolderItems` per folder state, and renders the 26 px horizontal folder switcher without synchronous DOM measurement loops.
- **`orbit-notify`**: Persists extracted daily Git and Collaboration metrics in `<config>/plugins/orbit-notify/stats-cache/days-v1.json` (version 4, with the day index that a HEAD move extends by `old..new`, written only when Git-ignored), keeps its delivery state in device files instead of rewriting `data.json`, runs single-pass `git log` extraction, and guards slow-span diagnostics with `sleepGuard` (Electron `powerMonitor` suspend/resume tracking plus wall-vs-monotonic clock drift detection) so laptop sleep never emits false performance warnings.
- **`orbit-projects`**: Answers the views synchronously from a device store per account (`orbit-core/projects/engine.js`), reads every list through one rule (`orbit-core/projects/pages.js`: every page of one snapshot, conditional on its ETag, or the old list stays), loads the review and check state of 50 pull requests per GraphQL query, requests gzip, stops background requests near the rate limit, asks again 15 s after a failed connection, doubling to 5 minutes, and sends `User-Agent: Orbit-Projects/0.1.0` on every GitHub REST call.
- **`orbit-board`, `orbit-comments`, `orbit-decisions`, `orbit-diagrams`, `orbit-tweet-card`**: Use windowed lists for long lists (pages of 30 behind an end marker that observes only once the rows above it are drawn), single-pass CodeMirror 6 decoration sets for margin comments and Git change rails, cached Mermaid render dimensions, and bounded concurrency for external card metadata fetches.

## 7. Startup, Rendering and Change Propagation (`0.1.0-dev.20`)

1. **Startup.** `orbit-core/runtime/startup.js` keeps one scheduler per app. Plugins schedule work after layout-ready with a priority (`visible`, `user`, `background`, `idle`) and wait for milestones (`layout`, `identity:actor`, `identity:journal`, `identity:workspace`, `identity:reminders`, `sync:first-cycle`, `personal:started`, `idle`) instead of polling. A milestone's owner MUST signal it on every exit path, failure included, and MUST reset it at unload. At most `STARTUP_GIT_SLOTS` Git processes run before `idle`.
2. **Frames.** `orbit-core/runtime/frame.js` is the one owner of frame, idle and turn timing (one scheduler per window, shared by every bundle). Views read layout in the read phase and write in the write phase, and long work runs in `sliceWork` slices. A frame task key MUST be an object or Symbol the caller owns, or a string namespaced `<plugin>:<view>:<what>`.
3. **Change bus.** `orbit-core/runtime/change-bus.js` keeps one bus per app, dispatching once per frame of the main window. Publishers: the workspace (`vault.content`, `vault.metadata`, only when a subscriber created the bus), Identity (`store.records`, `identity.actor`), Orbit Sync (`git.head`, `sync.state`, `sync.delivery`), the head poller for outside tools (`git.head` without lists) and each plugin (`settings`). A listener filters by kind and path prefix and recomputes only what the detail names. The legacy workspace events keep firing for one release with payloads, because a plugin of the previous build may still listen during an update; a listener of this build MUST treat a missing payload as "read everything".
4. **Journal loads.** The journal has three load modes, recorded as the `journal.load` span's `trigger`: a full `listing` (the slow fallback: the minute check, focus after a long absence, a detected inconsistency), named `paths` (vault events, Orbit Sync's pulled lists), and the batched `warm` of cold records that views asked for in one frame. Copies share frozen events; consumers MUST NOT mutate them. **Journal writes** go through `Journal._publish` only: files are staged under temporary names, and the account, the right and the instance are checked again immediately before each one is renamed into place ([contract](../../../Obsidian/orbit-collab-core/CONTRACT.md#how-a-change-of-the-journal-appears)). A new write operation MUST pass its files and its `right` to it and MUST NOT write into the shared log itself.
5. **Workspace deltas.** Consumers key their caches on `recordsRevision` and apply the deltas of `orbit-workspace:changed`; when `records` is `null`, they read `workspace.snapshot()`. Nobody clones the whole record list per event.
6. **Board read model.** Board keeps one read model per source (tasks, decisions, comments, views, members, ballots) with its own revision, so a change of one source redraws only what shows it; record identities are frozen, so an unchanged record keeps its object and its row.
7. **Loading and overlays.** Every surface loads through a load state with an idle deadline, so every indicator ends; `runBusy` is the one way to mark a control busy. Overlays carry an owner, and each plugin closes its own at unload. A deadline rejects `runBusy`'s promise with `LoadTimeoutError`, so a caller that does not await it MUST handle the rejection, as Notify's `runRefresh` does (diagnostics `notify.refresh-failed`); some callers in Orbit Projects, Identity and Comments do not yet.
8. **Windowed lists drawn in slices.** A keyed list draws its rows in slices, so it hands that drawing to the windowing end marker (`sentinel(…).update(count, { after })`), which observes only once the rows above it are laid out; otherwise the marker is measured before the page and asks for every page at once.
9. **History after a pull.** The history store reuses its listing for up to 10 minutes. Obsidian's vault events about a pull's files come only after `syncNow()` resolves, and a pull made outside Obsidian may come with none before a query, so `orbit-sync:pulled` naming a history path and a listed record found gone also outdate the listing.

## 8. Design Rationale (`0.1.0-dev.20`)

The code holds no comments. Rationale that no test can express lives here; facts about Obsidian, Electron and Git that the code depends on are in [platform-notes.md](platform-notes.md).

1. **Identity's startup stages catch and continue.** A failure of the journal, the scope, the workspace or the member join must not leave the suite off for the session: moves and the document lifecycle keep their last state, reminders start without waiting for the scan, and the failed stage is retried at the next healthy refresh. Identity looks for a loaded Orbit Sync once startup is idle and, when Obsidian is still loading the plugins one after another, waits for `sync:first-cycle` up to 5 s before it reports Orbit Sync as not loaded.
2. **The reminder listing's key** holds every input that can change a row (journal revision, records revision, actor, team settings, members, scope, exclusions, review pages and the service's epoch), so a listing is computed once per change and never served stale. The boundary timer is capped at 15 minutes because Chromium timers do not advance while macOS sleeps.
3. **The review overlay** (the front matter a review step wrote) is dropped only by an index event whose text differs from the text the step replaced, because Obsidian's index can report the old text once more after the write.
4. **The workspace.** A document-only change still fires the legacy event, because Comments re-anchors on `documentHash`. The per-scan `allowedSource` filter stays because exclusions change without vault events. Unknown related task IDs are kept, because a task out of the scope is hidden, not deleted. The workspace never creates the change bus: a bus exists only when a subscriber needs it.
5. **Notify runs the feed first, then delivery,** so a pull is analyzed before reminder banners are decided; a cycle announces a change only when delivery state, reminders, the feed's status or an error changed; without Orbit Sync the team activity board may open once the feed has run; banners name their items from the journal, and a journal behind the feed is refreshed once per row.
6. **Orbit Sync.** Kill timeouts count awake time, so a timer that fires after a sleep never stops a fast-forward half way. Device state classes wait (account state up to 10 minutes, diagnostics up to 4 hours) to stay within the push budget of a busy team (about six pushes a minute), and a store-state write starts no cycle and is no activity. The check that follows every pull after 5 s (`AFTER_PULL_CHECK_MS`) replaces what those writes used to give a device nobody uses: a fetch soon after a pull, so a burst of changes does not wait for the minute check. The team layout is merged by wrapping `readWorkspaceFile` instead of rewriting `workspace.json`: nothing is written, there is no IO in `onload`, and nothing can be torn by a crash. The status panel keys its parts so that a click on one of its buttons keeps the focus. The visible status hides background polls, so the spinner means that something is committed, pulled or pushed.
7. **Decisions** loads only what `onload` needs and requires the dialogs, the quick vote and the index where they are first used. Its writes are guarded by the journal's load inside `mutate` and by `expectedHeads`, not by a refresh first. Its edit-rule refusals mirror Orbit Sync's guard instead of `api.access.can` alone: a vote's block, which the guard exempts, goes into a note the member may not edit, and only Turn into a vote and an agent's @ line that the guard would hold are refused. The block index keeps `stamps` inside the existing record, so the installed build keeps reading it.
8. **Comments** keeps one thread hub per app (one set of workspace listeners for every thread), keyed rows and a location cache per device and account; another device's anchor hint is removed only when it predates what this device holds, and a hint that another device removed is written again only after a growing pause, so two devices cannot flap. A manual choice survives resolution and packing. Writes and removals MUST serialize per hint file and verify that the choice is still current. The changes rail compares the last viewed Git revision per account and note, not the arrival order of author timestamps.
9. **Board** reads per source and, while the legacy events still fire, moves to the change bus only when they retire. Whiteboard gestures listen on the document and always end (pointerup, pointercancel, a move without buttons, the view's disposal).
10. **Split View** sets up the device state and the classifier in `onload`, patches the explorer at `visible`, and leaves the history tidy-up, the first-run set-up and the hidden-item scan to `idle`. A new device without settings of its own finishes the set-up when the team's settings arrive in its first session, because Orbit Sync applies them after its trust check, which can end after `idle`. `classifier.listingStamp(folder)` is the per-folder stamp for listing caches.
11. **Text.** One literal-text scanner (`collab/mentions.js` with `markdown/fences.js`) serves mention counting and the @ completion, so they agree with what Obsidian shows. `collab/flash.js` is a leaf module, so a bundle that flashes rows does not load `reveal.js`. Per-text caches (note models, line tables) have byte and entry budgets.
12. **End-to-end harness.** Hosts start with `open -g`, so an instance never takes the focus; the performance probe is injected only into perf runs, so its instruments never distort other scenarios.
