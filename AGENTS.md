# Orbit in Obsidian repository instructions

English | [简体中文](AGENTS.zh-CN.md)

Work only on the assigned change in `Orbit-Labs-AI/Orbit-in-Obsidian`. Check `git status` before editing and committing, especially in a shared checkout. Preserve existing commits and unrelated edits. Save your own work before switching branches. Never commit or discard someone else's changes.

## Product and architecture boundaries

- Build one plugin in `Obsidian/orbit/`. Keep the ID `orbit`, package directory, and record file names stable. The manifest sets the version and minimum Obsidian version (`1.15.0`). Define the display name only in `PRODUCT_NAME` in `Obsidian/orbit/src/kernel/brand.ts`. The canonical local checkout is `Orbit in Obsidian`, with spaces.
- Workspace records and declared conditions decide what appears. A personal workspace shows the person and their agents, never a colleague roster, assignment controls, or team sign-in prompts. Do not add another plugin, edition, or standalone installer.
- Follow [Architecture](docs/architecture.md) and `Obsidian/orbit/scripts/policy.ts`. Never import across module folders. Share behavior through contracts, pure helpers, UI components, or declared extension points. Modules communicate only through declared operations, events, signals, settings, record collections, and extension points.
- Register runtime modules in `src/modules/index.ts`, not just `features.ts`. Use `src/modules/usage.ts` for opt-in telemetry. After import changes run `npm run check:boundaries`.
- Confine Node.js built-ins, child processes, and Electron to `src/platform/desktop/`. Load desktop code dynamically from `src/platform/`. Run `npm run typecheck`, including the mobile check. Only readers listed in the policy may call `vault.read`, `vault.cachedRead`, `vault.readBinary`, `vault.adapter.read`, or `vault.adapter.readBinary` directly.
- Use strict TypeScript with syntax Node.js can strip, English identifiers, and `.ts` extensions on relative imports. Prefer shared, type-safe components. Express rules in types, test titles, static checks, or runtime guards. Comment only when an algorithm or invariant would otherwise be unclear.
- Move behavior with its tests and remove replaced code in the same change. No parallel implementations, stubs, old/new switches, invented data, hidden compatibility workarounds, or weakened checks.
- Keep one-time readers for earlier Team development builds and the last Personal release. Do not restore concurrent old writers. Leave retired packages such as `orbit-collab-core`, `orbit-personal`, `orbit-board` and shared migration code such as `Obsidian/orbit-core/build/install-lib.mjs` alone unless assigned migration or legacy build work.

## Language, interface text, and bilingual documents

Use English for file names, message keys, commits, pull request titles, labels, issues, and agent communication. Write user-facing text beside the code as `{ en: "...", zh: "..." }`. Use the global `ui.language` setting for views, commands, cards, diagrams, and export dialogs. It follows Obsidian by default or selects Simplified Chinese or English. Never add a module language switch.

Follow [the glossary](Obsidian/orbit/registry/words.jsonl): vault / 仓库 (never 库 or 知识库; Git repository / Git 仓库), note / 笔记, personal workspace / 个人空间, team workspace / 团队空间, module / 模块, plugin / 插件, background job / 后台工作 (never 后台任务), Word document / Word 文档. Use Orbit in Obsidian or Orbit. Reserve Orbit Team, Orbit Personal, Orbit Collab, 个人版, and 协作版 for historical descriptions.

Write English first and complete, natural Simplified Chinese beside it in the same commit (`<name>.md` and `<name>.zh-CN.md`). Avoid placeholders, slang, and stock phrases. Follow [the language policy](docs/contributing-checks.md#language-and-documentation-policy) and [pair checks](Obsidian/orbit/scripts/docs/pairs.ts): match block types in order, numbers outside link targets and inline code spans per block after sorting, and fenced code byte for byte. Translate Mermaid labels; keep nodes, edges, order, and numbers.

| Area | What to maintain |
| --- | --- |
| Entry pages | Keep `docs/README.md` free of team-only terms and links to team, maintainer, or legacy pages. Run `npm run docs` for generated guide blocks there and in `docs/team.md` and `docs/maintainers.md`. Do not edit those blocks by hand. |
| Wiki | Cover every module in [the registry](Obsidian/orbit/registry/modules.jsonl) and link to `docs/reference/`. Verify operations, commands, settings, and platform claims against code. The [wiki hub](docs/wiki/README.md) links to [Architecture](docs/architecture.md) outside the wiki. |
| Features and interfaces | For behavior, command, setting, or agent bridge changes, follow [which pages to update](docs/contributing-checks.md#which-page-changes-with-what). Update guide ownership or settings in `docs/guide/pages.json`, the affected guides, wiki, and READMEs. Regenerate `docs/reference/` with `npm run docs:reference`; never hand-edit it. |
| Project and release pages | Keep roles, governance, and platform status consistent. Change `MAINTAINERS.md` only through [governance](GOVERNANCE.md). Preserve anchors including `#platform-status`, `#manual-installation`, `#usage-data`, `#known-issues-and-what-is-not-ready-yet`, and `#verification-status`. |
| Archives | Keep historical snapshots under `docs/archive/` unchanged. Update the paired archive index when adding or moving material. Never link active guides to snapshots or revive `docs/human/` or `docs/agent/orbit-collab/`. |

Keep Orbit's eight skill pairs in `Obsidian/orbit/skills/`. Run `Obsidian/orbit/test/docs/skills.test.ts` for frontmatter, `<!-- with: mod -->` and `<!-- note: mod -->` markers, structure, and declared IDs. Use only declared dotted operations, commands, and settings in guides, wiki, and skills. Do not edit the external MIT collection in `Obsidian/orbit/skills/obsidian-skills/`.

## Branches, commits, and releases

- Branch from current `origin/next` and target `next`, not `orbit-collab` or `orbit-personal`. Link the relevant [milestone issue](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1) with `Refs #N`. Preserve merge commits. Never rebase, reset, force-push, or amend published history. Delete topic branches after merge.
- Use explicit paths (`git add -- <paths>` or `git commit -- <paths>`). Follow [commit and pull request rules](CONTRIBUTING.md), including the `Assisted-by: <agent>:<model>` trailer. The commit-message hook enforces subject format; `range BASE HEAD` only warns about nonconforming subjects.
- Use the [pull request template](.github/pull_request_template.md) and [CI label sequence](docs/contributing-checks.md#continuous-integration). Pull requests and GitHub Releases contain English followed by full Simplified Chinese. Record each user-visible change once in [both changelogs](docs/releases.md#changelogs). Source release notes from `docs/release-notes/<version>.md` and its pair.
- For [protected changes](GOVERNANCE.md#protected-and-high-risk-changes), require a test that fails before the fix, independent review of the exact head (another model family for agent-written code), and explicit approval of that head. Earlier approvals do not carry over.
- Follow [Releases](docs/releases.md) and [pre-public release gates](GOVERNANCE.md#pre-public-release-gates). Never merge to `main`, publish, or change visibility without explicit authorization from `@yhyfhgs`. Raising the first or middle version number requires written approval for the exact version. Never move, delete, or recreate a published tag. Governance-only changes cannot trigger a legacy release.

## Checks and tests

Use [the setup instructions](CONTRIBUTING.md#from-clone-to-a-running-change) and [verification commands](docs/contributing-checks.md#verification-commands) from the repository root. In a linked swarm worktree, never run `npm ci` or `npm install` or edit linked packages.

- Test each behavior change. Group related files in one invocation, for example `node --test path/one.test.ts path/two.test.ts`. Avoid equality assertions on entire DOM elements or large objects: failures can print huge object graphs.
- Run browsers, multi-size layout, disk-heavy Git, and Obsidian tests in isolation with synthetic vaults and separate profiles. Use `Obsidian/orbit/test/e2e/app.ts` and related helpers. Reserve full suites for merges and scheduled CI.
- Check release tooling with the [release tests](docs/releases.md#release-checks) and CI changes with `scripts/ci.test.mjs`. Run `git diff --check` before committing. Report exact commands and outcomes, skipped tests, failures also seen on the base branch, and platforms not checked. Never count a skipped or unrun check as passing.

## Safety, credentials, and licensing

- Use offline fixtures and local stand-ins. Preserve non-English fixtures, Unicode matching, and exact strings when testing text. Never use real notes, paid models, real GitHub mutations, or a personal or production vault. Do not open `obsidian://` against real vaults. Leave `TeamHub`, other projects, and `~/.codex/worktrees` untouched. Install only when explicitly requested; otherwise use the contributor guide's dry run.
- Keep keys in Obsidian Secret Storage (`app.secretStorage`) or an external program's credential store outside the vault. Never put them in vault files, tracked configuration, prompts, logs, or sync records. Never commit secrets, `.env` files, personal configuration, prompt or answer history, session logs, or build and test artifacts.
- Orbit is MIT-licensed. Retain notices in every distribution. Check license compatibility and run `npm run notices` and `npm run check:notices` after dependency changes. Adapt only Alphainfix's own code under documented consent. Record every adapted file, origin, and commit in [the ledger](docs/provenance.md). Exclude unauthorized third-party copyleft code, including unapproved Beaver packages. Verify the ledger with `npm run check:public` before public release.
