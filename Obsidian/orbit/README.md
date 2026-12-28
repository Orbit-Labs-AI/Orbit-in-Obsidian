# Orbit in Obsidian

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

The `orbit` plugin loads on desktop and phone from Obsidian 1.15.0. It registers no features yet. The ten existing plugins build separately. The npm registry has no 1.15 typings, so the type check uses the preceding release, 1.14.4, to exclude newer APIs.

## Build and test

Run these commands at the repository root with Node.js 22.19 or newer and npm. Tests run directly on TypeScript sources.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run check:boundaries
npm run check:budgets
npm run build -- --out Obsidian/orbit/dist
npm test -- bundle
npm run test:changed -- --base HEAD~1
npm run check:docs
node Obsidian/orbit/test/e2e/lifecycle.mjs
```

Build into a new or empty folder. Only `main.js`, `manifest.json` and, when present, `styles.css` ship. Do not commit them from the build folder. [The build](scripts/build.ts) checks each file against its reviewed byte budget and the 5,000,000-byte sync limit. Put an optional `styles.css` in `src/ui/`; local `@import` rules are bundled.

Pass test files or parts of filenames after `npm test --`; omit filters for all offline tests. The changed-test command follows imports through source files and test helpers, including types and dynamic imports. The last command requires Obsidian Desktop. It runs only in the [isolated harness](../orbit-collab-core/docs/testing.md), alone, in phone emulation and beside the existing plugins.

## Where code goes

`src/main.ts` wires the plugin together. Each folder can import its own files. [The import rules](scripts/policy.ts) allow these additional dependencies:

| Under `src/` | May also import |
| --- | --- |
| `shared/` | None. Use plain ECMAScript without DOM, Obsidian or Node globals. |
| `kernel/` | `shared` |
| `platform/` | `kernel`, `shared`, Obsidian. Only `platform/desktop/` can import Node or Electron. Enter it with a literal `import()` from platform code on desktop only. |
| `ui/` | `kernel`, `shared`, Obsidian |
| `modules/<id>/` | `kernel`, `ui`, `shared` and `import type` from `platform`. Never another module. |
| `workers/` | `kernel`, `shared` |

- Module: Add `src/modules/<id>/` and matching `*.test.ts` files in `test/modules/<id>/`. Use ES modules, explicit `.ts` imports and syntax that Node can strip.
- Worker: Add `src/workers/<id>.ts`. Platform code passes the ID to [the worker factory](src/platform/worker.ts) and terminates the worker on disposal. Its code is embedded in `main.js` and runs from a Blob.
- Dependency: Check the license, phone compatibility and bundle size. Run `npm install --save-exact --ignore-scripts <name>@<version>` at the root. Add `--save-dev` for tooling. Allow each runtime import as `npm:<specifier>` only in its owning layer, test that boundary and commit the root manifest and lockfile together.
