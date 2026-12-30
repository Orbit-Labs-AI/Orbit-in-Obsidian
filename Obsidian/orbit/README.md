# Orbit in Obsidian (`orbit`) package

English | [简体中文](README.zh-CN.md)

Orbit in Obsidian is one Obsidian plugin for personal and team workspaces. This folder holds the plugin's source, module registry, checks, bundled skills, and tests. The plugin loads on desktop, phone, and tablet from Obsidian `1.15.0` and keeps its version in [`manifest.json`](manifest.json). For installation and user guides, start at the [repository README](../../README.md).

## How the package is put together

A small kernel in `src/kernel/` owns operations, permissions, the event stream, jobs, and the store. Modules declare their records, operations, settings, and contributions in `src/contracts/` and implement them in `src/modules/`. They meet only through those declarations and contribution points; `src/modules/index.ts` is the only file that imports individual modules. `src/ui/` holds the shared shell and controls, `src/platform/` the Obsidian and device adapters, `src/workers/` background workers, and `src/shared/` plain helpers without DOM or Node.

## Build from source

Use Node.js 22.19 or newer and run the commands from the repository root. Tests and checks run directly on the TypeScript sources; no build step is needed for them.

```sh
npm ci --ignore-scripts
npm run build
```

`npm run build` writes `main.js`, `manifest.json`, and `styles.css` to `Obsidian/orbit/dist/` (ignored by Git), or to a new or empty folder given with `-- --out <folder>`. To install into a synthetic test vault containing `.obsidian`, preview with `node Obsidian/orbit/install.mjs "/path/to/synthetic-vault" --from Obsidian/orbit/dist --enable --dry-run` and drop `--dry-run` only for a disposable vault. Never install into a real vault.

## Checks and tests

Every check has an npm script at the repository root; [Checks, hooks, and CI](../../docs/contributing-checks.md) explains each one.

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Type checks for the package and phone without Node types |
| `npm run check:boundaries` | Import layers, module isolation, and privacy-checked vault readers |
| `npm run check:craft` | Code-health ratchets listed in `scripts/craft.json` |
| `npm run check:settings` | Setting declarations, bilingual sentences, commands, and pages |
| `npm run check:look` | Generated look stylesheet matches its source |
| `npm run check:registry` | Module registry, features, origins, and words |
| `npm run check:docs` | Guide manifest, pairs, links, anchors, and declared names |
| `npm run check:budgets` | Bundle outputs, part sizes, and third-party notices |
| `npm run check:notices` | `THIRD_PARTY_NOTICES.txt` matches bundled dependencies |
| `npm run check:public` | Pre-public provenance, distribution, and branch rules |
| `npm test -- <filter>` | Named offline tests under `test/` |
| `npm run test:changed -- --base <ref>` | Tests affected by changes since `<ref>` |
| `npm run test:apps` | Obsidian Desktop app checks in a fresh profile and synthetic vault |

Tests under `test/` run offline on local fixtures and never call a paid model. Each test file runs in its own process. `npm run test:apps` builds once and runs every `*.app.check.ts` in a fresh Obsidian profile and synthetic vault; it needs Obsidian Desktop. `test/e2e/README.md` explains phone and tablet checks and how to add steps for a module.

## Where code goes

`scripts/policy.ts` defines the import rules that `npm run check:boundaries` enforces. Each folder may import its own files and the layers listed here.

| Under `src/` | May also import |
| --- | --- |
| `main.ts` | `kernel`, `contracts`, `platform`, `ui`, `shared`, the module registry, and `obsidian` |
| `modules/index.ts` | `kernel`, `contracts`, and module implementations |
| `contracts/` | `kernel`; data-only module declarations |
| `shared/` | types from `contracts`; plain ECMAScript without DOM, Obsidian, or Node globals |
| `kernel/` | `shared` |
| `platform/` | `kernel`, `contracts`, `shared`, Obsidian, and static `fflate`; only `platform/desktop/` imports Node or Electron, loaded with a literal `import()` on desktop |
| `ui/` | `kernel`, `contracts`, `shared`, Obsidian, `preact`, and `@preact/signals` |
| `modules/<id>/` | `kernel`, `contracts`, `ui`, `shared`, and `import type` from `platform`; never another module |
| `workers/` | `kernel`, `shared`, and types from `contracts` |

## Modules and contracts

- Contract: add `src/contracts/<id>.ts` with data-only records, operations, settings, and contribution points.
- Module: add `src/modules/<id>/` with `features.ts` and tests under `test/modules/<id>/`, then register one `{ of, load }` entry in `src/modules/index.ts`. Use explicit `.ts` imports and syntax Node can strip.
- Interface: declare views, dialogs, commands, ribbon signs, menus, and blocks in the module's contract; `src/ui/shell/` adds and removes them with the module. Components and screens come from `src/ui/index.ts`.
- Settings: declare each setting in its module contract with a sentence for every value (`says`) and its place (`at`); `npm run check:settings` checks them against `scripts/settings/register.jsonl`.
- Workers and dependencies: add `src/workers/<id>.ts`, keep helpers in subfolders, and check license, phone compatibility, and bundle size before adding a dependency. Run `npm run notices` and commit the root manifest, lockfile, and `THIRD_PARTY_NOTICES.txt` together.

## Records and private work

Orbit keeps shared records under `Orbit-Ob/log/` and private records under `Orbit-Ob/private/`, never in notes. `Orbit-Ob/private/` is excluded from team Git sync, and Orbit checks for that exclusion before writing private data in a team; folder separation is not encryption. A one-time import copies recognized records from an earlier `Orbit/` folder into `Orbit-Ob/` without deleting or renaming the originals. The store and host READMEs under `src/kernel/store/` and `src/platform/host/` describe the format and recovery rules.

## Usage data

The default build (`npm run build`) has no sender, no usage setting, and no receiver address; `scripts/distribution.ts` rejects a community bundle that contains any of them. To include the sender in a direct build, use `npm run build -- --distribution=direct --usage --receiver=HTTPS_URL --out <folder>/orbit`. Supply an HTTPS base URL without credentials, query or fragment. There is no fallback. The sender appends `/v1/days` and never follows redirects. The source map and build record stay outside the plugin under `<folder>/usage/`.

In a `--usage` build, the setting `telemetry.send` is off by default (`normal: false` in `src/contracts/telemetry.ts`). Orbit neither counts usage nor sends anything until the first-run page has shown the disclosure and the person turns on **Send usage data**. Only then does it count operations and errors for a daily summary, sent when online; a summary never contains note text, titles, paths, names, comments, prompts, or credentials.

Orbit retries a queued summary for up to 14 days. In Settings → Orbit in Obsidian → Maintenance, **See what was sent** shows the last 30 days and the exact message bytes; turning off **Send usage data** stops counting, cancels a current request, and clears the queue. If an interrupted request may have reached the server, Orbit keeps a “May have arrived” receipt instead of sending it again. The maintainer-side receiver in `server/telemetry/` shares only `src/shared/usage.ts` with the plugin, listens on `127.0.0.1`, and is not part of the plugin.

## Repeating tasks

Open a task, choose **Add** and **Repeat**, and check the next three dates before applying. A repeat rule counts from the due date or from completion; without a due date the first interval counts from completion. **Done** and **Skip this occurrence** each create at most one successor, which keeps the task's text, people, permissions, project, parent and checklist but starts unticked. Reopening and finishing again respects edits to the successor and never restores a deleted one. Canceling ends the repeat. The Tasks plugin still owns note checkboxes marked 🔁; agents call `task.set-repeat` and `task.skip`.

## Skills and outside access

`skills/` holds the eight bundled skills as English and Simplified Chinese pairs, plus `skills/obsidian-skills/` from `obsidianmd/obsidian-skills` under MIT with its license file. Edit the Markdown files in place. The next build packs them into `main.js` alongside the guide. Connected programs reach Orbit over MCP on `127.0.0.1` through three tools: `help`, `read`, and `change`. `agent.mjs` sends a request from the command line on a computer, and accepts a ticket to look up an outcome instead of sending it again.

## Third-party notices

`THIRD_PARTY_NOTICES.txt` is generated by `npm run notices` from esbuild metafiles and `scripts/notices/static.json` using the license allowlist in `scripts/licenses.ts`; `npm run check:notices` fails when it drifts. Bundled linguistic tables in `src/shared/match/` are listed with their sources and licenses in `THIRD_PARTY_NOTICES.txt`.

## More documentation

- [Repository README](../../README.md) — overview, installation, and the field guide walkthrough.
- [Contributing](../../CONTRIBUTING.md) — setup, checks, and pull request rules.
- [Architecture](../../docs/architecture.md) — source layers, module isolation, and budgets.
- [Checks, hooks, and CI](../../docs/contributing-checks.md) — full check matrix and policies.
- [User guide](../../docs/README.md) — every guide page.
