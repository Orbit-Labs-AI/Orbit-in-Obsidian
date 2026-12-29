# Contributing to Orbit in Obsidian

English | [简体中文](CONTRIBUTING.zh-CN.md)

Orbit in Obsidian is one Obsidian plugin for personal and team workspaces. All active development targets the unified package in `Obsidian/orbit/` on branch `next`; `main` carries released versions only. Every pull request should make one clear change, keep both languages in step, and include runnable verification. Coding agents also follow [AGENTS.md](AGENTS.md).

## From clone to a running change

You need Git, Node.js 22.19 or newer (`package.json`; continuous integration runs Node.js 26), and a synthetic Obsidian vault. Never test in a personal or shared vault.

```sh
git clone https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
git switch next
npm ci --ignore-scripts --no-audit --no-fund
node scripts/repo-check.mjs install
```

The last command installs the shared Git hooks (`pre-commit`, `commit-msg`) that check credentials, whitespace, generated files, branch targets, and commit subjects.

Build the plugin, run a quick test, and preview installing into a synthetic vault that contains `.obsidian`:

```sh
npm run typecheck
npm run check:boundaries
npm run check:registry
npm run check:docs
npm run build
npm test -- test/kernel/declarations.test.ts
node Obsidian/orbit/install.mjs "/path/to/synthetic-vault" --from Obsidian/orbit/dist --enable --dry-run
```

`npm run build` writes `main.js`, `manifest.json`, and `styles.css` (when present) to `Obsidian/orbit/dist/` (ignored by Git); pass `-- --out <dir>` to write elsewhere. Remove `--dry-run` only for a disposable test vault.

Read [Architecture](docs/architecture.md) for the source layers and the import rules that `check:boundaries` enforces, and [Checks, hooks, and CI](docs/contributing-checks.md) for the full check matrix.

## What a good change looks like

- One purpose: Keep a pull request to one fix, feature, or documentation change. Link the parent issue with `Refs #123` instead of closing a multi-part issue early.
- Tests beside the change: Add or update tests under `Obsidian/orbit/test/` for every behavior change. Tests run offline on local fixtures and never make paid model calls.
- Both languages together: Documentation, READMEs, and user-facing text ship in English first and complete Simplified Chinese in the same commit. The rule is in [Language and documentation policy](docs/contributing-checks.md#language-and-documentation-policy).
- Titles: Commit and pull request titles use `type(scope): summary` in plain ASCII, at most 120 characters, with a lowercase scope; prefer the module name when changing one module. Allowed types are `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `chore`, `build`, `ci`, `style`, and `revert`. Example: `fix(task): preserve due date on reopen`.
- One source of truth: When changing a feature, contract, or setting, update `Obsidian/orbit/src/modules/<module>/features.ts` and `Obsidian/orbit/src/contracts/<module>.ts`, then run `npm run check:registry` and `npm run check:docs`. The guide page assigned in `docs/guide/pages.json` changes with the behavior.

## Testing pyramid

Run the narrowest check that proves your change, then let continuous integration run the rest:

1. Quick tests: `npm test -- <file or filter>` runs named test files under `Obsidian/orbit/test/` directly on TypeScript sources, each file in its own process. Most behavior tests belong here.
2. Affected tests: `npm run test:changed -- --base origin/next` follows imports and selects the tests your change touches, including registry and documentation checks.
3. Static checks: `npm run typecheck`, `check:boundaries`, `check:craft`, `check:settings`, `check:look`, `check:registry`, `check:docs`, `check:budgets`, and `check:notices` keep types, layers, register declarations, and documentation in agreement. `check:public` covers pre-public readiness.
4. App checks: `npm run test:apps` builds Orbit once and runs the `*.app.check.ts` checks in a fresh Obsidian profile and synthetic vault. It needs Obsidian Desktop; use the isolated test harness and never a real vault.
5. Continuous integration: `Verify` runs the Linux checks and selected test groups; `ci: cross-platform` adds Windows and macOS. Preview the same checks locally with `node scripts/ci.mjs origin/next`.

## Agent-assisted changes

Changes drafted or modified with an AI coding agent must carry a commit trailer naming the tool and model:

```text
Assisted-by: <agent>:<model>
```

The human contributor who opens the pull request answers for every line: review the diff for privacy, licenses, accuracy, and unintended edits, run the relevant checks, and verify the behavior before asking for review. An agent is not a decision maker and may not approve its own pull request, publish a release, or weaken a check to make a build pass. Mark unreviewed agent-written guide pages with a `> [!CAUTION]` callout below the title until a person checks them.

## Review and merge

1. Open a pull request against `next` using the [pull request template](.github/pull_request_template.md).
2. Confirm the `Verify` check passes. For a non-draft pull request, maintainers can add `state: ready` and then `ci: cross-platform` when Windows and macOS verification is needed.
3. Wait for review. Our target is an initial triage or review response within 7 days; changes touching storage, migrations, sync, deletion, permissions, privacy, outbound requests, or dependencies take longer and need closer inspection.
4. Keep commits clean without force-pushing after review begins. Maintainers merge with a merge commit once checks and review are complete, and you may delete your topic branch afterward.

## Issues and pull requests

- Search existing issues first and use `.github/ISSUE_TEMPLATE/` for bug reports and feature requests.
- A bug report names the Orbit version, Obsidian version and platform, how the vault is synced, and numbered reproduction steps with expected and actual results. Remove credentials, real vault paths and private notes.
- A feature request describes the task, the workspace kind (personal or team), a concrete example of a good result, and workarounds you tried.
- A pull request makes one change, links its issue with `Refs #123`, states risk and compatibility impact, lists the commands you ran and their real outcomes, and says whether an agent helped.

## Before submitting

- Check your diff for credentials, real vault paths, private notes, or temporary files.
- Update affected docs and the bilingual changelog under `## Unreleased` when behavior changes ([Releases](docs/releases.md)).
- Report the exact commands you ran and their real outcomes, including skipped platforms or unverified behavior.

## Language and documentation policy

See [Language and documentation policy](docs/contributing-checks.md#language-and-documentation-policy).

### Which page changes with what

See [Which page changes with what](docs/contributing-checks.md#which-page-changes-with-what).

## More contributor guides

| Guide | Purpose |
| --- | --- |
| [Architecture](docs/architecture.md) | Source layers, module isolation, and import boundaries |
| [Checks, hooks, and CI](docs/contributing-checks.md) | Check matrix, documentation rules, hooks, CI, and labels |
| [Governance](GOVERNANCE.md) | Decision making, protected areas, maintainers, and public-release gates |
| [Maintainers](MAINTAINERS.md) | Current maintainers, repository zones, and contact channels |
| [Support](SUPPORT.md) | Help channels, bug reports, and platform status |
| [Security](.github/SECURITY.md) | Private vulnerability reporting and response targets |
| [Code of conduct](.github/CODE_OF_CONDUCT.md) | Expected behavior and private enforcement |

Contributions are provided under the repository's [MIT license](LICENSE). Do not add material you are not permitted to distribute under these terms.
