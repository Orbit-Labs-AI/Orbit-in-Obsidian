---
added: 2026-11-15
updated: 2026-11-15
---

# Orbit Collab Architecture and Runtime Contracts

Domain: Orbit Collab. Type: Contract.

## 1. Suite Topology and Package Layers

Orbit Collab (`0.1.0-dev.10`) uses a three-layer architecture inside `Obsidian/`. Each layer has strict dependency rules so shared foundations remain reusable across product lines while collaboration plugins stay loosely coupled.

### 1.1 Layer 1: Shared Foundation (`Obsidian/orbit-core/`)

`Obsidian/orbit-core/` holds runtime primitives, UI widgets, CSS layers, storage helpers, Markdown parsers, statistics math, Node bridge transport, and the zero-dependency bundler.

- `orbit-core` is shared across both `orbit-collab` and `orbit-personal`.
- Modules in `orbit-core` (outside `orbit-core/collab/` and `orbit-core/locales/collab/`) MUST NOT import from `Obsidian/orbit-collab-core/` or any plugin directory.
- `orbit-core` MUST NOT declare runtime npm dependencies. It uses only Node built-ins (`node:*`) and Obsidian host packages (`obsidian`, `electron`, `@codemirror/*`, `@lezer/*`).
- Subpackages in `orbit-core` cover distinct domains:
	- `build/`: CommonJS module bundler (`bundler.mjs`) and standalone CSS layer resolver.
	- `runtime/`: `app.orbit` capability bus (`capabilities.js`), structured diagnostics (`diagnostics.js`), GitHub login validation (`login.js`), and secret storage wrappers.
	- `storage/`: atomic vault writes, JSON Lines readers, mtime+size caches, and cold compaction helpers.
	- `markdown/`: YAML frontmatter splitting (`splitFrontmatter`), mention spans, path visibility rules, and sanitized HTML/Markdown helpers.
	- `ui/`: modal shells, pickers, date pickers, pooled data tables, incremental `.update()` SVG charts, windowed virtual lists, and trajectory timelines.
	- `stats/`: pure numeric scoring curves (`sqrt`), daily caps, term ranking, and the shared Statistics dashboard (`stats-view.js`, `stats-widgets.js`).
	- `tasks/`: parameterized task-dependency graph engine (`task-graph.js`: parent, prerequisite and related edges, edge checks, cycle detection and layered layout) with stamp-keyed `WeakMap` caching.
	- `split-explorer/`: mode-neutral Split View explorer core (`explorer-core.js`, prefix-trie `classifier.js`, rules, hidden filters, history, modals, settings, and hooks) shared by Collab (`Obsidian/split-explorer/src/collab/`) and Personal (`Obsidian/orbit-personal/plugins/orbit-split-explorer/src/`).
	- `collab/`: shared collaboration data helpers (`changes.js`, `comment-anchor.js`, `comment-render.js`, `personal-tasks.js`, `properties.js`, `trajectory.js`).
	- `locales/` and `styles/`: shared, collaboration, and personal locale catalogs plus modular CSS layers (including `split-explorer.css`).
	- `node/`: temp-file CLI bridge transport (`agent.mjs`).
- `scripts/sync-orbit-core.mjs` synchronizes `Obsidian/orbit-core/` cleanly across the `orbit-collab` and `orbit-personal` release branches while respecting `scripts/release-policy.mjs` single-tool isolation.

### 1.2 Layer 2: Collaboration Core (`Obsidian/orbit-collab-core/`)

`Obsidian/orbit-collab-core/` holds the suite manifest (`suite.json`), the build entry (`build.mjs`), the agent CLI router (`agent.mjs`), wire-format schemas (`CONTRACT.md`), and the entry files of the collaboration domain modules (`store-layout.js`, `editing.js`, `notifications.js`, `review-state.js`, `vault-paths.js`, `stats.js`), most of which re-export code that lives in `Obsidian/orbit-core/`.

- `orbit-collab-core` is NOT an Obsidian plugin and has no `manifest.json`.
- `suite.json` is the single source of truth for the suite version and the 10 member plugin IDs. Every plugin `manifest.json` on the `orbit-collab` branch MUST match `suite.json.version`.
- Compatibility re-export shims in `orbit-collab-core/` (for example `changes.js`, `comment-anchor.js`, `comment-render.js`, `personal-tasks.js`, `stats.js`, `trajectory.js`, `ui-charts.js`, `ui-widgets.js` and `windowed-list.js`; most `.js` files there are three-line re-exports) forward directly to `../orbit-core/*` and MUST remain thin wrappers rather than shadowing shared implementations.
- `orbit-collab-core/task-graph.js` is the one configuring wrapper: from 0.1.0-dev.10 it creates the team's instance with `createTaskGraph({ nonFormalKinds: ["mention", "request"], inlineReason })`. Collab code MUST import the task graph through this file. The default instance that `orbit-core/tasks/task-graph.js` exports has Orbit Personal's semantics (no non-formal kinds and Personal's inline refusal text), so a direct import would let mention and request items become linkable tasks.
- The task graph caches per records array, and its stamp covers only `id`, `parentId` and `blockedBy`. Callers MUST pass a new array after any change to a task's other fields (`related`, `conflicts`, `source`, `nativeKind`); Board and `workspace.validateRelations` do.

### 1.3 Layer 3: Suite Plugins and Product Isolation

Ten Obsidian plugins form the Orbit Collab suite:

| Plugin ID | Directory | Product Name | Primary Responsibility |
| --- | --- | --- | --- |
| `orbit-identity` | `Obsidian/orbit-identity` | Orbit Identity | Git identity detection, team roster, access rules, event/task/comment/review store, recovery journal, and central agent router. |
| `orbit-sync` | `Obsidian/orbit-sync` | Orbit Sync | Local-first Git pull/merge/push engine, 3-way word/YAML/JSON merge, live CM6 patching, commit-time access holds, and `私有/` sorting. |
| `orbit-split-explorer` | `Obsidian/split-explorer` | Orbit Split View | Three-pane Human/Agent file explorer, review/log/agent filter switches, scrollable 26 px folder switcher, and context-menu pane options. |
| `orbit-board` | `Obsidian/orbit-board` | Orbit Board | List, Table, Kanban, and Canvas Whiteboard task views, task relations, reminders, and personal board projection. |
| `orbit-comments` | `Obsidian/orbit-comments` | Orbit Comments | Margin-anchored sticky-note comment threads, reactions, review requests, and inline Git change history rail. |
| `orbit-decisions` | `Obsidian/orbit-decisions` | Orbit Decisions | Single-choice and multiple-choice decentralized voting, Decision Format 1/2 in-place editing and tie-breaks, quorum rules, and change/review trajectories. |
| `orbit-notify` | `Obsidian/orbit-notify` | Orbit Notify | Unified Activity and To-do inbox, deduplicated Git/collab feed, system banners, and calibrated team statistics dashboard. |
| `orbit-projects` | `Obsidian/orbit-projects` | Orbit Projects | Folder-to-GitHub repository bindings, zero-config Git identity connection, PR/Issue review workspace, and sanitized note-to-PR export. |
| `orbit-diagrams` | `Obsidian/diagrams` | Diagrams | Pele 1.8 light/dark theme alignment for Mermaid, SVG zoom/export toolbar, and vault-only `heatmap` and `orbit-folders` blocks. |
| `orbit-tweet-card` | `Obsidian/tweet-card` | Orbit Cards | Rich reading/live-preview cards for X (Twitter), GitHub issues/PRs/repos, and web links with drag-resize width persistence. |

Product-line isolation rules:

- Plugins MUST NOT import source files directly from another plugin's `src/` folder. Cross-plugin communication MUST go through `app.orbit`, `app.plugins.getPlugin(id)?.api`, or Obsidian workspace events (`orbit-collab:change`, `orbit-identity:ready`).
- `Orbit Personal` lives on the separate `orbit-personal` branch and ships standalone editions without `Collaboration/` stores or Git roster requirements. Shared `orbit-core` changes MUST preserve both product modes.

## 2. Capability Registry and Plugin Lifecycle

### 2.1 `app.orbit` Capability Bus

`Obsidian/orbit-core/runtime/capabilities.js` attaches a frozen capability registry at `app.orbit` with three runtime modes: `collab`, `standalone`, and `personal`.

- A provider plugin registers domain capabilities via `registerCapabilities(app, { mode, providerId, capabilities, ownerToken })` and calls the returned `unregister()` disposer on `onunload`.
- `registerCapabilities` MUST reject cross-provider overwrites while another provider token owns the capability key or mode.
- `orbitOf(app).capability(name)` (and `getCapability(app, name)`) MUST return `null` when the capability is unavailable. It MUST NOT return fake no-op stubs that hide missing security or storage providers.

### 2.2 Versioned Plugin APIs and Non-Blocking Startup

- `orbit-identity` exposes `plugin.api` (`version: 1`) with an explicit `capabilities` array, read/write store methods, `editRefusal(path)`, `actor()`, and `request(op, params)`.
- Peer plugins (`orbit-decisions`, `orbit-comments`, `orbit-notify`, `orbit-sync`, `orbit-projects`) expose `plugin.api` and `agentRequest(op, params)` for domain operations routed by `agent.mjs`.
- Every plugin `onload()` MUST register views, commands, ribbon icons, editor extensions, and menus synchronously without awaiting Git subprocesses, vault scans, or network requests. Heavy initialization MUST wait for `workspace.onLayoutReady` or first view activation.
- On `onunload()`, a plugin MUST cancel timers, abort in-flight requests, settle `api.ready` cleanly, and detach registered capabilities.

## 3. Bundling and Standalone CSS Layer Injection

### 3.1 Single-File CommonJS Bundling

`node Obsidian/orbit-collab-core/build.mjs` compiles all 10 suite plugins from `Obsidian/<dir>/src/plugin.js` into `Obsidian/<dir>/main.js` (`--check` verifies byte-for-byte freshness without writing).

- Every suite plugin, including `split-explorer` and `diagrams`, builds from `src/`. Developers MUST NOT edit generated `main.js` files directly.
- Host packages (`obsidian`, `electron`, `@codemirror/*`, `@lezer/*`, `node:*`) stay external `require(...)` calls resolved by Obsidian's Electron host.

### 3.2 Standalone `orbit-core-styles` Injection

`Obsidian/orbit-core/build/bundler.mjs` inspects each plugin's module graph via `styleLayersForModules()` and injects required shared CSS layers from `Obsidian/orbit-core/styles/` (`tokens.css`, `collab-people.css`, `panel.css`, `modals.css`, `cards.css`, `markdown.css`, `charts.css`, `date-picker.css`, `pickers.css`, `trajectory.css`, `windowed-list.css`, `changes.css`, `split-explorer.css`) into the plugin's `styles.css` between deterministic markers:

```css
/* === orbit-core-styles:begin === */
...
/* === orbit-core-styles:end === */
```

- Developers MUST edit plugin-specific CSS outside the `orbit-core-styles` marker block, or edit shared CSS in `Obsidian/orbit-core/styles/` and re-run `build.mjs`.
- Because every plugin carries its required `orbit-core` style layers, every plugin MUST render complete design tokens, modals, badges, and panels even when `orbit-identity` is disabled.

## 4. Storage Tiers and State Ownership

### 4.1 Shared Vault Store (`Collaboration/`, Store Layout 2)

Shared team state lives under `Collaboration/` (`store-layout.js` Layout 2) and `Tools/obsidian/` on the `collab` Git branch:

| Path | Format | Owner / Mutator | Purpose |
| --- | --- | --- | --- |
| `Collaboration/store.json` | JSON | `orbit-identity` | Store layout marker (`layout: 2`). |
| `Collaboration/team/` | JSON + folders | `orbit-identity` | Shared scanner/roster scope (`scope.json`), decision format & tie-breaker (`team.json`), derived roster (`members.json`), and managed folder records (`folders/`). |
| `Collaboration/records/` | Markdown / Canvas / JSON | `orbit-identity`, `orbit-decisions`, `orbit-board` | Decision reference notes (`decisions/`), Canvas snapshots (`canvases/`), release records (`releases/`), `tasks.base`, and legacy task notes (`tasks/`). |
| `Collaboration/log/` | JSON / JSONL | `orbit-identity`, `orbit-comments`, `orbit-decisions`, `diagnostics.js` | Monthly causal journal events (`events/<YYYY-MM>/`), history (`history/<YYYY-MM>/`), compacted packs (`packs/events/`, `packs/history/`), deletion receipts (`purged/`), archive/tie-break flags (`flags/`), `admin/`, `documents/`, Split View history (`explorer/`), and redacted diagnostics (`diagnostics/<YYYY-MM>/<login>--<device>.jsonl`, `SINK_VERSION = 2`). |
| `Collaboration/state/` | JSON / JSONL | Per-member / per-device | Monotonic account files (`accounts/<login>/notify--<device>.json`, `reminders--<device>.json`, `workspace--<device>.json`), device readiness (`devices/<login>--<device>.json`), comment anchor hints (`anchors/`), derived snapshots (`index/`), sync conflict records (`conflicts/`), and whiteboard positions (`boards/<board>/<login>--<device>.jsonl`). |
| `Collaboration/reports/` | Markdown / JSON | Agents / maintainers | Sync and collaboration reports. |
| `Tools/obsidian/` | JSON | Maintainers / folder owners | Team sync policy (`sync.json`), sidebar layout (`layout.json`), protected paths (`protection.json`), folder owners & edit rules (`access.json`), and GitHub repository bindings (`projects.json`). |

### 4.2 Shared Plugin Config vs Device-Local State

In shared vaults where `.obsidian/plugins/<id>/data.json` may be tracked or copied across machines, plugins MUST enforce strict storage boundaries:

- **Shared plugin config (`data.json`)**: MUST contain only team-safe, non-secret defaults (for example, `"source": "auto"` in `orbit-projects`). It MUST NOT store tokens, filesystem paths outside the vault, machine hostnames, or custom API endpoints (`V3-21`).
- **OS Secret Storage (`app.secretStorage`)**: Holds credentials keyed per actor (such as `orbit-projects-github:<actor>`).
- **Vault-scoped Local Storage (`app.saveLocalStorage`)**: Holds device-specific or per-actor UI preferences, including `orbit-projects:apiBase` (custom GitHub Enterprise endpoint confirmed via `confirmApiHost`) and `orbit-projects:device:<actor>` (per-actor connection source and `allowAccountMismatch`).
- **Git-local & Ignored Plugin Caches**: `.git/orbit-sync/` holds machine-only sync locks, access holds, last-read access rules, and routine `perf` / `perf.summary` logs (`.git/orbit-sync/diagnostics/`), while `<config>/plugins/orbit-notify/stats-cache/days-v3.json` (`CACHE_VERSION = 3`) and `<config>/plugins/orbit-projects/cache.json` stay strictly Git-ignored on the local device. Nothing device-local is ever committed.

## 5. Security, Degradation, and Fail-Closed Invariants

### 5.1 Standalone Degradation vs Fail-Closed Write Enforcement

- **Read/UI Degradation**: If `orbit-identity` is disabled or still loading, peer plugins MUST NOT crash. Views render an informational empty state or read-only local data.
- **Write Enforcement (`V2-COMP-06`)**: Any action that mutates shared vault files, Collaboration records, or external GitHub publications (including `orbit-projects` note-to-PR publishing) MUST query `identity.editRefusal(path)` / `access.check` first and fail closed when identity or access verification is unavailable or denies the path.
- **Protected and Hidden Paths**: Non-maintainers MUST NOT modify `AGENTS.md`, `Guides/`, `Tools/`, `Templates/`, `.obsidian/`, or another member's files under `Memory/Members/` (`Tools/obsidian/protection.json` and `Tools/obsidian/access.json`). Automated scans, notifications, search indexes, and bridge queries MUST skip `私有/` (`hiddenPath`) and `Archive/` (`archivedPath`) unless an archive file is explicitly targeted by a human command. `orbit-sync` automatically keeps `私有/` untracked and local.

### 5.2 Cryptographic Verification and Untrusted Content Sanitization

- **Commit & Bundle Integrity**: `orbit-sync` verifies commit signatures (`signerVerified`) when attribution policy requires it and verifies `main.js` SHA-256 digests against manifest hashes before hot-reloading updated plugins after pull.
- **Per-Actor GitHub Isolation (`V3-19`)**: `orbit-projects` resolves credentials strictly for the active TeamHub Git actor (`secretStorage` -> `gh auth token --hostname <host> --user <actor>` -> `git credential fill` within a bounded 3 s timeout). If the authenticated GitHub viewer login differs from the TeamHub actor, `orbit-projects` blocks requests unless the user explicitly enables `allowAccountMismatch` for that actor (`TeamHub @actor · GitHub @viewer`).
- **DOM & Markdown Sanitization (`V3-01`, `V3-02`, `V3-13`)**: External GitHub Issue/PR bodies, comments, and web card metadata MUST render through sanitized DOM construction (allowlisted tags, stripped event handlers, `http:`/`https:` URL schemes only). Note-to-PR export (`publish.js`) strips vault-internal frontmatter, resolves or strips internal wikilinks, blocks path traversal, and requires explicit confirmation before contacting any non-default API host.

## 6. Performance and Caching Invariants (`0.1.0-dev.9`)

Every plugin MUST keep keystroke latency, pane switching, and background sync free of main-thread stalls:

- **`orbit-identity`**: Uses incremental metadata listeners, `mtime + size` keyed JSON/JSONL shard caches, precompiled access-rule matchers, and coalesced `orbit-collab:change` broadcasts.
- **`orbit-split-explorer`**: Memoizes path classification (`Classifier`), pre-parses `YYYY-MM-DD` date prefixes once per sort batch, memoizes `getSortedFolderItems` per folder state, and renders the 26 px horizontal folder switcher without synchronous DOM measurement loops.
- **`orbit-notify`**: Persists extracted daily Git and Collaboration metrics in `<config>/plugins/orbit-notify/stats-cache/days-v3.json` (`CACHE_VERSION = 3`, written only when Git-ignored), runs single-pass `git log` extraction, and guards slow-span diagnostics with `sleepGuard` (Electron `powerMonitor` suspend/resume tracking plus wall-vs-monotonic clock drift detection) so laptop sleep never emits false performance warnings.
- **`orbit-projects`**: Uses conditional `ETag` / `If-None-Match` HTTP caching, precomputes lowercase search keys and participant sets on load, memoizes `loadPublished` SHA-256 content hashes, sends `User-Agent: Orbit-Projects/0.1.0` on every GitHub REST call, and never triggers 60-minute fetch lockouts on transient network errors (`V2-COMP-05`).
- **`orbit-board`, `orbit-comments`, `orbit-decisions`, `orbit-diagrams`, `orbit-tweet-card`**: Use windowed virtual scrolling for long lists, single-pass CodeMirror 6 decoration sets for margin comments and Git change rails, cached Mermaid render dimensions, and bounded concurrency for external card metadata fetches.
