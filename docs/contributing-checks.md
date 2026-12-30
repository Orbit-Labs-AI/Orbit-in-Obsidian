# Checks, hooks, and continuous integration

English | [简体中文](contributing-checks.zh-CN.md)

This page holds the details behind [CONTRIBUTING.md](../CONTRIBUTING.md): how to add a test, what each command checks, what the Git hooks refuse, what runs on GitHub, and how documents and labels are kept.

## How to add a test

Use Node.js 22.19 or newer. In a fresh clone of `next`, run `npm ci --ignore-scripts --no-audit --no-fund` once from the repository root. The example needs no vault.

Put a case beside related tests in `Obsidian/orbit/test/`. Mirror the source folder and end new file names in `.test.ts`; the runner finds them without a registration step. For example, create `Obsidian/orbit/test/shared/folder-key.test.ts` to check that devices agree on a folder name even when they encode the accent differently:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { folderKey } from "../../src/shared/home.ts";

test("folder names match across case and accent encodings", () => {
  assert.equal(folderKey("Notes/Cafe\u0301"), folderKey("notes/café"));
});
```

Run `npm test -- test/shared/folder-key.test.ts` from the repository root. The path after `--` is relative to `Obsidian/orbit/`. To see a failure, change the second folder to `notes/tea` and run it again. Restore the original name and check that it passes.

For a bug, reproduce the failure before changing the source. Assert the result a person would notice, run the file again after the fix, then run `npm run test:changed -- --base origin/next`. Commit the test with the fix. Use synthetic notes and the helpers in `Obsidian/orbit/test/kit/`. Only cases that need a real Obsidian window belong in `*.app.check.ts`; run those with `npm run test:apps` in isolation.

## Verification commands

Run every command below from the repository root.

| Command | What it verifies |
| --- | --- |
| `npm run typecheck` | TypeScript checks for `Obsidian/orbit/`, plus the phone check `scripts/mobile.ts` without Node types |
| `npm run check:boundaries` | Layer rules, no cross-module imports, desktop isolation, and privacy-checked vault readers (`scripts/policy.ts`) |
| `npm run check:craft` | Code health: no count in `Obsidian/orbit/scripts/craft.json` may rise (unreached code, duplicated blocks, import cycles, resources that nobody releases, loose types, module-level state) |
| `npm run check:settings` | Settings declarations, bilingual sentences, commands, and page metadata |
| `npm run check:look` | Generated look stylesheet matches its source map and tokens |
| `npm run check:registry` | Module registry, feature declarations, origin mapping, and word list |
| `npm run check:docs` | Guide manifest, generated entry tables, bilingual pairs, links, anchors, bold spacing, declared names, and setting values |
| `npm run check:budgets` | Builds `manifest.json`, `main.js`, and `styles.css`, refuses unknown outputs, prints part sizes, and checks `THIRD_PARTY_NOTICES.txt` |
| `npm run check:notices` | `Obsidian/orbit/THIRD_PARTY_NOTICES.txt` matches bundled dependencies and approved licenses |
| `npm run check:public` | Pre-public readiness: provenance, distribution checks, and branch rulesets |
| `npm run build` | Builds the unified plugin into `Obsidian/orbit/dist/` (or pass `-- --out <dir>`) |
| `npm test -- <file>` | Runs named tests under `Obsidian/orbit/test/` on TypeScript sources (local fixtures, no network or paid calls) |
| `npm run test:changed -- --base <ref>` | Runs static checks and every test affected by changes since `<ref>`, including long tests |
| `npm run test:apps` | Builds Orbit once and runs every `*.app.check.ts` in a fresh Obsidian profile and synthetic vault |
| `git diff --check` | Flags trailing whitespace and conflict markers |

`npm run check:craft` compares current counts with `Obsidian/orbit/scripts/craft.json` and fails only when a count rises above the list. `npm run check:craft -- --renew` rewrites the list to current counts, normally after a reduction. `npm run docs` regenerates guide entry tables and setting values, and `npm run docs:reference` regenerates the operation reference under `docs/reference/`.

## Local hooks and repository checks

Running `node scripts/repo-check.mjs install` once copies `orbit-repo-check.mjs`, `pre-commit`, and `commit-msg` into the shared Git hooks directory so they cover every worktree. The installer refuses custom `core.hooksPath` values or conflicting files; compare existing copies before replacing them.

The hooks enforce these rules:

- Reject direct commits to permanent branches (`main`, `next`, `orbit-collab`, and `orbit-personal`).
- Require `type(scope): summary` in plain ASCII, up to 120 characters, with a lowercase scope. Standard Git revert and reapply subjects may wrap a valid subject or merge subject.
- Scan staged files and commit messages for likely credentials, private keys, submodules, whitespace errors, and new generated files (such as `main.js`, logs, archives, `node_modules`, or `.obsidian`).
- Test fixtures that use URL passwords may use placeholders (`pass`, `password`, `secret`, `token`, `$NAME`, `${...}`) or reserved hosts (`example.invalid`, `example.com`, `example.net`, `example.org`, `*.test`, `localhost`). Intentionally malformed fixtures declare `-whitespace conflict-marker-size=99` in `.gitattributes`.

Run `node scripts/repo-check.mjs range BASE HEAD` (with `BASE` an ancestor of `HEAD`) to scan every commit in a branch range. If a pushed commit fails the check, do not rewrite history: open a clean branch from the target and apply only the corrected changes. Revoke any exposed credential immediately.

Local hooks do not intercept reverts, cherry-picks, clean merges, untracked files, other clones, or direct pushes. Remote protection relies on repository rulesets once applied ([Governance](../GOVERNANCE.md#pre-public-release-gates)).

## Continuous integration

The checks on GitHub are called `Verify`. What runs depends on what you do:

| What you do | What runs |
| --- | --- |
| Open or reopen a non-draft pull request against `next`, push to it, or mark it ready for review | `Fast checks` on Linux, and the test groups that the change affects (`kernel`, `modules`, `ui-1`, `ui-2`, `ui-3`, `rest`) |
| Add `state: ready` to such a pull request, then `ci: cross-platform` | The wide run, also on Windows and macOS |
| Push to `ci/next` | `Fast checks` and the whole package test round on Linux |
| Push to `ci/package` | A build of the plugin, the installer on Windows and Linux, and the platform-sensitive Obsidian cases on Windows |
| Push to `ci/package-all` | Every Obsidian case, on Ubuntu and on Windows |
| Push to `ci/package-try` | On Windows only: the installer, and as many groups of Obsidian cases as fit into a budget of 68 billed minutes |
| Start `next-daily.yml` by hand (`workflow_dispatch`) | The full checks on `ubuntu-latest` and `windows-latest`, and all package test groups |

The workflows `verify.yml`, `windows-app.yml` and `next-daily.yml` are in `.github/workflows/`.

### Pull requests

`Fast checks` covers commit titles and the commit range, licenses and provenance. Where the change affects them, it also covers documentation, the registry, types, boundaries, settings, craft, reproducible builds, budgets and tests. It runs on Node.js 26 and is stopped after 6 minutes. Even a documentation-only change runs the tests that read the edited files.

`Verify` requires every selected job to succeed. A newer run for the same pull request cancels the older one. Drafts, edits of the title or body and unrelated labels start nothing, and a skipped run is not a passing `Verify`.

Maintainers can pause the automatic runs by setting the repository variable `PULL_REQUEST_CHECKS` to `off`; if the variable is not set, they are on. The label still works during a pause.

Only `ci: cross-platform` requests Windows and macOS, even for platform changes, and only at the moment when it is added. Leaving it on does not request another run on later commits; to check a new revision, remove it and add it again. Use it only for changes that need these systems. Keep the paid Actions budget at 0 and block excess spending; [GitHub's shared compute allowance](https://docs.github.com/en/billing/concepts/product-billing/github-actions) lists the current limits and rates.

### Test rounds and packages

On a push to `ci/next`, the package tests run in parallel parts. `Verify` joins their reports, rejects missing or duplicate files, and confirms that every part tested the same clean commit. A newer push cancels the older run. A push to `ci/package` keeps the built plugin for 7 days.

The installer job runs `Obsidian/orbit/test/e2e/installer-app.mjs`. It packages the plugin, unpacks `orbit-installer.zip` and installs it into synthetic vaults, on Windows with `install.ps1` and `Install-Orbit.cmd`, on Linux with `install.sh`, also without a terminal. It covers:

- a first installation into an empty vault whose path has blanks and Chinese characters, and the same archive once more;
- an update over an older version, which keeps settings and other plugins;
- a vault in which an old plugin is still on;
- a damaged archive, and a rollback after a failure in the middle;
- an installation while `curl` is unusable and the release addresses cannot be reached.

### Preview on your computer

Fetch `next`, then run `node scripts/ci.mjs origin/next` on a clean topic branch to preview the same checks. Set `PR_TITLE` to check a proposed pull request title. `node scripts/ci.mjs --phase daily` runs the full platform checks.

## Language and documentation policy

English is the source language for identifiers, file names, branch names, commit messages, pull request titles, and repository metadata. Orbit's interface follows Obsidian's language by default; the **Interface language** setting can also set it to **Simplified Chinese** or **English**, and notes are never translated.

Everything people read in the repository exists in both languages and matches in structure and content:

| Content | English | Simplified Chinese |
| --- | --- | --- |
| Root docs, guides, and READMEs | `<name>.md` | `<name>.zh-CN.md` beside it |
| Changelogs | `CHANGELOG.md` | `CHANGELOG.zh-CN.md` |
| Pull requests, release notes, and `.github/` bilingual files | First | Below the `---` divider |

- Translate completely in the same commit: identical headings, list items, table rows, numbers, links, and code blocks in the same order.
- Put the reciprocal language link directly below the title. Chinese pages link to Chinese targets when they exist.
- Place spaces around Chinese bold spans that end or begin with punctuation beside a letter so GitHub renders bold correctly.
- Use backticks for code identifiers and paths, and bold for exact interface labels matching the catalogs.
- Name Orbit version strings only where `allowsVersionStrings` in `Obsidian/orbit-collab-core/test/rule-docs-names.test.mjs` allows them: `README`, `THIRD_PARTY_NOTICES`, `ROADMAP`, `docs/install`, `docs/update`, `docs/faq`, `docs/releases`, `docs/team`, `docs/maintainers`, `docs/release-notes/` and retired plugin READMEs, or under headings titled `Older builds` (or `旧版本`) in other active docs outside changelogs.
- Do not edit or translate `docs/archive/`; move superseded pages there and note what replaced them.
- Never link into a private team vault; use synthetic names in examples.
- Diagrams use SVG (or compressed PNG) stored under `docs/assets/` with light and dark variants via `<picture>` and descriptive alt text.
- Preserve non-English regression fixtures and exact matching bytes.
- Run `npm run check:docs` after editing any bilingual pair; it checks structure, numbers, code spans, links, and anchors.

### Which page changes with what

| You change | Update |
| --- | --- |
| User-facing behavior in `Obsidian/orbit/` | The page assigned in `docs/guide/pages.json`, in both languages |
| A feature's status, contract, or setting | `Obsidian/orbit/src/modules/<module>/features.ts` and `Obsidian/orbit/src/contracts/<module>.ts`, then run `npm run docs` |
| Module structure or boundaries | `docs/architecture.md` and `docs/architecture.zh-CN.md`, and the package README `Obsidian/orbit/README.md` with its pair |
| Contributor, check, or repository rules | `CONTRIBUTING.md`, this page, or `GOVERNANCE.md` (and their `.zh-CN.md` pairs) |
| Versions, changelogs, or release steps | `docs/releases.md` and `docs/releases.zh-CN.md` |
| Help channels or security reporting | `SUPPORT.md` or `.github/SECURITY.md` |

Note: `docs/README*.md`, `docs/team*.md`, and `docs/maintainers*.md` contain generated index blocks between `<!-- guide:start -->` and `<!-- guide:end -->`. Keep those markers intact and run `node Obsidian/orbit/scripts/docs.ts` after guide changes.

## Issue and pull request labels

Label definitions live in [`/.github/labels.json`](../.github/labels.json) across six groups: `zone:`, `kind:`, `risk:`, `size:`, `state:`, and `ci:`. Size labels count added and removed lines excluding generated `main.js` bundles and dependency lockfiles.

Preview or apply label updates (never deleting unrelated labels) with:

```sh
node --test scripts/labels.test.mjs
node scripts/labels.mjs
node scripts/labels.mjs --apply
```

## Design rules

- One kernel, isolated modules: Shared behavior lives once in `src/kernel/`, `src/contracts/`, `src/shared/`, or `src/ui/`. Modules communicate through declared operations, events, and contribution points.
- One source of truth: Names, wording, defaults, and limits are declared once; checks compare generated files against their sources.
- Cross-device compatibility: Devices update at different times. New builds read prior records, and older builds ignore unknown fields without errors. Per-device state stays in per-device files. Exceptions require maintainer approval and appear first under Major changes in the changelog.
- Fail closed: When an operation cannot proceed safely, stop and explain why instead of silently falling back.
- No hidden costs: Add no runtime dependency without clear need, keep dependency licenses approved (`npm run check:notices`), and keep tests offline.
