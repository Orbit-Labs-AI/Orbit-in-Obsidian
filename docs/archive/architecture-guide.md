---
added: 2026-11-15
updated: 2026-12-23
origin: agent
status: review
---

# Architecture & Trust Model

English | [简体中文](../../zh-CN/orbit-collab/architecture.md) · [Architecture & contracts reference](../../../agent/orbit-collab/architecture-and-contracts.md)

> [!CAUTION]
> This guide was drafted by an agent from the verified Orbit in Obsidian Team 0.1.0-dev.20 source code and is open for team review.

**Orbit in Obsidian Team** is engineered around two principles that rarely coexist in collaboration software: **instant local plain-text ownership** and **structured, tamper-evident team coordination**. This guide explains how the three-layer architecture keeps ten plugins cohesive without brittle coupling, how Git merges concurrent activity cleanly, and how security boundaries protect shared vaults and external repositories.

## Three-Layer Architecture

How does Orbit in Obsidian share UI components, parsers, and build tooling across ten team plugins—and a separate personal edition—without turning into a monolith? The codebase separates responsibilities into three strict layers.

```mermaid
flowchart TB
    accTitle: Orbit in Obsidian Team three-layer package architecture
    accDescr: Shows Orbit Core at the foundation feeding both Orbit Collab Core on the collaboration branch and Orbit in Obsidian Personal on its own branch, which use the same Orbit Core files, with Orbit Collab Core coordinating the ten suite plugins.

    subgraph Layer1["Layer 1: Shared Foundation"]
        Core["Orbit Core (runtime, UI kit and charts, statistics dashboard, task graph, Split View core, storage, markdown, styles, bundler)"]
    end

    subgraph Layer2["Layer 2: Collaboration Coordinator"]
        CollabCore["Orbit Collab Core (suite manifest, store layout, merge rules, agent router)"]
    end

    subgraph Layer3["Layer 3: Ten Suite Plugins"]
        Identity["Orbit Identity"]
        Sync["Orbit Sync"]
        Explorer["Orbit Split View"]
        Workflows["Board / Comments / Decisions / Notify"]
        Projects["Orbit Projects"]
        Content["Diagrams / Orbit Cards"]
    end

    Personal["Orbit in Obsidian Personal (own branch, same Orbit Core)"]

    Core --> CollabCore
    Core --> Personal
    CollabCore --> Identity
    CollabCore --> Sync
    CollabCore --> Explorer
    CollabCore --> Workflows
    CollabCore --> Projects
    CollabCore --> Content
```

Each layer depends only downward, ensuring shared UI or storage improvements benefit every plugin without creating circular dependencies.

The folders inside **Orbit Core** follow the same idea. Words and styles come first, then what runs everything (start, timing, language), then files, Git and the task graph, the text of a note, the controls on screen, and the statistics and the team's records. Comments, projects and the file explorer stand on top of these and never use each other. Tests refuse new code that breaks this order: a part that reaches upward, a circle of parts that need each other, or a plugin that reads another plugin's private data.

### 1. Orbit Core (Shared Foundation)

At the base sits **Orbit Core**, a zero-dependency toolkit built exclusively on Node built-ins and Obsidian's desktop APIs. It provides the CommonJS bundler, the capability registry, structured diagnostics with laptop-sleep detection, atomic file helpers, sanitized Markdown renderers, numeric scoring curves, locale catalogs, and modular design-system stylesheets.

From 0.1.0-dev.10, Orbit Core also holds the larger parts that the team suite and Orbit in Obsidian Personal both show: the **Orbit Split View** explorer core and its stylesheet, the statistics dashboard with its widgets and charts, and the task-dependency graph. Each part exists once. The team suite connects it to the team's data through thin adapters, and Orbit in Obsidian Personal through its own. A fix or a speed-up in one of these parts therefore reaches both editions with their next builds, and a sync script (`scripts/sync-orbit-core.mjs`) keeps the `Obsidian/orbit-core/` folder byte-identical on both branches.

### 2. Orbit Collab Core (Suite Coordinator)

Above the foundation sits **Orbit Collab Core**. Rather than running as an eleventh plugin inside Obsidian, it serves as the compile-time and CLI coordination layer: it defines the lockstep suite manifest, the version-2 collaboration directory schema, three-way prose and YAML helpers, and the local command-line bridge used by AI agents.

### 3. Ten Suite Plugins and the Orbit in Obsidian Personal Boundary

At the top sit the ten installable Obsidian plugins. Every plugin compiles from modular source files into a single self-contained script with zero external npm packages. Meanwhile, **Orbit in Obsidian Personal** lives on its own branch and reuses the same **Orbit Core** files to ship lightweight standalone plugins for solo vaults—keeping team roster and Git sync machinery completely out of single-user builds.

## High Cohesion and Loose Coupling

### Capability Registry Instead of Hard Imports

Orbit plugins use public interfaces rather than importing each other's source files. During an update, a plugin can still use the previous interface if the other plugin has not reloaded yet. Obsidian also keeps a read-only registry of shared capabilities (`app.orbit`):

- **Explicit provider ownership**: When **Orbit Identity** or **Orbit Comments** loads, it registers its versioned domain API and releases it cleanly when unloaded. Another plugin cannot silently overwrite an active provider.
- **Honest absence instead of fake stubs**: When an optional plugin is disabled, querying its capability returns empty immediately rather than a silent no-op stub. Peer plugins can hide optional buttons or show a clear read-only banner without crashing.
- **Instant startup**: A plugin's load only registers its views, commands, and menus. Vault indexing, Git inspection, and network requests wait for the start's shared milestones (Identity knows the actor, has read the journal and the workspace, Orbit Sync's first cycle, and Obsidian's idle time), and a view first shows what this device saved last, then updates in the background. In the isolated test environment, on a vault of 120 notes with the **Orbit Notify** panel visible, a reload reached a workspace that answers input after 0.36 seconds, where 0.1.0-dev.11 took 10.2 seconds; a larger vault takes longer.

### Standalone CSS Layer Bundling

Disabling one plugin must never leave the others unstyled. The **Orbit Core** bundler analyzes each plugin's dependency graph at build time and bundles the shared kit layers it needs—design tokens, overlays, controls, structures, charts, pickers, lists, diffs, and timelines. At run time each window holds one kit stylesheet: its first layers are added when the first plugin loads, the others when a view first needs them, and every bundle carries the suite's build stamp, so the newest build's styles are kept when two builds meet. Every plugin looks complete whether installed as a full ten-plugin suite or enabled on its own.

## Local-First Git Event Log and CRDT Convergence

How can multiple teammates and agents create tasks, resolve comments, and mark notifications read offline without causing Git merge conflicts on every push? Orbit in Obsidian Team pairs append-only event shards with monotonic per-member state files and strictly isolated local caches.

```mermaid
flowchart LR
    accTitle: Shared collaboration store versus device-local state
    accDescr: Illustrates how edits from people and agents route through Orbit Identity into Git-synced Markdown notes, append-only Collaboration shards, and per-member CRDT files, while tokens and performance caches stay inside device-local storage.

    Actor["Member or AI Agent"] --> Router["Orbit Identity & Peer APIs"]
    Router --> Notes["Vault Markdown Notes"]
    Router --> Store["Collaboration/log & records (events, packs, flags, decisions)"]
    Router --> MemberState["Collaboration/state/accounts/login (per-device watermarks)"]
    Router --> LocalTier["Device-Local Storage (OS keychain, local API host, .git & plugin caches)"]
    Notes --> GitBranch["Shared Git Branch (collab)"]
    Store --> GitBranch
    MemberState --> GitBranch
```

Shared team knowledge converges through Git, while secrets, machine endpoints, and high-churn caches never enter version control.

### Append-Only Collaboration Records

Instead of rewriting one giant JSON database file whenever someone checks off a task or adds a margin reply, **Orbit Identity** records structured changes inside `Collaboration/log/` and `Collaboration/records/` as partitioned monthly event files, history packs, content-free flags, and decision reference notes. Concurrent additions on different machines touch separate files and merge cleanly during background Git pulls.

### Monotonic Account State Across Devices

If read marks disappear after you start a laptop, check its date and time. Orbit keeps marks dated more than a day ahead but sets them aside until the clock catches up. After correcting the clock, reopen the inbox to see them. A later change you made to a snooze or tab still takes precedence.

When you read notifications on a desktop workstation and open your laptop later, your inbox stays in sync through `Collaboration/state/accounts/<login>/`. Each device writes its own small content-free receipt file (`notify--<device>.json`, `identity--<device>.json`, `workspace--<device>.json`), and **Orbit Identity** plus **Orbit Notify** merge read marks, archived to-dos, and snoozes newest-first across your devices so state never regresses or conflicts.

If a file from this or another device is busy, Orbit keeps your earlier marks and retries automatically. The inbox keeps the rows you can already see. You do not need to mark the same notifications as read again.

When you quit Obsidian, Orbit saves pending read marks, archived to-dos, snoozes, tab changes, whiteboard moves and diagnostics on this device. These saves share a 3-second limit. Quitting does not force a push to the team.

### Strict Separation of Shared vs. Device-Local Storage

Because teams often sync `.obsidian/plugins/` settings across members, Orbit in Obsidian Team enforces strict rules on where settings live:

- **Shared vault files**: Team configuration under `Tools/obsidian/` (sync policy, folder access rules, protected paths, and project folder-to-repo bindings), collaboration records under `Collaboration/`, and safe plugin defaults (such as `"auto"` credential discovery).
- **OS keychain & vault-local storage**: Personal GitHub tokens (keyed per member login), custom GitHub Enterprise API hosts, and per-actor account mismatch preferences.
- **Git-local & ignored caches**: Sync locks, temporary access holds, and routine performance telemetry live inside `.git/orbit-sync/`, while **Orbit Projects**' GitHub store (`snapshots/`), **Identity**'s parse cache and the activity statistics cache (`stats-cache/days-v1.json`) stay in Git-ignored local plugin folders. Only actionable warnings and errors are redacted and written to shared diagnostic logs.

## Security and Fail-Closed Trust Model

How does Orbit in Obsidian Team prevent accidental overwrites of protected guides, credential mix-ups on shared workstations, or malicious HTML inside external pull requests? Write operations follow a **fail-closed** verification sequence.

```mermaid
sequenceDiagram
    accTitle: Fail-closed write and publish verification flow
    accDescr: Shows a user or agent action checking identity and path ownership first, holding unauthorized commits locally during sync, and sanitizing content plus verifying actor credentials before publishing to GitHub.

    participant User as Member or Agent
    participant Identity as Orbit Identity
    participant Sync as Orbit Sync
    participant Projects as Orbit Projects

    User->>Identity: Request edit or publish on vault path
    Identity-->>User: Evaluate actor login and path ownership rules
    alt Path is protected or unowned
        Identity-->>User: Refuse write (fail closed)
        Sync->>Sync: Hold unauthorized local change out of commit
    else Path is permitted
        User->>Sync: Save note and trigger background sync
        Sync->>Sync: Verify remote commit signatures and plugin SHA-256 hashes
        User->>Projects: Publish vetted note to GitHub pull request
        Projects->>Projects: Match per-actor credential and sanitize Markdown/HTML
    end
```

Every write boundary checks identity and path permissions before anything reaches the shared `collab` branch or an external GitHub repository.

### Verified Git Attribution and Bundle Integrity

- **Maintainers in force at each commit**: **Orbit Sync** judges each change to the team's Obsidian settings and plugin files by the maintainers in force at the commit that wrote it, never by a merge commit; once the team keeps `Tools/obsidian/allowed_signers`, a maintainer's commit must also pass SSH signature verification with a key whose principal names that maintainer. A pull that would write a second spelling of a tracked name (letter case, Unicode form, Windows short names) is refused before Git writes anything.
- **Hot-reload hash verification**: When a background Git pull updates plugin bundles inside the vault, **Orbit Sync** verifies `main.js` SHA-256 digests before reloading code into Obsidian's Electron process.
- **Keep what ran**: A failed or impossible check never deletes a file and never turns a plugin off: the device keeps the version it ran before the pull, holds the file from commits and reports it.

### Path Ownership, Private Isolation, and Sanitized Publishing

- **Fail-closed write guards**: Protected governance folders, shared templates, tool scripts, and another member's personal memory files reject unauthorized agent writes immediately and are held back by **Orbit Sync** before commit if edited on disk.
- **Automatic private isolation**: Everything inside `私有/` is excluded from agent searches, notification indexes, and Git commits, while `Archive/` stays out of automated scans unless you inspect a specific archived page directly.
- **Per-actor GitHub isolation & DOM sanitization**: **Orbit Projects** scopes tokens to the active vault member login, requires explicit confirmation before contacting non-default API hosts, renders external GitHub comments through an allowlisted DOM sanitizer (never raw `innerHTML`), and strips internal vault frontmatter and private links when exporting notes to pull requests.
