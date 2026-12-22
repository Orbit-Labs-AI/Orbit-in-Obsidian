# Orbit Core

English | [简体中文](README.zh-CN.md)

Shared zero-dependency runtime, UI toolkit, storage primitives, Markdown helpers, statistics engine, modular CSS layers, CommonJS bundler, and CLI bridge transport for Orbit's Obsidian desktop suites (**[Orbit in Obsidian Team](../orbit-collab-core/README.md)** and **Orbit in Obsidian Personal**).

`Obsidian/orbit-core` is an internal foundation library, **not** an installable Obsidian plugin. For product guides and full engineering specifications, see the **[Orbit in Obsidian Documentation Library](../../docs/README.md)**, [Complete Feature Catalog](../../docs/human/en-US/orbit-collab/features.md), [Architecture & Trust Model](../../docs/human/en-US/orbit-collab/architecture.md), and [Architecture and Contracts](../../docs/agent/orbit-collab/architecture-and-contracts.md).

## Role and Dependency Boundaries

- **Shared across product lines.** Both `orbit-collab` and `orbit-personal` build against `Obsidian/orbit-core/`. In `scripts/release-policy.mjs`, changes under `Obsidian/orbit-core/` ship alongside whichever product branch (`orbit-collab` or `orbit-personal`) is releasing, never as an unattached governance-only release.
- **Zero runtime npm packages.** Modules use only Node built-ins (`node:*`) and Obsidian desktop host externals (`obsidian`, `electron`, `@codemirror/*`, `@lezer/*`).
- **One-way dependency direction.** No module here, `collab/` included, imports from `Obsidian/orbit-collab-core/` or a plugin folder. Inside, a module imports only from its own folder and from the folders before it: first `locales/` and `styles/`, then `runtime/`, then `storage/`, `node/` and `tasks/`, then `markdown/`, then `ui/`, then `stats/` and `collab/`, and last `comments/`, `projects/` and `split-explorer/`. Folders of one step never import each other. [Tests check this](../orbit-collab-core/docs/development.md#structure-of-the-code).

## Subpackage Layout

| Folder | Responsibility |
| --- | --- |
| `build/` | Single-file CommonJS bundler (`bundler.mjs`): strips every bundled module's comments, escapes its text to ASCII after proving its syntax tree unchanged apart from raw text, and turns a required `.css` file into a string module, so each plugin's `styles.css` holds its own rules only; `outputs.mjs` lists the generated files, `comments.mjs` is the comment policy tool (`--check`, `--fix`), `ascii.mjs` escapes and proves, `install-lib.mjs` installs. `readBuildLabel` reads Identity's `BUILD`, so the build stamp of every bundle, and of the kit's stylesheet, is `<suite version>+<BUILD>`; raise `BUILD` with every installed build. |
| `runtime/` | Frozen `app.orbit` capability registry (`capabilities.js`: `collab`, `standalone`, `personal` modes; registration is atomic, a provider replaces its own stale registration, a class instance registers as itself), structured two-tier diagnostics with one sleep detector per app (`diagnostics.js`, `SINK_VERSION = 2`), GitHub login validation (`login.js`: `LOGIN_RE`, `validLogin`), localization (`i18n.js`: catalogs as objects or as functions evaluated at the first Chinese lookup, `languageResolver`, `normalizeLanguage`), and the scheduling runtime: `frame.js` (one frame, idle and turn scheduler per window, `sliceWork`), `schedule.js` (`frameBatched`: the latest arguments, the given or active window, a 100 ms fallback, a flush when a hidden window shows), `startup.js` (the startup scheduler and its milestones), `change-bus.js` (one change bus per app), `visibility.js` (work that waits while a window or view is hidden) and `error-fields.js`. |
| `storage/` | Account state (`account-state.js`, merges saved marks before replacing the device file), store layout (`store-layout.js`), vault path checks and atomic writes (`vault-paths.js`), JSON written back in the layout its file had (`json-layout.js`, a canvas in Obsidian's own rows), and device-local snapshots (`view-snapshot.js`, never in Git or `data.json`). |
| `markdown/` | Single-pass OID-cached document AST (`doc-ast.js`), prototype-safe YAML frontmatter splitting (`frontmatter.js`), protected-text fence/math/comment rules (`fences.js`), task parsing (`markdown.js`), and hardened DOM/Markdown sanitization (`safe-markdown.js`). |
| `projects/` | Edition-neutral GitHub project workspace engine (`entities`, `store`, `engine`, `safe-gfm`, `smart-bind`, `widgets`, `projects.css`) shared across Team and Personal editions. |
| `comments/` | Edition-neutral margin comment rail, multi-block structure selection, discussion threads, drafts, and sidebar core. |
| `ui/` | Shared UI kit (`ui-kit.js`) and its stylesheet injector (`kit-styles.js`); load states and loading visuals (`load-state.js`, `loading.js`: skeletons, progress line, `runBusy`, `loadSurface`); overlays (`floating.js`, `overlay.js`: floating panels, confirmations, toasts, `closeOverlays`); controls (`controls.js`), structures (`structures.js`: dialogs, properties, disclosures and metadata), timeline and composer (`timeline.js`), diff view (`diff-view.js`); keyed, keyboard-navigable and paged lists (`keyed-list.js`, `row-nav.js`, `windowed-list.js`); optimistic edits (`optimistic.js`); dashboard tiles and incremental `.update()` SVG charts (`ui-widgets.js`, `ui-charts.js`); pickers, the date picker, and the review steps and trajectory (`trajectory.js`, `stepButtons`). |
| `stats/` | Pure numeric scoring curves (`sqrt`), daily caps, heat levels, keyword term ranking, and the shared Statistics dashboard (`stats-view.js`, `stats-widgets.js`). |
| `tasks/` | Parameterized directed acyclic task-dependency graph engine (`task-graph.js`) with an exact-signature cache and `prepare()`. |
| `split-explorer/` | Shared Split View file explorer core (`explorer-core.js`, prefix-trie `classifier.js`, context-menu pane options, horizontal folder bar, disk moves, hidden path filters, and JSONL history) extended by thin Collab and Personal mode adapters. |
| `collab/` | Shared collaboration primitives (`changes.js` and `changes-view.js`, `closed-draft.js` and `open-draft.js`: whose unsaved text a closed or an open dialog gives back or shows, `comment-anchor.js`, `comment-render.js`, `edit-refusal.js`, `flash.js`, `mentions.js`, `personal-tasks.js`, `properties.js` and `property-order.js`, `resend.js`, `review-waits.js`, `team-rules.js`: what the team's rules files mean, `trajectory.js`, `vault-paths.js`). |
| `locales/` | Interface string catalogs split cleanly into `shared/`, `collab/`, and `personal/`. |
| `styles/` | The kit's CSS layers (`tokens.css`, `panel.css`, `modals.css`, `cards.css`, `markdown.css`, `loading.css`, `overlay.css`, `controls.css`, `collab-people.css`, `structures.css`, `charts.css`, `stats.css`, `date-picker.css`, `pickers.css`, `trajectory.css`, `windowed-list.css`, `changes.css`, `diff-view.css`, `timeline.css`, `split-explorer.css`, `flash.css`), which `ui/kit-styles.js` injects as one stylesheet per document; plugin stylesheets hold their own rules only. |
| `node/` | Verified temp-file SHA-256 CLI bridge transport (`agent.mjs`, requests of at most 1 MiB, `0700` temp directory) avoiding `obsidian eval` inline chunk truncation, the Git reader (`git-history.js`), shared rename tracking for note histories (`git-lineage.js`), the Git binary rules (`git-binary.js`: trusted locations, the clean environment, the macOS shim resolved once) and `git-ignores.js`. |
| `test/` | Node unit tests covering bundler resolution, capability boundaries, diagnostics redaction/sleep-guard, motion and kit-stylesheet rules, the named-import check (`core-named-imports.test.mjs`) and core utilities. |

Account state keeps entries dated more than 24 hours ahead without applying them. The next read or edit after the clock catches up includes them again, except for versions a newer action superseded.

A failed read of a device file retries after 2 seconds, then 10, then every 60 (`storage/store-retry.js`). At quit, pending marks, tab changes, whiteboard moves and diagnostics share one wait of at most 3 seconds (`runtime/quit.js`).

## Build and Verification

From the repository root (Node.js 22.19+):

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
node --test Obsidian/orbit-core/test/*.test.*
pnpm --dir Obsidian/orbit-collab-core test
node scripts/sync-orbit-core.mjs --from orbit-collab --check
```

## License

[MIT](../../LICENSE) © 2026 Orbit Labs.
