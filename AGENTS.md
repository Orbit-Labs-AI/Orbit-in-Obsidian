# Orbit Tools repository instructions

These instructions apply to this repository and all tools added to it. Keep
changes scoped to the requested work; preserve existing commits and unrelated
working-tree changes.

## Language and documentation

- Use English for source identifiers, filenames, comments, user-facing messages,
  technical documents, commit messages, and project metadata.
- The repository root and every current or future tool must have an English
  `README.md` and a complete Simplified Chinese `README.zh-CN.md`.
- Any adapter/subdirectory that has its own README must use the same pair.
- Update both language versions in the same change. Keep features, requirements,
  commands, defaults, configuration, privacy, limitations, and uninstall steps
  equivalent; a translation cannot be just a summary or redirect.
- **Mandatory same-round documentation rule:** Every feature, behavior, UI surface,
  command, setting, plugin API, or agent bridge change MUST update both the
  repository documentation (`docs/agent/`, `docs/human/en-US/`, `docs/human/zh-CN/`,
  and the affected root/package `README.md` + `README.zh-CN.md`) and the
  corresponding TeamHub member usage guides in the **same development round**
  before the task is marked complete. Read [docs/README.md](docs/README.md) and
  follow [documentation-maintenance.md](docs/agent/orbit-collab/documentation-maintenance.md).
- Put reciprocal language links near the top. Link to the matching language when
  a counterpart exists. Add new tools to both root README directories.
- Preserve non-English translation examples, regression fixtures, Unicode
  matching syntax, and user data where exact text is functionally required.
  Do not change translation behavior to make files appear English-only.
- WeChat Gateway's imported Chinese commands, messages and channel instructions
  are intentional product behavior. Preserve them; new engineering documents,
  identifiers and comments use English. Do not redesign a live UI during import.
- Read [CONTRIBUTING.md](CONTRIBUTING.md) before adding a tool or changing its
  documentation. Supporting technical documents remain English by default.

## Changes and releases

- Follow the [design and iteration guidelines](CONTRIBUTING.md#design-and-iteration-guidelines):
  small pull requests made of focused commits, merged with merge commits.
- Use independent long-lived branches: `translator`,
  `wechat-gateway`, `pi-metrics`, `pi-notify`, `rich-markdown`,
  `orbit-personal` (Orbit Personal, five plugins for one person's vault sharing
  single-source `Obsidian/orbit-core/` via `scripts/sync-orbit-core.mjs` while
  keeping its own Personal storage/product contract) and
  `orbit-collab` (the Orbit collaboration suite: shared `Obsidian/orbit-core`,
  `Obsidian/orbit-collab-core` and ten plugins, Split
  Explorer included from suite 0.0.3, Diagrams from suite 0.0.5, Tweet Card
  (renamed Orbit Cards in the 0.1.0 development builds) from suite 0.0.6 and
  Orbit Projects from the 0.1.0 development builds; the former `split-explorer`,
  `diagrams` and `tweet-card` branches were deleted on 2026-10-29). Keep exactly these long-lived branches and
  delete a short-lived branch once it is merged into `main`. Commit focused
  improvements frequently; never mix unpublished
  changes from different tools. Only tested version-release PRs enter `main`.
- Develop, debug, fix and upgrade the Orbit collaboration suite by
  [its development conventions](Obsidian/orbit-collab-core/docs/development.md):
  rounds with evidence first, contracts before parallel work, isolated end-to-end
  tests that never touch the team vault, installation into TeamHub, the
  distribution notice and the bilingual fix record.
  Keep merge commits and the long-lived branches; merge released main back after
  publication. Read [the release workflow](docs/releases.md).
- Record every user-visible change in the tool's `CHANGELOG.md` and
  `CHANGELOG.zh-CN.md`, under `## Unreleased`.
- Release by raising only the last version number (`0.6.1` → `0.6.2`), in
  all of that tool's manifests together (package, plugin/Obsidian manifest or
  lockfile, as applicable). Never reset existing versions to `0.0.x`. Never raise
  the middle or first number (`0.7.0`, `1.0.0`) without the user's explicit
  approval for the exact tool/version: those are periodic milestone releases,
  not the default for feature work. Do not manufacture approval comments.
- The Orbit collaboration suite, Orbit Collab, has a suite version in
  `Obsidian/orbit-collab-core/suite.json` and a version per plugin. Every suite
  release raises the suite version by one patch; a plugin rises only when the
  files it ships change. Identity carries the suite version. Follow
  [Orbit Collab versions](docs/releases.md#orbit-collab-versions).
- Run `node --test scripts/release-policy.test.mjs` and validate the release
  against `origin/main` with `scripts/release-policy.mjs`. There is no CI
  (GitHub Actions is disabled), so record these results in the release PR.
- After the release PR merges, tag its merge commit `<tool>-v<version>` by hand,
  for example `translator-v0.6.2`, and publish the GitHub Release with a title
  and bilingual notes you write, following
  [Publishing a release by hand](docs/releases.md#publishing-a-release-by-hand).
  npm publication remains separately authorized. Do not tag development commits
  or move existing tags. Local checks are not server-side branch protection;
  report unavailable protections honestly.

## Verification and safety

- Run the affected tool's documented tests. For Translator:
  `cd Hooks/translator && npm run test:all`. For Pi Metrics:
  `cd Pi/pi-metrics && npm test && npm run typecheck` (requires the Pi SDK and
  TypeScript compiler; terminal checks also need tmux on macOS/Linux. See its
  README for path overrides and explicit host-test skips).
- For Orbit Personal: `cd Obsidian/orbit-personal && npm run check` (syntax, every
  bundle, no process module, no banned wording; no Obsidian needed). Read
  [its design](Obsidian/orbit-personal/docs/design.md) before a change: one person,
  no people fields, no `@`, one store folder. A fix that Orbit Personal and the
  collaboration suite both need is made in both. Check a build only in an isolated
  Obsidian with a synthetic vault
  ([development guide](Obsidian/orbit-personal/docs/development.md)).
- For the Orbit collaboration suite: `pnpm --dir Obsidian/orbit-collab-core test`
  (includes `build.mjs --check`), `node --test Obsidian/orbit-notify/test/*.test.cjs`
  and the `npm test` of Orbit Sync (`Obsidian/orbit-sync`), Split Explorer (`Obsidian/split-explorer`), Diagrams
  (`Obsidian/diagrams`) and Orbit Cards (`Obsidian/tweet-card`); end-to-end scenarios run only in the isolated
  harness described in `Obsidian/orbit-collab-core/docs/testing.md`.
- For Rich Markdown: `cd Pi/rich-markdown && npm ci --ignore-scripts --legacy-peer-deps && npm run check && npm test && npm audit --omit=dev`.
  Full tests require macOS/Linux and the selected Pi SDK's own TUI. Check Pi
  1.5.0 and available older regression hosts with `PI_SDK_PATH`; report missing
  hosts as unverified, never passed. Runtime support uses API/ownership checks,
  not a version allowlist or SDK/TUI version-equality gate. Missing selected hosts
  fail rather than skip. See its README for `PI_SDK_PATH` and standalone Translator
  overrides. Preserve the documented 0.0.1–0.0.3 local history without inventing
  source tags; the first available repository snapshot is 0.0.4.
- Verify README language links, local links/anchors, and example commands after
  documentation changes. Run `git diff --check` before committing.
- Host-dependent tests may explicitly skip when the host is unavailable; report
  skips rather than claiming complete verification. Never use paid model calls
  merely to validate documentation.
- Do not commit credentials, personal configuration, prompt/answer history,
  session logs, generated host declarations, or test artifacts.
- Run Gateway offline tests with `cd Gateways/wechat-gateway && npm ci --ignore-scripts && npm test`.
- Deploy running services from stable release snapshots outside Git, never from
  a checkout used to switch tool branches. Wait for idle queues before restart.
- Preserve local installation links and ignored runtime data. Do not run the
  installer against a user's configuration unless the task calls for it.
- Retain the MIT license and notices. Keep package license/repository metadata
  and README badges accurate; do not invent build, release, or coverage claims.
- GitHub repository: `Orbit-Labs-AI/Orbit-Tools`; canonical checkout name: `Orbit Tools` (Orbit Labs names
  local folders with spaces, never hyphens; GitHub names keep theirs). Do not change its visibility
  unless explicitly requested.
