# Checks, hooks, and continuous integration

English | [简体中文](contributing-checks.zh-CN.md)

Detailed rules supporting [CONTRIBUTING.md](../CONTRIBUTING.md): the verification matrix, local Git hooks, continuous integration, labels, documentation standards, and design principles.

## Verification commands

Run every command below from the repository root.

| Command | What it verifies |
| --- | --- |
| `npm run typecheck` | TypeScript checks for `Obsidian/orbit/`, plus the phone check `scripts/mobile.ts` without Node types |
| `npm run check:boundaries` | Layer rules, no cross-module imports, desktop isolation, and privacy-checked vault readers (`scripts/policy.ts`) |
| `npm run check:craft` | Code-health ratchets (unreached code, duplicated blocks, import cycles, unowned endings, loose types, module-level state) against `Obsidian/orbit/scripts/craft.json` |
| `npm run check:settings` | Settings declarations, bilingual sentences, commands, and page metadata |
| `npm run check:look` | Generated look stylesheet matches its source map and tokens |
| `npm run check:registry` | Module registry, feature declarations, origin mapping, and word list |
| `npm run check:docs` | Guide manifest, generated entry tables, bilingual pairs, links, anchors, bold spacing, declared names, and setting values |
| `npm run check:budgets` | Builds `manifest.json`, `main.js`, and `styles.css`, refuses unknown outputs, prints part sizes, and checks `THIRD_PARTY_NOTICES.txt` |
| `npm run check:notices` | `Obsidian/orbit/THIRD_PARTY_NOTICES.txt` matches bundled dependencies and approved licenses |
| `npm run check:public` | Pre-public readiness: provenance, distribution checks, and branch rulesets |
| `npm run build` | Builds the unified plugin into `Obsidian/orbit/dist/` (or pass `-- --out <dir>`) |
| `npm test -- <file>` | Runs named tests under `Obsidian/orbit/test/` on TypeScript sources (local fixtures, no network or paid calls) |
| `npm run test:changed -- --base <ref>` | Runs tests impacted by changes relative to `<ref>` |
| `npm run test:apps` | Builds Orbit once and runs every `*.app.check.ts` in a fresh Obsidian profile and synthetic vault |
| `git diff --check` | Flags trailing whitespace and conflict markers |

`npm run check:craft` compares current counts with `Obsidian/orbit/scripts/craft.json` and fails only when a count rises above the list; the trunk passes today. `npm run check:craft -- --renew` rewrites the list to current counts, normally after a reduction. `npm run docs` regenerates guide entry tables and setting values, and `npm run docs:reference` regenerates the operation reference under `docs/reference/`.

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

The publisher advances `ci/next` to the newest published `next` at most once every half hour. Pushing `ci/next` runs `.github/workflows/verify.yml` as read-only Linux checks (`Verify`) and cancels any older `ci/next` run; if the commit no longer matches `next` at checkout, the run skips the stale commit. `Fast checks` runs `node scripts/ci.mjs --phase fast` on `ubuntu-latest` with Node.js 26 and a 6-minute timeout: it checks commit titles and the commit range, licenses, provenance, and, when affected, documentation, the registry, types, boundaries, craft, reproducible builds, budgets, and the tests touched by the change, then writes `test_groups`, `test_mode`, and `windows_checks`. On a push, the package test round runs in 18 parallel Linux parts (`Tests (<group>)`); the `Verify` job joins their `round.json` reports, rejects missing or duplicate files, and confirms every part reports the same clean commit.

For a non-draft pull request to `next`, opening or reopening it, pushing new commits, or marking it ready for review runs the checks: `Fast checks`, the selected package test groups (`kernel`, `modules`, `ui-1`, `ui-2`, `ui-3`, `rest`) when the plan asks for them, and `Verify`. `windows` on `windows-latest` runs when the plan says the change needs Windows checks or when the pull request carries the label `ci: cross-platform`; `cross-platform` on `macos-latest` runs only with that label. `Verify` always gives an answer and passes only when every job that had to run succeeded. New commits cancel the older run for the same pull request. Draft pull requests, title or body edits, ordinary pushes to a topic branch, and other labels start nothing that costs Actions minutes. On a non-draft pull request that has `state: ready`, adding `ci: cross-platform` requests the wide checks; adding it before `state: ready` does not trigger a run.

For each checked package, the publisher advances the `ci/package` branch once to build and stage its artifact (retained for 7 days) and call `.github/workflows/windows-app.yml` for the Obsidian app checks: thirteen shares split by measured time run all cases on Ubuntu, while Windows runs four shares over the cases marked as platform-sensitive (files and names, Git and sync, takeover, export, attachments and trash, starting and restarting programs, keychain, windows and pop-outs, and the installer in its own job). Pushing `ci/package-try` calls the same workflow on Windows only: the installer job and three repaired shares (4/8, 5/8 and 8/8) run immediately, and a budget gate starts the remaining three shares (3/8, 6/8 and 1/8) in priority order only while their reservations fit within 68 billed minutes; pushing `ci/package-all` runs every case on both systems.
The installer job runs `Obsidian/orbit/test/e2e/installer-app.mjs`: it packages the staged plugin with `Obsidian/installer/package-release.mjs`, extracts `orbit-installer.zip` and runs it on synthetic vaults on Windows (`install.ps1` and `Install-Orbit.cmd`) and Linux (`install.sh`, also without a terminal). It covers a first installation into an empty vault whose path has blanks and Chinese characters, the same archive again, an update over an older version that keeps settings and other plugins, a vault with an old plugin still active, a damaged archive, a rollback after a failure in the middle, and an install with `curl` unusable and the release addresses unreachable.

`.github/workflows/next-daily.yml` is started by hand (`workflow_dispatch`) and runs full checks on `ubuntu-latest` and `windows-latest` through `node scripts/ci.mjs --phase daily`, plus all package test groups.

Preview the same checks locally with `node scripts/ci.mjs origin/next` on a clean topic branch after fetching `next`; set `PR_TITLE` to check a proposed pull request title. Use `node scripts/ci.mjs --phase daily` for the full platform checks.

Keep the paid Actions budget at 0 and block excess spending. Use `ci: cross-platform` only for changes that need Windows and macOS checks. See [GitHub's shared compute allowance](https://docs.github.com/en/billing/concepts/product-billing/github-actions) for current limits and rates.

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
