# Architecture of Orbit in Obsidian

English | [简体中文](architecture.zh-CN.md)

The unified plugin lives in `Obsidian/orbit/`. All features sit on a small kernel and meet only through declared contracts, operations, events, and contribution points. Modules never import each other directly.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg">
  <img src="assets/architecture-light.svg" alt="Orbit in Obsidian source layers. scripts/policy.ts defines the import rules and scripts/boundaries.ts checks them when you run npm run check:boundaries.">
</picture>

## Source layout

Paths are relative to `Obsidian/orbit/`. Run `npm run check:boundaries` to check imports against the rules in `Obsidian/orbit/scripts/policy.ts`.

| Layer | Path | Responsibility | Allowed imports |
| --- | --- | --- | --- |
| Entry | `src/main.ts` | Connects the plugin to Obsidian, registers views and commands, and boots the module registry | `kernel`, `contracts`, `platform`, `ui`, `shared`, `registry`, `obsidian` |
| Registry | `src/modules/index.ts` | Wires active modules into the runtime and attaches record access rules | `kernel`, `contracts`, `modules` |
| Modules | `src/modules/*/` | Implements feature logic, records, views, and declarations | Own folder only, `kernel`, `contracts`, `ui`, `shared`, `platform` (types), `docx` (dynamic/types) |
| UI | `src/ui/` | Shared shell, editors, fields, dialogs, settings rows, and parts built with Preact and Signals | `ui`, `kernel`, `contracts`, `shared`, `obsidian`, `preact`, `@preact/signals` |
| Platform | `src/platform/` | Host, storage, export, sync, and network adapters | `platform`, `kernel`, `contracts`, `shared`, `obsidian`, `desktop` (dynamic), `fflate` |
| Desktop | `src/platform/desktop/` | Isolates Node.js and Electron calls (Git, processes, printing, save dialogs, DNS) | `desktop`, `platform`, `kernel`, `contracts`, `shared`, `obsidian`, Node/Electron |
| Workers | `src/workers/` | Background worker (`alphaino.ts`) on Pi Durable plus helper folders for indexing and metrics | `workers`, `kernel`, `shared`, `contracts` (types), `@earendil-works/*` |
| Contracts | `src/contracts/` | Declares record shapes, operations, events, guards, and settings per module | `contracts`, `kernel` |
| Kernel | `src/kernel/` | Declarations, permission gate, store access, jobs, and followers | `kernel`, `shared` |
| Shared | `src/shared/` | Pure ECMAScript helpers without DOM or Node APIs | `shared`, `contracts` (types), `yaml` |

To see which modules run, check `src/modules/index.ts`. A feature declaration in `features.ts` alone does not register a module.

## Guardrails enforced automatically

- No cross-module imports: `npm run check:boundaries` rejects any import from one module folder into another. Shared behavior belongs in `src/contracts/`, `src/shared/`, `src/ui/`, or a declared contribution point.
- Privacy-checked vault reads: Direct calls to Obsidian read methods (`vault.read`, `vault.cachedRead`, `vault.readBinary`, `vault.adapter.read`, `vault.adapter.readBinary`) are allowed only inside the readers listed in `Obsidian/orbit/scripts/policy.ts`.
- Desktop isolation: Node.js built-ins and Electron modules are permitted only under `src/platform/desktop/`, which `src/platform/` loads dynamically so mobile type checking (`Obsidian/orbit/tsconfig.mobile.json`) excludes Node types.
- Build size and notices: `npm run build` writes to `Obsidian/orbit/dist/` unless you specify `--out <dir>`. Run `npm run check:budgets` to build `manifest.json`, `main.js`, and `styles.css`, refuse any other output, and print the size of each part. Run `npm run check:notices` to verify `THIRD_PARTY_NOTICES.txt`.

## Related pages

- [Module authoring guide](../Obsidian/orbit/src/kernel/README.md) — declaring records, operations, guards, and followers on the kernel.
- [Contributing](../CONTRIBUTING.md) — setup and change workflow.
- [Checks, hooks, and CI](contributing-checks.md) — commands, documentation policy, and label rules.
- Legacy multi-plugin architecture notes are archived under `docs/archive/legacy-dev23/agent-orbit-collab/`; `docs/archive/README.md` lists them.
