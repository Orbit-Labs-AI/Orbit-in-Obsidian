# Checks, hooks, and continuous integration

English | [简体中文](contributing-checks.zh-CN.md)

Detailed rules supporting [CONTRIBUTING.md](../CONTRIBUTING.md): verification commands, local Git hooks, continuous integration, labels, documentation standards, and design principles.

## Verification commands

Run every command below from the repository root.

| Command | What it verifies |
| --- | --- |
| `npm run typecheck` | TypeScript checks for `Obsidian/orbit/` plus mobile check (`tsconfig.mobile.json`) without Node types |
| `npm run check:boundaries` | Layer rules, no cross-module imports, desktop isolation, and privacy-checked vault readers (`scripts/policy.ts`) |
| `npm run check:craft` | Existing code-health ratchets (cycles, unused code, duplicates, loose types, module-level state) |
| `npm run check:settings` | Settings declarations, bilingual sentences, commands, and page metadata |
| `npm run check:look` | Generated look stylesheet matches its source |
| `npm run check:registry` | Module registry, feature declarations, origin mapping, and word list |
| `npm run check:docs` | Guide manifest, generated entry tables, bilingual pairs, links, anchors, bold spacing, and code names |
| `npm run check:budgets` | Bundle outputs (`manifest.json`, `main.js`, `styles.css`), the size of each part, and third-party notices |
| `npm run check:notices` | `Obsidian/orbit/THIRD_PARTY_NOTICES.txt` matches bundled dependencies |
| `npm run check:public` | Pre-public readiness: provenance, distribution checks, and branch rulesets |
| `npm run build` | Builds the unified plugin into `Obsidian/orbit/dist/` (or pass `-- --out <dir>`) |
| `npm test -- <file>` | Runs named tests under `Obsidian/orbit/test/` (local fixtures, no network or paid calls) |
| `npm run test:changed -- --base <ref>` | Runs tests impacted by changes relative to `<ref>` |
| `git diff --check` | Flags trailing whitespace and conflict markers |

Note: `npm run check:craft` currently reports pre-existing violations in parts of `Obsidian/orbit/src/` on the integration branch; check only that your change does not introduce new ones.

## Local hooks and repository checks

Running `node scripts/repo-check.mjs install` once copies `orbit-repo-check.mjs`, `pre-commit`, and `commit-msg` into the shared Git hooks directory so they cover every worktree. The installer refuses custom `core.hooksPath` values or conflicting files; compare existing copies before replacing them.

The hooks enforce these rules:

- Reject direct commits to permanent branches (`main`, `next`, `orbit-collab`, and `orbit-personal`).
- Require `type(scope): summary` in plain ASCII, up to 120 characters, with a lowercase scope. Standard Git revert and reapply subjects may wrap a valid subject or merge subject.
- Scan staged files and commit messages for likely credentials, private keys, submodules, whitespace errors, and new generated files (such as `main.js`, logs, archives, `node_modules`, or `.obsidian`).
- Test fixtures that use URL passwords may use placeholders (`pass`, `password`, `secret`, `token`, `$NAME`, `${...}`) or reserved hosts (`example.invalid`, `example.com`, `example.net`, `example.org`, `*.test`, `localhost`). Intentionally malformed fixtures declare `-whitespace conflict-marker-size=99` in `.gitattributes`.

Run `node scripts/repo-check.mjs range BASE HEAD` (requires Git 2.41 or newer, with `BASE` an ancestor of `HEAD`) to scan every commit in a branch range. If a pushed commit fails the check, do not rewrite history: open a clean branch from the target and apply only the corrected changes. Revoke any exposed credential immediately.

Local hooks do not intercept reverts, cherry-picks, clean merges, untracked files, other clones, or direct pushes. Remote protection relies on repository rulesets once applied ([Governance](../GOVERNANCE.md#pre-public-release-gates)).

## Continuous integration

The publisher advances `ci/next` to the newest published `next` at most once every half hour. Pushing `ci/next` runs `.github/workflows/verify.yml` as read-only Linux checks (`Verify`) and cancels any older `ci/next` run; if the commit no longer matches `next` at checkout, the run skips the stale commit. `Verify` checks that all test groups report the same commit in `round.json` and rejects missing or duplicate files. The first run also covers the full baseline of the existing plugin suites, and later runs select legacy tests for all changes since the previous `ci/next` commit.

- `Fast checks` runs `node scripts/ci.mjs --phase fast` on `ubuntu-latest` with Node.js 26 and a 6-minute timeout. It checks the commit range, docs, registry, boundaries, craft, budgets, and reproducible builds, and writes the `test_groups`, `test_mode`, and `windows_checks` outputs.
- `Tests (<group>)` runs the Linux test groups selected by `test_groups` in parallel.
- `Verify` confirms every required job succeeded.

For each checked package, the publisher advances the `ci/package` branch once to build and stage its artifact (retained for 7 days) and call `.github/workflows/windows-app.yml` for the Obsidian app checks: thirteen shares split by measured time run all cases on Ubuntu, while Windows runs four shares over the cases marked as platform-sensitive (files and names, Git and sync, takeover, export, attachments and trash, starting and restarting programs, keychain, windows and pop-outs, and the installer in its own job). Pushing `ci/package-try` calls the same workflow with one chosen share per system and the installer job on Windows only; pushing `ci/package-all` runs every case on both systems.
The installer job runs `Obsidian/orbit/test/e2e/installer-app.mjs`: it packages the staged plugin with `Obsidian/installer/package-release.mjs`, extracts `orbit-installer.zip` and runs it on synthetic vaults on Windows (`install.ps1` and `Install-Orbit.cmd`) and Linux (`install.sh`, also without a terminal). It covers a first installation into an empty vault whose path has blanks and Chinese characters, the same archive again, an update over an older version that keeps settings and other plugins, a vault with an old plugin still active, a damaged archive, a rollback after a failure in the middle, and an install with `curl` unusable and the release addresses unreachable.

For a non-draft pull request to `next`, add `state: ready` first, then add `ci: cross-platform` to trigger `Verify`: `Fast checks`, the selected package test groups (`kernel`, `modules`, `ui-1`, `ui-2`, `ui-3`, `rest`), `windows` on `windows-latest`, and `cross-platform` on `macos-latest`. Ordinary pushes to a topic branch, title or body edits, draft state changes, and unrelated labels do not start these checks. Adding `ci: cross-platform` before `state: ready` does not run them either. To run them again after a change, remove and reapply `ci: cross-platform`.

Preview the same checks locally with `node scripts/ci.mjs origin/next` on a clean topic branch after fetching `next`. Set `PR_TITLE` to test a proposed pull request title.

Keep the paid Actions budget at 0 and block excess spending. Use `ci: cross-platform` only for changes that need Windows and macOS checks. See [GitHub's shared compute allowance](https://docs.github.com/en/billing/concepts/product-billing/github-actions) for current limits and rates.

## Language and documentation policy

English is the source language for identifiers, file names, branch names, commit messages, pull request titles, and repository metadata. The Obsidian interface supports English and Simplified Chinese, defaulting to Chinese.

Everything people read in the repository exists in both languages and matches in structure and content:

| Content | English | Simplified Chinese |
| --- | --- | --- |
| Root docs, guides, and READMEs | `<name>.md` | `<name>.zh-CN.md` beside it |
| Legacy member guides | `docs/human/en-US/` | Matching path under `docs/human/zh-CN/` |
| Changelogs | `CHANGELOG.md` | `CHANGELOG.zh-CN.md` |
| Pull requests, release notes, and `.github/` bilingual files | First | Below the `---` divider |

- Translate completely in the same commit: identical headings, list items, table rows, numbers, links, and code blocks in the same order.
- Put the reciprocal language link directly below the title. Chinese pages link to Chinese targets when they exist.
- Place spaces around Chinese bold spans that end or begin with punctuation beside a letter so GitHub renders bold correctly.
- Use backticks for code identifiers and paths, and bold for exact interface labels matching the catalogs.
- Name Orbit version strings only under headings titled `Older builds` (or `旧版本`) in active docs outside changelogs, so the name checker passes.
- Do not edit or translate `docs/archive/`; move superseded pages there and note what replaced them.
- Never link into a private team vault; use synthetic names in examples.
- Diagrams use SVG (or compressed PNG) stored under `docs/assets/` with light and dark variants via `<picture>` and descriptive alt text.
- Preserve non-English regression fixtures and exact matching bytes.

### Which page changes with what

| You change | Update |
| --- | --- |
| User-facing behavior in `Obsidian/orbit/` | The page assigned in `docs/guide/pages.json`, in both languages |
| A feature's status, contract, or setting | `Obsidian/orbit/src/modules/<module>/features.ts` and `Obsidian/orbit/src/contracts/<module>.ts`, then run `npm run docs` |
| Module structure or boundaries | `docs/architecture.md` and `docs/architecture.zh-CN.md` (and the module README if present) |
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

- One kernel, isolated modules: Shared behavior lives once in `src/kernel/`, `src/contracts/`, `src/shared/`, or `src/ui/`. Modules communicate through declared operations, events, and contributions.
- One source of truth: Names, wording, defaults, and limits are declared once; checks compare generated files against their sources.
- Cross-device compatibility: Devices update at different times. New builds read prior records, and older builds ignore unknown fields without errors. Per-device state stays in per-device files. Exceptions require maintainer approval and appear first under Major changes in the changelog.
- Fail closed: When an operation cannot proceed safely, stop and explain why instead of silently falling back.
- No hidden costs: Add no runtime dependency without clear need, keep dependency licenses approved (`npm run check:notices`), and keep tests offline.
