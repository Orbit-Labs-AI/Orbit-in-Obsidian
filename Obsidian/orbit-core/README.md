# Orbit Core

English | [简体中文](README.zh-CN.md)

Shared zero-dependency runtime, UI toolkit, storage primitives, Markdown helpers, statistics engine, modular CSS layers, CommonJS bundler, and CLI bridge transport for Orbit's Obsidian desktop suites (**[Orbit Collab](../orbit-collab-core/README.md)** and **Orbit Personal**).

`Obsidian/orbit-core` is an internal foundation library, **not** an installable Obsidian plugin. For product guides and full engineering specifications, see the **[Orbit Tools Documentation Library](../../docs/README.md)**, [Architecture & Trust Model](../../docs/human/en-US/orbit-collab/architecture.md), and [Architecture and Contracts](../../docs/agent/orbit-collab/architecture-and-contracts.md).

## Role and Dependency Boundaries

- **Shared across product lines.** Both `orbit-collab` and `orbit-personal` build against `Obsidian/orbit-core/`. In `scripts/release-policy.mjs`, changes under `Obsidian/orbit-core/` ship alongside whichever product branch (`orbit-collab` or `orbit-personal`) is releasing, never as an unattached governance-only release.
- **Zero runtime npm packages.** Modules use only Node built-ins (`node:*`) and Obsidian desktop host externals (`obsidian`, `electron`, `@codemirror/*`, `@lezer/*`).
- **One-way dependency direction.** Core modules (outside `collab/` and `locales/collab/`) must never import from `Obsidian/orbit-collab-core/` or any plugin folder.

## Subpackage Layout

| Folder | Responsibility |
| --- | --- |
| `build/` | Single-file CommonJS bundler (`bundler.mjs`): strips every bundled module's comments, escapes its text to ASCII after proving its syntax tree unchanged apart from raw text, and turns a required `.css` file into a string module, so each plugin's `styles.css` holds its own rules only; `outputs.mjs` lists the generated files, `comments.mjs` is the comment policy tool (`--check`, `--fix`), `ascii.mjs` escapes and proves, `install-lib.mjs` installs. |
| `runtime/` | Frozen `app.orbit` capability registry (`capabilities.js`: `collab`, `standalone`, `personal` modes), structured two-tier diagnostics with laptop-sleep detection (`diagnostics.js`, `SINK_VERSION = 2`), GitHub login validation (`login.js`), localization (`i18n.js`), and secret storage wrappers. |
| `storage/` | Atomic file writes, JSON Lines stream readers, `mtime + size` caches, and cold archive helpers. |
| `markdown/` | YAML frontmatter parsing (`splitFrontmatter`), mention span extraction, hidden/archived/protected path checks, and sanitized DOM/Markdown helpers. |
| `ui/` | Shared UI kit (`ui-kit.js`), dashboard tiles and incremental `.update()` SVG charts (`ui-widgets.js`, `ui-charts.js`), modals, pickers, date picker, virtualized windowed lists (`windowed-list.js`), and trajectory timelines. |
| `stats/` | Pure numeric scoring curves (`sqrt`), daily caps, heat levels, keyword term ranking, and the shared Statistics dashboard (`stats-view.js`, `stats-widgets.js`). |
| `tasks/` | Parameterized directed acyclic task-dependency graph engine (`task-graph.js`) with stamp-keyed `WeakMap` memoization. |
| `split-explorer/` | Shared Split View file explorer core (`explorer-core.js`, prefix-trie `classifier.js`, context-menu pane options, horizontal folder bar, disk moves, hidden path filters, and JSONL history) extended by thin Collab and Personal mode adapters. |
| `collab/` | Shared collaboration primitives (`changes.js`, `comment-anchor.js`, `comment-render.js`, `personal-tasks.js`, `properties.js`, `trajectory.js`, `vault-paths.js`). |
| `locales/` | Interface string catalogs split cleanly into `shared/`, `collab/`, and `personal/`. |
| `styles/` | The kit's CSS layers (`tokens.css`, `panel.css`, `modals.css`, `cards.css`, `markdown.css`, `loading.css`, `overlay.css`, `controls.css`, `collab-people.css`, `structures.css`, `charts.css`, `date-picker.css`, `pickers.css`, `trajectory.css`, `windowed-list.css`, `changes.css`, `diff-view.css`, `timeline.css`, `split-explorer.css`), which `ui/kit-styles.js` injects as one stylesheet per document; plugin stylesheets hold their own rules only. |
| `node/` | Verified temp-file SHA-256 CLI bridge transport (`agent.mjs`, max 128 KiB, `0700` temp directory) avoiding `obsidian eval` inline chunk truncation. |
| `test/` | Node unit tests covering bundler resolution, capability boundaries, diagnostics redaction/sleep-guard, and core utilities. |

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
