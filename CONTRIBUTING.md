# Contributing to Orbit in Obsidian

English | [简体中文](CONTRIBUTING.zh-CN.md)

Open one pull request per fix, feature, or documentation change against `next`. The plugin for both personal and team workspaces lives in `Obsidian/orbit/`. Only stable releases go to `main`. Coding agents must also follow [AGENTS.md](AGENTS.md).

## When to open an issue

Search existing issues first. Small, self-contained fixes and documentation corrections can go straight to a pull request. For defects affecting data, permissions, migration, or public contracts, open an issue first. For a design change, see [when to write a proposal](GOVERNANCE.md#pull-requests-and-design-proposals).

Use the [issue templates](.github/ISSUE_TEMPLATE/). Remove credentials, real vault paths, and private notes. Report vulnerabilities [privately](.github/SECURITY.md).

- For a bug, give the Orbit and Obsidian versions, platform, sync method, numbered steps, and expected and actual results.
- For a feature, describe the task, whether the workspace is personal or team, what a good result would look like, and what workarounds you tried.

## From clone to a running change

You need Git and Node.js 22.19 or newer (CI uses Node.js 26). In a fresh clone, install the dependencies and Git hooks, then create a branch from the latest `origin/next`. Replace the example branch name with your own.

```sh
git clone https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
npm ci --ignore-scripts --no-audit --no-fund
node scripts/repo-check.mjs install
git switch -c fix/task-due-date origin/next
```

The [local hooks](docs/contributing-checks.md#local-hooks-and-repository-checks) check for secrets, whitespace errors, generated files, wrong branch targets, and invalid commit subjects.

Create a disposable Obsidian vault with a `.obsidian` folder and synthetic notes. Never test in a personal or shared vault. From the repository root, build Orbit, run a small test, and preview installation. Substitute the test vault's path below.

```sh
npm run typecheck
npm run check:boundaries
npm run check:registry
npm run check:docs
npm run build
npm test -- test/kernel/declarations.test.ts
node Obsidian/orbit/install.mjs "/path/to/synthetic-vault" --from Obsidian/orbit/dist --enable --dry-run
```

The build writes `main.js`, `manifest.json`, and `styles.css` to `Obsidian/orbit/dist/`, which Git ignores. To build elsewhere, append `-- --out <dir>`. Remove `--dry-run` only to install in the disposable vault.

## What to change and test

Use the [architecture guide](docs/architecture.md) to choose the layer. For each behavior change, add or update a test under `Obsidian/orbit/test/`. Test offline with local fixtures, never paid model calls or live GitHub changes.

Update the module's `features.ts` and contract, then follow [which pages to update](docs/contributing-checks.md#which-page-changes-with-what). After declaration changes, run `npm run docs:reference` and `npm run docs` and commit the results. Write interface text, READMEs, and docs in English and complete Simplified Chinese in the same commit. Record each user-visible change once in [both changelogs](docs/releases.md#changelogs).

1. Run `npm test -- <file or filter>` for a specific case. The runner executes each test file in its own process against the TypeScript sources.
2. Run `npm run test:changed -- --base origin/next` to select tests by imports. It does not run the registry or documentation checks. Run those separately as shown above.
3. Choose any additional [verification commands](docs/contributing-checks.md#verification-commands) the change needs. For desktop behavior, `npm run test:apps` builds once and runs app checks in an isolated Obsidian Desktop profile with a synthetic vault. Preview CI locally with `node scripts/ci.mjs origin/next`.

## Commit and pull request titles

Use `type(scope): summary` in plain ASCII, at most 120 characters. Use a lowercase scope matching `[a-z][a-z0-9-]*`, preferably the module ID. For example: `fix(task): preserve due date on reopen`.

Allowed types: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `chore`, `build`, `ci`, `style`, and `revert`.

## Agent-assisted changes

If an AI coding agent drafted or edited any part of a commit, name the tool and model in a trailer:

```text
Assisted-by: <agent>:<model>
```

The person opening the pull request is responsible for every line. Before requesting review, check the diff for privacy, licensing, accuracy, and unintended edits. Run the relevant checks and verify the behavior. Keep a `> [!CAUTION]` callout below the title of an agent-written guide until a person checks it.

Agents may not approve their own pull requests, publish releases, apply remote branch rulesets, or weaken checks to make a build pass.

## Before submitting

Inspect the diff for secrets, real paths, private notes, and temporary files. Use the [pull request template](.github/pull_request_template.md), with English first and complete Simplified Chinese below. Link the issue with `Refs #123` so a partial fix does not close it. Describe risks, compatibility, and agent assistance. List the exact commands, results, skipped checks, and unverified platforms.

## Review and merge

1. Check [what triggers CI](docs/contributing-checks.md#continuous-integration). Opening a pull request alone does not start `Verify`. Maintainers request Windows and macOS checks when needed. Confirm required runs passed; a skipped run is not a pass. See [hosted CI status](GOVERNANCE.md#pre-public-release-gates).
2. We aim to respond within 7 days. Dependency changes and [protected changes](GOVERNANCE.md#protected-and-high-risk-changes) may take longer. Do not force-push after review begins.
3. After checks and review, a [maintainer](MAINTAINERS.md) merges with a merge commit. Delete the topic branch afterward.

Follow the [code of conduct](.github/CODE_OF_CONDUCT.md). For help and platform status, see [Support](SUPPORT.md). Contribute only material you may distribute under the [MIT license](LICENSE).
