# Architecture of Orbit in Obsidian

English | [简体中文](architecture.zh-CN.md)

Orbit in Obsidian is one plugin with its source in `Obsidian/orbit/`. All modules stand on the same small kernel and work together only through the operations, events, signals and extension points declared in the contracts. Modules don't import each other's code; an import across that line is rejected by the static checks.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/architecture-overview-en-dark.svg">
  <img src="assets/readme/architecture-overview-en-light.svg" alt="Four callers ask for the same change: you on the board, AlphainO, a script, and programs connected through MCP. Their requests join one road with four gates: find the operation, check permission, ask you if it matters, and write it. Each gate can stop the change and say why. Afterwards board, note, inbox and other devices are updated." width="100%">
</picture>

## Layered dependency graph

The Mermaid diagram below reflects the exact dependency rules enforced by `Obsidian/orbit/scripts/policy.ts` and `Obsidian/orbit/scripts/boundaries.ts`. Arrows point in the direction of permitted static or typed imports; dashed arrows denote dynamic or type-only boundaries.

```mermaid
flowchart TB
  MAIN["Entry: src/main.ts"] --> REG["Registry: src/modules/index.ts, usage.ts"]
  MAIN --> UI["UI: src/ui/ (Preact + Signals)"]
  MAIN --> PLAT["Platform: src/platform/"]
  MAIN --> CON["Contracts: src/contracts/"]
  MAIN --> KERN["Kernel: src/kernel/"]
  MAIN --> SH["Shared: src/shared/"]

  REG --> MOD["Modules: src/modules/*/ (no imports between them)"]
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

## Source layers

All paths below are relative to `Obsidian/orbit/`. Run `npm run check:boundaries` from the repository root to verify every import in the source tree against `Obsidian/orbit/scripts/policy.ts`.

| Layer | Path | Responsibility | Allowed Imports |
| --- | --- | --- | --- |
| Entry | `src/main.ts` | Checks ES2024 and Web Locks, connects the plugin to Obsidian, registers views and commands, and boots the module registry | `kernel`, `contracts`, `platform`, `ui`, `shared`, `registry`, `obsidian` |
| Registry | `src/modules/index.ts`, `src/modules/usage.ts` | Wires the registered runtime modules into the kernel and attaches per-record access guards | `kernel`, `contracts`, `modules` |
| Modules | `src/modules/*/` | Implements the functions, records, views and dialogs of each module | Own folder only, `kernel`, `contracts`, `ui`, `shared`, `platform` (type-only) |
| UI | `src/ui/` | Shared shell, editors, fields, dialogs, settings rows, and design primitives built with Preact and Signals | `ui`, `kernel`, `contracts`, `shared`, `obsidian`, `preact`, `@preact/signals` |
| Platform | `src/platform/` | Host, storage, export, sync, and network adapters shared across desktop and mobile | `platform`, `kernel`, `contracts`, `shared`, `obsidian`, `desktop` (dynamic), `fflate` (static) |
| Desktop | `src/platform/desktop/` | Isolates Node.js and Electron APIs (Git, child processes, PDF printing, save dialogs, DNS-over-HTTPS, CLI bridge) | `desktop`, `platform`, `kernel`, `contracts`, `shared`, `obsidian`, Node.js built-ins and Electron |
| Workers | `src/workers/` | Background worker (`alphaino.ts`) on Pi Durable plus helper folders for indexing, metrics, and Word export | `workers`, `kernel`, `shared`, `contracts` (type-only), `@earendil-works/pi-durable`, `@earendil-works/pi-ai`, `@earendil-works/pi-schema`, `@earendil-works/chord`, `docx`, `docx/math` |
| Contracts | `src/contracts/` | Declares typed record schemas, operations, events, signals, commands, settings, and guards | `contracts`, `kernel` |
| Kernel | `src/kernel/` | Declaration runtime, permission gate (`gate.ts`), event-sourced store, scheduler, and follower engine | `kernel`, `shared` |
| Shared | `src/shared/` | Pure ECMAScript algorithms (Markdown parser, outgoing privacy verifier, path and diagram helpers) without DOM or Node APIs | `shared`, `contracts` (type-only), `yaml` |

The `obsidian` host package group in `Obsidian/orbit/scripts/policy.ts` covers `obsidian`, `@codemirror/*`, and `@lezer/*`.

## Runtime module registration

To see which modules run at startup, inspect `src/modules/index.ts`; a feature declaration in `features.ts` alone never registers a module. Across the folders under `src/modules/`:

- Registered runtime modules load via `src/modules/index.ts`, including always-on fixed modules (`access`, `component`, `config`, `docmodel`, `document`, `editor`, `export`, `guard`, `identity`, `transfer`, `ui`) and optional modules that can be switched on or off by workspace or user preference.
- Kernel and host subsystem folders (`runtime`, `ops`, `events`, `jobs`, `host`) define core kernel/host contracts and feature lists outside the optional module loader.
- The opt-in telemetry contract (`telemetry`) remains unregistered in `src/modules/index.ts` until explicitly enabled by release configuration.

Modules never poll for changes: the host reacts to startup, wake, and vault file events, commits writes through the single event-sourced store, and notifies followers strictly through the kernel event stream.

## Automatic checks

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

## Related pages

- [Wiki](wiki/README.md): what each module does, how it works and what it works with.
- [Chapter 1: How Orbit is built](wiki/01-architecture-kernel-store.md): how the kernel, the store and the archive work.
- [Calling Orbit from agents and scripts](wiki/api-operations-index.md): permission levels, MCP, the command line and revision checks.
- [Module authoring guide](../Obsidian/orbit/src/kernel/README.md): declaring records, operations, guards, and followers on the kernel.
- [Contributing](../CONTRIBUTING.md) and [Checks, hooks and CI](contributing-checks.md): development setup, topic branches and CI checks.
