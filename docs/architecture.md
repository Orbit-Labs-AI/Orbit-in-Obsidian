# Architecture of Orbit in Obsidian

English | [简体中文](architecture.zh-CN.md)

The unified plugin lives in `Obsidian/orbit/`. All features sit on a small kernel and meet only through declared contracts, operations, events, and contribution points. Modules never import each other directly.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg">
  <img src="assets/architecture-light.svg" alt="Orbit in Obsidian source layers and allowed dependencies enforced by scripts/policy.ts">
</picture>

## Source layout

Counts reflect `Obsidian/orbit/src/` on this branch. Allowed imports are enforced by `Obsidian/orbit/scripts/policy.ts` and verified with `npm run check:boundaries`.

| Layer | Path | Count | Responsibility | Allowed imports |
| --- | --- | --- | --- | --- |
| Entry | `src/main.ts` | 1 file | Connects the plugin to Obsidian, registers views and commands, and boots the module registry | `kernel`, `contracts`, `platform`, `ui`, `shared`, `registry`, `obsidian` |
| Registry | `src/modules/index.ts` | 1 file | Wires active modules into the runtime and attaches record access rules | `kernel`, `contracts`, `modules` |
| Modules | `src/modules/*/` | 56 folders (41 registered) | Implements feature logic, records, views, and declarations | Own folder only, `kernel`, `contracts`, `ui`, `shared`, `platform` (types), `docx` (dynamic/types) |
| UI | `src/ui/` | 6 subfolders (60 parts) | Shared shell, editors, fields, dialogs, settings rows, and parts built with Preact and Signals | `ui`, `kernel`, `contracts`, `shared`, `obsidian`, `preact`, `@preact/signals` |
| Platform | `src/platform/` | 6 subfolders (plus `desktop`) | Host, storage, export, sync, and network adapters | `platform`, `kernel`, `contracts`, `shared`, `obsidian`, `desktop` (dynamic), `fflate` |
| Desktop | `src/platform/desktop/` | 1 subfolder | Isolates Node.js and Electron calls (Git, processes, printing, save dialogs, DNS) | `desktop`, `platform`, `kernel`, `contracts`, `shared`, `obsidian`, Node/Electron |
| Workers | `src/workers/` | 1 entry (3 helper subfolders) | Background worker (`alphaino.ts`) on Pi Durable plus helper folders for indexing and metrics | `workers`, `kernel`, `shared`, `contracts` (types), `@earendil-works/*` |
| Contracts | `src/contracts/` | 59 files | Declares record shapes, operations, events, guards, and settings per module | `contracts`, `kernel` |
| Kernel | `src/kernel/` | 10 files | Declarations, permission gate, store access, jobs, and followers | `kernel`, `shared` |
| Shared | `src/shared/` | 36 entries | Pure ECMAScript helpers without DOM or Node APIs | `shared`, `contracts` (types), `yaml` |

15 folders under `src/modules/` currently hold feature declarations (`features.ts`) or partial code and are not yet registered in `src/modules/index.ts`.

## Guardrails enforced automatically

- No cross-module imports: `npm run check:boundaries` rejects any import from one module folder into another. Shared behavior belongs in `src/contracts/`, `src/shared/`, `src/ui/`, or a declared contribution point.
- Privacy-checked vault reads: Direct calls to Obsidian read methods (`vault.read`, `vault.cachedRead`, `vault.readBinary`, `vault.adapter.read`, `vault.adapter.readBinary`) are allowed only inside the readers listed in `Obsidian/orbit/scripts/policy.ts`.
- Desktop isolation: Node.js built-ins and Electron modules are permitted only under `src/platform/desktop/`, which `src/platform/` loads dynamically so mobile type checking (`Obsidian/orbit/tsconfig.mobile.json`) excludes Node types.
- Build budgets and notices: `npm run build` compiles four artifacts into `Obsidian/orbit/dist/` (or `--out <dir>`) and `npm run check:budgets` enforces the size limits defined in `Obsidian/orbit/scripts/build.ts`: `manifest.json` (2,000 bytes), `main.js` (4,960,000 bytes), and `styles.css` (250,000 bytes), plus `THIRD_PARTY_NOTICES.txt` verified by `npm run check:notices`.

## Related pages

- [Module authoring guide](../Obsidian/orbit/src/kernel/README.md) — declaring records, operations, guards, and followers on the kernel.
- [Contributing](../CONTRIBUTING.md) — ten-minute setup and change workflow.
- [Checks, hooks, and CI](contributing-checks.md) — commands, documentation policy, and label rules.
- [Legacy multi-plugin architecture](agent/orbit-collab/architecture.md) — retained while those plugin folders remain in the repository.
