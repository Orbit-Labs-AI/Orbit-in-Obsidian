# Contributing to Orbit in Obsidian

English | [简体中文](CONTRIBUTING.zh-CN.md)

Thank you for contributing to Orbit in Obsidian. All active development targets the unified plugin in `Obsidian/orbit/` on branch `next`. Every pull request should focus on one clear change, keep both languages in sync, and include runnable verification. Coding agents also follow [AGENTS.md](AGENTS.md).

## From clone to a running change

You need Git, Node.js 22.19 or newer (`package.json`; continuous integration runs Node.js 26), and a synthetic Obsidian vault (never test in a personal or shared vault).

```sh
git clone https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
git switch next
npm ci --ignore-scripts --no-audit --no-fund
node scripts/repo-check.mjs install
```

The last command installs shared Git hooks (`pre-commit`, `commit-msg`) checking credentials, whitespace, generated files, branch targets, and commit subjects.

Check, build, test, and preview installing into a synthetic vault containing `.obsidian`:

```sh
npm run typecheck
npm run check:boundaries
npm run check:registry
npm run check:docs
npm run build
npm test -- test/kernel/declarations.test.ts
node Obsidian/orbit/install.mjs "/path/to/synthetic-vault" --from Obsidian/orbit/dist --enable --dry-run
```

`npm run build` outputs `main.js`, `manifest.json`, `styles.css`, and `THIRD_PARTY_NOTICES.txt` to `Obsidian/orbit/dist/` (ignored by Git). Pass `-- --out <dir>` to write elsewhere. Remove `--dry-run` only when installing into a disposable test vault.

Read [Architecture](docs/architecture.md) for layers and allowed imports.

## What a good change looks like

- One purpose: Keep each pull request focused on a single fix, feature, or documentation update. Link the parent issue with `Refs #123` rather than closing a multi-part issue early.
- Tests beside the change: Add or update tests under `Obsidian/orbit/test/` for behavior changes. Tests use local fixtures and never make paid model calls.
- Both languages together: Documentation, READMEs, and user-facing strings ship in English first and complete Simplified Chinese in the same commit. Details stand in [Checks, hooks, and CI](docs/contributing-checks.md#language-and-documentation-policy).
- Commit and pull request titles: Use `type(scope): summary` in plain ASCII, at most 120 characters, with a lowercase scope (prefer the module name when changing one module). Allowed types are `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `chore`, `build`, `ci`, `style`, and `revert`. Example: `fix(task): preserve due date on reopen`.
- Single source of truth: When changing a feature or contract, update `Obsidian/orbit/src/modules/<module>/features.ts`, `Obsidian/orbit/src/contracts/<module>.ts`, and `docs/guide/pages.json`, then run `npm run check:registry` and `npm run check:docs`.

## Agent-assisted changes

Changes drafted or modified with an AI coding agent must carry a commit trailer naming the tool and model:

```text
Assisted-by: <agent>:<model>
```

The human contributor who opens the pull request answers for every line: review the diff for privacy, licenses, accuracy, and unintended edits, run the relevant checks, and verify the behavior before asking for review. Mark unreviewed agent-written guides with a `> [!CAUTION]` callout below the title until a person checks them.

## Review and merge

1. Open a pull request against `next` using the [pull request template](.github/pull_request_template.md).
2. Confirm the `Verify` check passes. For a non-draft pull request, maintainers can add `state: ready` and then `ci: cross-platform` when Windows and macOS verification is needed.
3. Wait for review. Our target is an initial triage or review response within 7 days, though changes touching storage, migrations, sync, deletion, permissions, privacy, outbound requests, or dependencies take longer and require closer inspection.
4. Keep commits clean without force-pushing after review begins. Maintainers merge with a merge commit once checks and review are complete, and you may delete your topic branch afterward.

## Before submitting

- Check your diff for credentials, real vault paths, private notes, or temporary files.
- Update affected docs and the bilingual changelog under `## Unreleased` when behavior changes ([Releases](docs/releases.md)).
- Report the exact commands you ran and their real outcomes, including skipped platforms or unverified behavior.

## Checking a change to next

See [Continuous integration](docs/contributing-checks.md#continuous-integration) (`Verify` and `node scripts/ci.mjs origin/next`).

## Language and documentation policy

See [Language and documentation policy](docs/contributing-checks.md#language-and-documentation-policy).

### Which page changes with what

See [Which page changes with what](docs/contributing-checks.md#which-page-changes-with-what).

## More contributor guides

| Guide | Purpose |
| --- | --- |
| [Architecture](docs/architecture.md) | Source layers, module isolation diagram, and bundle budgets |
| [Checks, hooks, and CI](docs/contributing-checks.md) | Documentation rules, local hook checks, CI jobs, labels, and design rules |
| [Governance](GOVERNANCE.md) | Decision making, protected areas, becoming a maintainer, and public-release gates |
| [Maintainers](MAINTAINERS.md) | Current maintainers, repository zones, and contact channels |
| [Support](SUPPORT.md) | Where to ask for help, bug reports, and platform status |
| [Security](.github/SECURITY.md) | Private vulnerability reporting and response targets |
| [Code of conduct](.github/CODE_OF_CONDUCT.md) | Expected behavior and private enforcement |

Contributions are provided under the repository's [MIT license](LICENSE). Do not add material you are not permitted to distribute under these terms.
