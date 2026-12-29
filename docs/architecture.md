# Architecture of Orbit in Obsidian

English | [简体中文](architecture.zh-CN.md)

Orbit in Obsidian 0.1.0-dev.24 lives as a single unified plugin under `Obsidian/orbit/`. All 63 source module directories sit on 1 small kernel and collaborate solely through declared contracts, operations, events, signals, and contribution points. Direct imports between sibling modules are forbidden and rejected at check time.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-overview-en-dark.svg">
  <img src="assets/architecture-overview-en-light.svg" alt="Orbit in Obsidian layered architecture overview: entry, registry, 63 modules, shared UI, platform and desktop isolation, Pi Durable workers, contracts, kernel, and pure shared layer.">
</picture>

## Layered Dependency Graph

The Mermaid diagram below reflects the exact dependency rules enforced by `Obsidian/orbit/scripts/policy.ts` and `Obsidian/orbit/scripts/boundaries.ts`. Arrows point in the direction of permitted static or typed imports; dashed arrows denote dynamic or type-only boundaries.

```mermaid
flowchart TB
  MAIN["Entry: src/main.ts"] --> REG["Registry: src/modules/index.ts, usage.ts"]
  MAIN --> UI["UI: src/ui/ (Preact + Signals)"]
  MAIN --> PLAT["Platform: src/platform/"]
  MAIN --> CON["Contracts: src/contracts/"]
  MAIN --> KERN["Kernel: src/kernel/"]
  MAIN --> SH["Shared: src/shared/"]

  REG --> MOD["Modules: src/modules/*/ (63 folders, no sibling imports)"]
  REG --> CON
  REG --> KERN

  MOD --> UI
  MOD --> CON
  MOD --> KERN
  MOD --> SH
  MOD -. "type-only" .-> PLAT

  UI --> CON
  UI --> KERN
  UI --> SH

  PLAT -. "dynamic import" .-> DESK["Desktop: src/platform/desktop/ (Node + Electron)"]
  PLAT --> CON
  PLAT --> KERN
  PLAT --> SH

  DESK --> PLAT
  DESK --> CON
  DESK --> KERN
  DESK --> SH

  WORK["Workers: src/workers/ (Pi Durable + docx)"] --> KERN
  WORK --> SH
  WORK -. "type-only" .-> CON

  CON --> KERN
  KERN --> SH
  SH -. "type-only" .-> CON
```

## 10-Layer Source Layout

All paths below are relative to `Obsidian/orbit/`. Run `npm run check:boundaries` from the repository root to verify every import in the source tree against `Obsidian/orbit/scripts/policy.ts`.

| Layer | Path | Responsibility | Allowed Imports |
| --- | --- | --- | --- |
| Entry | `src/main.ts` | Checks ES2024 and Web Locks, connects the plugin to Obsidian, registers views and commands, and boots the module registry | `kernel`, `contracts`, `platform`, `ui`, `shared`, `registry`, `obsidian` |
| Registry | `src/modules/index.ts`, `src/modules/usage.ts` | Wires the 57 registered runtime modules into the kernel and attaches per-record access guards | `kernel`, `contracts`, `modules` |
| Modules | `src/modules/*/` | Implements feature logic, records, views, dialogs, and declarations across 63 module folders | Own folder only, `kernel`, `contracts`, `ui`, `shared`, `platform` (type-only) |
| UI | `src/ui/` | Shared shell, editors, fields, dialogs, settings rows, and design primitives built with Preact and Signals | `ui`, `kernel`, `contracts`, `shared`, `obsidian`, `preact`, `@preact/signals` |
| Platform | `src/platform/` | Host, storage, export, sync, and network adapters shared across desktop and mobile | `platform`, `kernel`, `contracts`, `shared`, `obsidian`, `desktop` (dynamic), `fflate` (static) |
| Desktop | `src/platform/desktop/` | Isolates Node.js and Electron APIs (Git, child processes, PDF printing, save dialogs, DNS-over-HTTPS, CLI bridge) | `desktop`, `platform`, `kernel`, `contracts`, `shared`, `obsidian`, Node.js built-ins and Electron |
| Workers | `src/workers/` | Background worker (`alphaino.ts`) on Pi Durable plus helper folders for indexing, metrics, and Word export | `workers`, `kernel`, `shared`, `contracts` (type-only), `@earendil-works/pi-durable`, `@earendil-works/pi-ai`, `@earendil-works/pi-schema`, `@earendil-works/chord`, `docx`, `docx/math` |
| Contracts | `src/contracts/` | Declares typed record schemas, 779 operations, 48 events, 32 signals, 112 commands, 126 settings, and guards | `contracts`, `kernel` |
| Kernel | `src/kernel/` | Declaration runtime, permission gate (`gate.ts`), event-sourced store, scheduler, and follower engine | `kernel`, `shared` |
| Shared | `src/shared/` | Pure ECMAScript algorithms (4-layer Markdown parser, outgoing privacy verifier, path and diagram helpers) without DOM or Node APIs | `shared`, `contracts` (type-only), `yaml` |

The `obsidian` host package group in `Obsidian/orbit/scripts/policy.ts` covers `obsidian`, `@codemirror/*`, and `@lezer/*`.

## Runtime Module Registration

To see which modules run at startup, inspect `src/modules/index.ts`; a feature declaration in `features.ts` alone never registers a module. Across the 63 folders under `src/modules/`:

- **57 registered runtime modules** load via `src/modules/index.ts`, including 11 always-on fixed modules (`access`, `component`, `config`, `docmodel`, `document`, `editor`, `export`, `guard`, `identity`, `transfer`, `ui`) and 46 optional modules that can be switched on or off by workspace or user preference.
- **5 kernel and host subsystem folders** (`runtime`, `ops`, `events`, `jobs`, `host`) define core kernel/host contracts and feature lists outside the optional module loader.
- **1 opt-in telemetry contract** (`telemetry`) remains unregistered in `src/modules/index.ts` until explicitly enabled by release configuration.

Modules never poll for changes: the host reacts to startup, wake, and vault file events, commits writes through the single event-sourced store, and notifies followers strictly through the kernel event stream.

## Automatic Enforcement Checks

Every architectural boundary is checked mechanically in CI and local development rather than left to manual review:

| Command | Script | What It Enforces |
| --- | --- | --- |
| `npm run check:boundaries` | `Obsidian/orbit/scripts/boundaries.ts` | Rejects cross-module imports, `require()`, non-`.ts` local imports, package re-exports, unauthorized `vault.read` / `vault.cachedRead` / `vault.readBinary` / `vault.adapter.read*` calls outside allowlisted readers in `policy.ts`, non-`telemetry` module-level `net` declarations, and unscoped `wholeStay` subscriptions. |
| `npm run typecheck` | `tsc -p Obsidian/orbit && node Obsidian/orbit/scripts/mobile.ts` | Runs strict TypeScript checks for both desktop and mobile (`tsconfig.mobile.json`), proving that mobile builds contain zero Node.js or Electron imports. |
| `npm run check:budgets` | `Obsidian/orbit/scripts/build.ts --check` | Builds into `Obsidian/orbit/dist/`, accepts only `manifest.json`, `main.js`, and `styles.css`, rejects unexpected artifacts, and enforces output size budgets. |
| `npm run check:settings` | `Obsidian/orbit/scripts/check-settings.ts` | Validates every setting declaration, search wording, default value, and scope against the unified settings registry. |
| `npm run check:registry` | `Obsidian/orbit/scripts/registry.ts` | Verifies module lists, feature registries, canonical vocabulary (`words.jsonl`), and legacy migration records. |
| `npm run check:docs` | `Obsidian/orbit/scripts/docs.ts --check` | Checks bilingual EN/ZH structural parity, code spans, numeric consistency, bold punctuation, guide indexes, and reference staleness. |
| `npm run check:look` | `Obsidian/orbit/scripts/look/build.ts --check` | Verifies compiled theme tokens and stylesheet outputs stay in sync with source tokens. |
| `npm run check:craft` | `Obsidian/orbit/scripts/craft.ts` | Checks code hygiene and repository craft invariants across `Obsidian/orbit/`. |
| `npm run check:notices` | `Obsidian/orbit/scripts/notices.ts --check` | Verifies `THIRD_PARTY_NOTICES.txt` matches bundled third-party licenses. |
| `npm run check:public` | `scripts/public-readiness.mjs --check-public` | Verifies public-release hygiene, metadata, and repository readiness gates. |

## Related Pages

- [Documentation Wiki Master Hub](wiki/README.md) — Role-based reading paths and complete 63-module directory.
- [Chapter 01: Architecture, Kernel and Store](wiki/01-architecture-kernel-store.md) — Deep dive into kernel execution, storage, and lifecycle.
- [API, Operations, Events, MCP and CLI Index](wiki/api-operations-index.md) — Full contract census, permission model, and invocation protocols.
- [Module Authoring Guide](../Obsidian/orbit/src/kernel/README.md) — Declaring records, operations, guards, and followers on the kernel.
- [Contributing](../CONTRIBUTING.md) and [Checks, Hooks, and CI](contributing-checks.md) — Development setup, topic-branch workflow, and CI gates.
