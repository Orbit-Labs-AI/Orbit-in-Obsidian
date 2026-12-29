# Contributing to Orbit in Obsidian

English | [简体中文](CONTRIBUTING.zh-CN.md)

Thank you for helping improve Orbit in Obsidian. Keep each change focused, preserve existing history, and make sure every package has clear installation instructions and runnable tests. AI coding agents also follow [AGENTS.md](AGENTS.md).

## Reporting problems

Open a GitHub issue with the [bug report](.github/ISSUE_TEMPLATE/bug_report.yml) or [feature request](.github/ISSUE_TEMPLATE/feature_request.yml) form, in English or in Chinese. A bug report says what you expected, what happened and how to reproduce it, and names the edition and its version (Obsidian shows each plugin's version under Settings → Community plugins), your operating system and Obsidian's version. Do not paste credentials, note contents of a private vault or personal configuration; describe or redact them instead.

## Development setup

You need Node.js 22.19 or newer. There are no npm dependencies to install, and the tests need no network. From the repository root, on the `orbit-collab` branch:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
node --test scripts/release-policy.test.mjs
git diff --check
```

On the `orbit-personal` branch:

```sh
cd Obsidian/orbit-personal
npm run check
npm test
```

Behaviour inside Obsidian is checked only in the isolated end-to-end harness, which starts its own Obsidian instances with synthetic vaults ([testing guide](Obsidian/orbit-collab-core/docs/testing.md)), never in a shared or personal vault. The [development conventions](Obsidian/orbit-collab-core/docs/development.md) describe compatibility between devices that update at different times, the rules that tests enforce, and the budgets.

## Checking a change to next

With Node.js 26, run `node scripts/ci.mjs origin/next` on a clean topic branch after fetching the latest `next`. The command checks committed changes. Set `PR_TITLE` to the proposed title; otherwise it checks the last non-merge subject. The same command runs in the read-only `Verify` job. A new commit cancels the outdated job. Maintainers can apply `ci: cross-platform` for additional Windows and macOS checks.

The log lists the merge base and selected checks. A guide change runs documentation checks without rebuilding. For the existing suite, a source change checks JavaScript syntax, module boundaries, byte limits, the checked-in bundles, two clean builds, the affected package tests and any existing tests whose static imports reach the changed files. Install the root npm package's locked dependencies with `npm ci --ignore-scripts --no-audit --no-fund`. CI uses its type, boundary, budget, build and changed-test scripts, or runs full `npm test` when scripts, package manifests, lockfiles or TypeScript configs change. Unknown dependency licenses need review.

As of 2026-12-29, [GitHub's shared compute allowance](https://docs.github.com/en/billing/concepts/product-billing/github-actions) for a free organization is USD 12 per month. Standard Linux, Windows and macOS runners cost USD 0.006, 0.010 and 0.062 per minute respectively. At the 6-minute job limit, 200 Linux jobs use USD 7.20; 5 extra pairs of Windows and macOS jobs use USD 2.16. This leaves USD 2.64 for other work, not a guarantee of availability. Keep the organization’s paid Actions budget at zero with spending blocked.

## Local checks and branch protection

From a reviewed checkout, run `node scripts/repo-check.mjs install` once in a new clone. It copies the checker, `pre-commit` and `commit-msg` into the shared Git hooks directory. The copies protect every worktree even on branches that do not contain this script. The installer refuses a custom `core.hooksPath` or conflicting files. To update, compare the installed copies with the reviewed version before replacing them.

Commit to a topic branch. Use `type(scope): summary` in plain ASCII of at most 120 characters, with a lower-case scope and a type from `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `chore`, `build`, `ci`, `style` or `revert`, for example `fix(core): preserve the original file`. Commit hooks and pull request titles strictly enforce this format, while range checks only warn about subjects in branch history that do not follow it. Standard Git revert and reapply subjects can wrap a valid subject or a merge subject. The hooks reject direct commits to `main`, `next`, `orbit-collab` and `orbit-personal`. They scan the index for likely credentials, whitespace errors and new generated output. URL passwords in tests may use the placeholders `pass`, `password`, `secret`, `token`, `$NAME` or `${...}`, or reserved hosts such as `example.invalid`, `example.com`, `example.net`, `example.org`, `*.test` and `localhost`. Declare intentionally damaged fixtures with conflict markers or trailing spaces in `.gitattributes` using `-whitespace conflict-marker-size=99`. Existing plugin bundles must still match their sources.

Run `node scripts/repo-check.mjs range BASE HEAD` with an ancestor of `HEAD` as `BASE`. It refuses likely credentials, new generated files and submodules in any commit, including files deleted later, and credentials in any commit message. Whitespace errors and conflict markers are checked once, on the diff from `BASE` to `HEAD`, so errors that a later commit repaired do not count. Range checks require Git 2.41 or newer. If a pushed change is refused, do not rewrite it: start a clean topic branch from the target and reapply only the corrected changes. Revoke an exposed credential before doing anything else. Hooks do not intercept reverts, cherry-picks and clean merges, and do not see untracked files, other clones or direct pushes. Review the diff yourself.

Local hooks do not protect the remote. Before going public, arrange for another maintainer to review changes and confirm the `Verify` job runs on every pull request to `next`. Preview the rules with `node scripts/rulesets.mjs`. Once public, a repository administrator can run `node scripts/rulesets.mjs --apply` to require reviewed merge commits, block branch deletion and force pushes, and require that check on `next`.

## Language and documentation policy

English is the source language: identifiers, file names, branch names, commit messages, pull request titles and project metadata are in English only. The interface has both languages and is Chinese by default.

Everything else that people read in this repository exists in English and in Simplified Chinese, and both say the same:

| What | English | Chinese |
| --- | --- | --- |
| Documents and READMEs | `<name>.md` | `<name>.zh-CN.md` beside it |
| Guides for members | `docs/human/en-US/` | The same path under `docs/human/zh-CN/` |
| Changelogs | `CHANGELOG.md` | `CHANGELOG.zh-CN.md` |
| Pull requests, release notes and the templates in `.github/` | First | Below it, in the same text |

- Finish the English first, then translate all of it into Simplified Chinese: the same headings, list items, table rows, numbers, links and code blocks, in the same order. A summary is not a translation.
- Change both languages in the same commit. A pull request whose Chinese is missing or says less is not ready for review.
- Chinese text calls commands, settings and buttons what the Chinese interface calls them (`Obsidian/orbit-core/locales/`). Code, paths and file names stay as they are.
- Put the link to the other language directly below the title. A Chinese page links to the Chinese version of another page; where there is none, it marks the link with “（英文）”.
- Say each thing in one place. A page says what holds today, and other pages link to it. What changed and when stands in the changelog.
- `docs/archive/` keeps documents that no longer hold. Nobody translates or updates them, and no other page relies on them.
- Update a page in the same commit as the behaviour, command, default, requirement, setting or limit it describes. [The table below](#which-page-changes-with-what) says which page that is.
- Use backticks only for what stands in the code, and bold only for what the interface shows, word for word. Name a version of Orbit only under a heading “Older builds”.
- A guide that an agent wrote says so in a `> [!CAUTION]` line below the title, until a person has reviewed it.
- No page links into the vault of a team, and examples use invented names.
- On `orbit-collab`, the tests `rule-docs-*.test.mjs` check pages for missing translations, links, names, commands and settings.

Chinese text that is a regression fixture or matching data is intentional; preserve its exact bytes.

### Which page changes with what

For the unified plugin (`Obsidian/orbit/`):

| You change | Update |
| --- | --- |
| What people see or do | The section that [`docs/guide/pages.json`](docs/guide/pages.json) names for the feature, in both languages |
| A name, setting, operation or refusal | Its declaration (`Obsidian/orbit/src/contracts/<module>.ts`) and nothing by hand; the package build refreshes the reference with `npm run docs:reference` and verifies it with `npm run docs:reference -- --check` |
| How a module is built or its boundaries | The README of the module (`Obsidian/orbit/src/modules/<module>/README.md` and `README.zh-CN.md`) |

For the ten plugins of the Team edition (`orbit-collab`), until those plugins are removed:

| You change | Update |
| --- | --- |
| What members see or do: a view, a menu, a command, a setting, a message | The [guide](docs/team.md#for-members) on this subject. Its tables name every command and setting |
| What only maintainers do: team settings, protected files, plugin releases, signatures | The [guide for maintainers](docs/human/en-US/orbit-collab/maintainers.md) and the contract page on [team files](docs/agent/orbit-collab/contract/team-files.md) |
| A shared record, a rule between devices, an error code, what a plugin offers the others | The [contract page](docs/maintainers.md#the-contract) on this subject |
| Who may do something, or what an undo takes back | [Rights](docs/agent/orbit-collab/contract/rights.md), and the [contract page](docs/maintainers.md#the-contract) on this subject |
| A request that agents send: its parameters, its answer, its refusals | The [bridge reference](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/agent/orbit-collab/agent-bridge-reference.md) |
| How packages, plugins, start, changes and bundles fit together | [Architecture](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/agent/orbit-collab/architecture.md) |
| A part of the UI kit | [UI kit](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/agent/orbit-collab/ui-kit.md) |
| What the code expects of Obsidian, Electron, Git or GitHub | [Platform notes](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/agent/orbit-collab/platform-notes.md) |
| The build, a test, a budget, a rule that a test enforces | [Development](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/Obsidian/orbit-collab-core/docs/development.md) or [testing](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/Obsidian/orbit-collab-core/docs/testing.md) |
| The installers, the list of plugins, what Orbit needs to run | [README.md](README.md) and the guide [Start with Orbit in Obsidian](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/human/en-US/orbit-collab/index.md) |
| What a package does, needs or contains | The README of the package |
| Version numbers, changelogs, release checks | [Releases](docs/releases.md) |
| Which pages there are | [All documents](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/README.md). A page that no longer holds moves to `docs/archive/`, and the README there says what replaced it |

The Personal edition describes itself in its [README](Obsidian/orbit-personal/README.md), its [design](Obsidian/orbit-personal/docs/design.md) and its [development guide](Obsidian/orbit-personal/docs/development.md).

When adding or changing a feature in `Obsidian/orbit/`, update its row in `Obsidian/orbit/src/modules/<module>/features.ts`, its contract in `Obsidian/orbit/src/contracts/<module>.ts`, its place in `docs/guide/pages.json`, and its test tags, then run `npm run check:registry` and `npm run check:docs` at the repository root.

## Design and iteration guidelines

### Design

- One core, thin plugins: shared behaviour lives once, in `Obsidian/orbit-core` (both editions) or `Obsidian/orbit-collab-core` (Team edition). A plugin registers its views, draws its interface and stores its records. A file that the other edition needs is synchronized, never copied by hand.
- One source of truth: names, wording, defaults and limits are defined once, and a check compares every generated copy with its source.
- Compatible across devices: members update at different times. Every build reads the previous build's records, older builds ignore a new format without errors, and what several devices of one member write lives in one file per device. An exception needs the maintainer's decision, and the changelog names it first under Major changes.
- Fail closed: when a plugin cannot do its job safely, it stops and says why instead of quietly falling back.
- No hidden costs: no runtime dependency without a clear need; tests use local fixtures and never make paid model calls.

### Iteration and releases

- Develop the unified plugin on `next`. Target `orbit-collab` or `orbit-personal` only for fixes to the existing Team or Personal edition. Start a topic branch from the target, commit focused changes often, then delete the topic branch after merging.
- Every pull request that changes behaviour, commands, configuration or documentation adds its entry to the edition's changelog, once, under `## Unreleased`, in both languages ([structure of the changelogs](docs/releases.md#changelogs)).
- Only tested version-release pull requests enter `main`, one edition at a time. [The release workflow](docs/releases.md) describes the version numbers, the maintainer's approval of a milestone, the checks, the tags and the release notes.

## Tracking work on next

`next` brings the Team and Personal editions together in one plugin for solo and shared vaults. Open a focused pull request against `next` for each part. Link the parent issue in the [development milestone](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1) with `Refs #123` so a partial change does not close the entire issue. Maintainers label the zone, kind, risk, size and review state. Size counts added and removed lines, excluding generated `main.js` bundles and dependency lockfiles.

Maintainers preview changes to [the labels](.github/labels.json) with `node scripts/labels.mjs` and apply them with `node scripts/labels.mjs --apply` using the GitHub CLI. This leaves unrelated labels alone. Test both modes offline with `node --test scripts/labels.test.mjs`.

## Before submitting

- Keep the change focused; do not rewrite existing commits or discard others' local edits.
- Write descriptive English commit messages and refer to contributors by GitHub account.
- Write the pull request in English first, then the complete Chinese translation below it, as the template shows. Update the affected pages and the changelog in both languages in the same commit.
- Review the diff for secrets, personal data and temporary files.
- Run the checks that apply and report the actual outcome, including skipped and unverified behaviour.

Use the [pull request template](.github/pull_request_template.md) to state the summary, risk, verification commands and evidence in both languages.

## Pre-public release checklist

Complete every gate below before changing the repository visibility to public or submitting to the Obsidian community directory.

- AlphainO provenance and PR #23: obtain and archive written MIT consent plus confirmation that no Beaver or third-party copyleft material remains (or replace with a clean-room implementation), and confirm explicit maintainer approval before closing or merging PR #23.
- Community distribution and display name: verify that Community directory builds exclude client-side telemetry, and keep the display name "Orbit in Obsidian" in a single source location so it can be renamed cleanly before submitting to the Obsidian community directory.
- Pre-public readiness check: run `npm run check:public` and confirm provenance, Community distribution, and `.github/rulesets/` validation all pass.
- Public-only branch rulesets: preview `.github/rulesets/` with `node scripts/rulesets.mjs`, and run `node scripts/rulesets.mjs --apply` only after the repository is public.
- Pull request comment hygiene: review PR #87 and remove or redact any internal local machine paths from its override comments before making the repository public.

## License

Contributions are provided under the repository's [MIT license](LICENSE). Keep copyright and permission notices intact, and do not add material that you are not permitted to distribute under these terms.
