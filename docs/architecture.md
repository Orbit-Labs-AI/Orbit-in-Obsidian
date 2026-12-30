# Architecture of Orbit in Obsidian

English | [简体中文](architecture.zh-CN.md)

A due date can change on the board, through AlphainO, or from a script. As the figure shows, each caller requests the same operation. The kernel checks permission and asks for confirmation when required. If the task changed during review, the caller must check the new version before writing.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/architecture-overview-en-dark.svg">
  <img src="assets/readme/architecture-overview-en-light.svg" alt="Four callers ask for the same change: you on the board, AlphainO, a script, and programs connected through MCP. Their requests join one road with four gates: find the operation, check permission, ask you if it matters, and write it. Each gate can stop the change and say why. Afterwards board, note, inbox and other devices are updated." width="100%">
</picture>

Orbit is one plugin in `Obsidian/orbit/`. A module cannot import another module's implementation. To expose behavior, declare an operation, event, signal, setting, record collection, or extension point in a contract. To reuse code, put pure logic in `src/shared/` and shared interface components in `src/ui/`.

## Layered dependency graph

Each arrow points from the importing layer to a layer it may import. Dashed arrows mark type-only or dynamic imports. For example, a module may use a platform type but cannot load desktop code. The [import policy](../Obsidian/orbit/scripts/policy.ts) also restricts external packages, listed below.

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

Paths are relative to `Obsidian/orbit/`. Within a layer, files can import one another except in the registry and across module folders. The host packages are `obsidian` and the specific CodeMirror and Lezer packages listed in `hostPackages`, not their entire namespaces.

| Source | Responsibility | External imports |
| --- | --- | --- |
| `src/main.ts` | Check ES2024 and Web Locks, connect to Obsidian, register views and commands, and start the registry | Host packages |
| `src/modules/index.ts`, `src/modules/usage.ts` | Register modules with the kernel and attach per-record access guards | None |
| `src/modules/*/` | Implement each module's features, records, views, and dialogs | None |
| `src/ui/` | Provide the shared shell, editors, fields, dialogs, settings rows, and design components | Host packages, `preact`, `@preact/signals` |
| `src/platform/` | Adapt host services, storage, export, sync, and networking for desktop and mobile | Host packages and static imports of `fflate` |
| `src/platform/desktop/` | Isolate Git, child processes, PDF printing, save dialogs, DNS over HTTPS, and the command-line bridge | Host packages, Node.js built-ins, Electron |
| `src/workers/` | Run AlphainO on Pi Durable in `alphaino.ts`. Helpers in `index/`, `metrics/`, and `word/` handle indexing, metrics, and Word export | `@earendil-works/pi-durable`, `@earendil-works/pi-ai`, `@earendil-works/pi-schema`, `@earendil-works/chord`, `docx`, `docx/math` |
| `src/contracts/` | Declare typed record schemas, operations, events, signals, commands, settings, and guards | None |
| `src/kernel/` | Check permissions in `gate.ts`, run declarations, store changes as events, schedule jobs, and notify subscribers | None |
| `src/shared/` | Parse Markdown, check outgoing content for private data, and handle paths and diagrams without DOM or Node APIs | `yaml` |

## Runtime module registration

A row in `features.ts` describes a feature. Its [code link](../Obsidian/orbit/registry/README.md) comes from a declaration, an explicit link to an existing declaration in `refs`, or the row’s `code` field. Neither loads a module. To see what runs, start with the [runtime registry](../Obsidian/orbit/src/modules/index.ts).

- A contract marked `fixed: true` stays enabled. This applies to `access`, `component`, `config`, `docmodel`, `document`, `editor`, `export`, `flow-gate`, `guard`, `identity`, `transfer`, and `ui`. Workspace or personal settings control optional modules.
- The `runtime`, `ops`, `events`, `jobs`, and `host` folders under `src/modules/` describe kernel and host services. The registry does not load them as optional modules.
- Direct builds with usage reporting add `telemetry` through [the separate usage registry](../Obsidian/orbit/src/modules/usage.ts). The standard registry does not load it.

The host reacts to startup, wake, and vault file events. Modules subscribe to changes rather than polling one another. The kernel records writes in one event store and uses the event stream to notify subscribers.

## Automatic checks

Run these from the repository root:

- `npm run check:boundaries` checks the import graph, rejects `require()`, local imports without a `.ts` extension, and package re-exports. It restricts direct vault reads to approved readers, module-level `net` declarations to `telemetry`, and `wholeStay` subscriptions to their allowed scope.
- `npm run typecheck` checks desktop and mobile TypeScript. The mobile configuration excludes Node types.
- `npm run check:budgets` compiles in memory, validates the manifest, accepts only `manifest.json`, `main.js`, and `styles.css`, checks `THIRD_PARTY_NOTICES.txt`, and reports sizes. To write files to `dist/`, run `npm run build`.

See [all verification commands](contributing-checks.md#verification-commands). To check the generated reference against declarations, use `node Obsidian/orbit/scripts/docs.ts --check --release` in addition to `npm run check:docs`.

## Related pages

- [Wiki](wiki/README.md): what each module does, how it works and what it works with.
- [Chapter 1: How Orbit is built](wiki/01-architecture-kernel-store.md): how the kernel, the store and the archive work.
- [Calling Orbit from agents and scripts](wiki/api-operations-index.md): permission levels, MCP, the command line and revision checks.
- [Module authoring guide](../Obsidian/orbit/src/kernel/README.md): declaring records, operations, guards, and followers on the kernel.
- [Contributing](../CONTRIBUTING.md) and [Checks, hooks and CI](contributing-checks.md): development setup, topic branches and CI checks.
