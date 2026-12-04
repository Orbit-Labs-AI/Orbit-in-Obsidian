# Independent tool releases

## Branches and ownership of changes

| Tool | Long-lived development branch | Directory | Existing baseline |
| --- | --- | --- | --- |
| Translator | `translator` | `Hooks/translator` | 0.6.1 |
| Orbit Cards (formerly Tweet Card) | `orbit-collab` (its own `tweet-card` branch was deleted on 2026-10-29) | `Obsidian/tweet-card` | Released on its own up to `tweet-card-v0.0.4` (baseline 0.0.4) and through `orbit-collab` from suite 0.0.6 on |
| Diagrams | `orbit-collab` (its own `diagrams` branch was deleted on 2026-10-29) | `Obsidian/diagrams` | Released on its own up to `diagrams-v0.0.1` (baseline 0.0.1) and through `orbit-collab` from suite 0.0.5 on |
| Pi Metrics | `pi-metrics` | `Pi/pi-metrics` | New tool; first release 0.0.1 |
| pi-notify | `pi-notify` | `Pi/pi-notify` | New tool; first release 0.0.1 |
| Rich Markdown (richmd) | `rich-markdown` | `Pi/rich-markdown` | Last documented local predecessor 0.0.3; import available 0.0.4 snapshot |
| Pi Antigravity | `pi-antigravity` | `Pi/pi-antigravity` | New Orbit Labs fork of `@estebanforge/pi-antigravity-bridge@1.17.2`; first release 0.0.1 |
| Orbit in Obsidian Team (the Team edition of Orbit in Obsidian) | `orbit-collab` | `Obsidian/orbit-core` (shared foundation across `orbit-collab` and `orbit-personal`), `Obsidian/orbit-collab-core` (suite manifest `suite.json`) and the plugins `Obsidian/orbit-identity`, `orbit-board`, `orbit-decisions`, `orbit-comments`, `orbit-notify`, `orbit-sync`, `split-explorer`, `diagrams`, `tweet-card` (Orbit Cards), `orbit-projects`, and the vault installers `Obsidian/install.sh` and `Obsidian/installer/` | Core, Identity, Board and Decisions in use as 0.0.2 before the first release (baseline 0.0.1); Comments, Notify and Sync new (baseline 0.0.0); Split Explorer released on its own up to `split-explorer-v0.0.4` (baseline 0.0.4) and through `orbit-collab` from suite 0.0.3 on; Diagrams released on its own up to `diagrams-v0.0.1` (baseline 0.0.1) and through `orbit-collab` from suite 0.0.5 on; Tweet Card, renamed Orbit Cards in the 0.1.0 development builds, released on its own up to `tweet-card-v0.0.4` (baseline 0.0.4) and through `orbit-collab` from suite 0.0.6 on; Orbit Projects new with the 0.1.0 development builds (0.0.1, not released yet). Their former `split-explorer`, `diagrams` and `tweet-card` branches were deleted on 2026-10-29 |
| Orbit in Obsidian Personal (the Orbit suite for one person's vault) | `orbit-personal` | `Obsidian/orbit-personal` (its own sources since 0.0.2: `core/` and `plugins/`) | New tool; first release 0.0.1 |

Use one checkout of `Orbit-Labs-AI/Orbit-Tools`, named `Orbit Tools` (Orbit Labs names local folders with spaces, never hyphens; GitHub names keep their hyphens); no other organization repository is required. Before switching branches, commit completed work or explicitly preserve unfinished changes. Never discard another agent's edits. Do not mix unpublished code from other tool branches, merge those branches into each other, force-push or delete their histories. Shared repository rules may accompany a tool release; do not include another tool's source changes.

Commit small, complete improvements frequently, with English messages and offline tests. Add user-visible changes to both tool changelogs under `## Unreleased`; [Changelogs](#changelogs) describes their structure. Development commits do not need a version bump or PR every time. When a coherent increment is ready, open a **version-release PR** from the tool branch to `main`; use a merge commit, not squash/rebase, so progress remains visible. Do not push development commits straight to `main`.

After publication, merge released `origin/main` back into the tool branch to keep ancestry current. Keep one long-lived branch per tool, as the table lists, and delete a short-lived branch (a fix or a worker branch) once it is merged into `main`. Other released tools may appear through this main backflow, but their unpublished changes remain isolated. Never synchronize another branch's uncommitted work or merge its pending release automatically.

## Version policy

Agents may increment **only the last component, exactly once per routine release**:

- Translator: `0.6.1 → 0.6.2`.
- Pi Metrics, pi-notify and Pi Antigravity: first `0.0.1`, then `0.0.2`.
- Rich Markdown: import the available `0.0.4` snapshot, then `0.0.5`. The baseline `0.0.3` is its last documented local predecessor, not a Git release. Preserve 0.0.1–0.0.3 as documented history only; do not fabricate old snapshots, dates or tags. See [import provenance](../Pi/rich-markdown/docs/provenance.md).
- Orbit in Obsidian Team: the suite version, first `0.0.2` (tag `orbit-collab-v0.0.2`), then `0.0.3`, `0.0.4`, `0.0.5`; each plugin keeps its own version under the suite ([Orbit in Obsidian Team versions](#orbit-collab-versions)). Split Explorer joins with suite 0.0.3 and continues from its last separate release (`0.0.4 → 0.0.5`); it gets no new `split-explorer-v*` tags. Diagrams joins with suite 0.0.5 and continues from its last separate release (`0.0.1 → 0.0.2`); it gets no new `diagrams-v*` tags. Tweet Card joins with suite 0.0.6 and continues from its last separate release (`0.0.4 → 0.0.5`); it gets no new `tweet-card-v*` tags, and the 0.1.0 development builds rename it Orbit Cards (plugin ID `orbit-tweet-card` unchanged). Orbit Projects joins with the 0.1.0 development builds at 0.0.1.
- Orbit in Obsidian Personal: first `0.0.1` (tag `orbit-personal-v0.0.1`), then `0.0.2`, `0.0.3`. Its version is its own: `package.json`, `suite.json` and the five plugin manifests carry the same number, and the build refuses a manifest that differs ([its development guide](../Obsidian/orbit-personal/docs/development.md)).

“Small version” means the patch component, not resetting an existing version to `0.0.x`. New features, refactoring, many commits or elapsed time never authorize a minor/major bump. `0.3.0`, `0.7.0`, `1.0.0`, and later minor/major releases require `yhyfhgs`' explicit authorization for the **specific tool and target version**. Do not infer authorization from this policy or from a request to improve a feature. If changes are incompatible, wait for a milestone decision rather than hiding them in a patch.

Keep all version manifests synchronized: Translator's package and Claude plugin; Gateway's, Rich Markdown's and Pi Antigravity's package and both root versions in their lockfiles; Orbit in Obsidian Personal's package, `suite.json` and five plugin manifests; the suite core's package and each suite plugin's package and Obsidian manifest (Split Explorer, Diagrams, Orbit Cards and Orbit Projects included). Turn Unreleased entries into a dated `## x.y.z — YYYY-MM-DD` section in both changelogs, retaining prior sections there or in the file of their version line ([Changelogs](#changelogs)). No global repository version is bumped, and releasing one tool never bumps the others. npm/Obsidian registry publication is a separate explicitly authorized operation; Gateway stays npm-private.

## Orbit Collab versions

Orbit in Obsidian Team, the Team edition of Orbit in Obsidian, has one suite version and one version per plugin.

- **Suite version.** `Obsidian/orbit-collab-core/suite.json` holds it; the core package (`package.json`) carries the same version, and the core changelog holds the suite's release notes. Every suite release raises it by exactly one patch (`0.0.4 → 0.0.5`); a minor or major suite version needs the [milestone approval](#explicit-milestone-approval) for `orbit-collab-v<version>`. The tag is `orbit-collab-v<suite version>` and the GitHub Release title is `Orbit in Obsidian Team <suite version>`.
- **Plugin versions.** Each of the ten plugins keeps its own version in its `package.json` and `manifest.json`. In a suite release, a plugin raises its version by exactly one patch when a file it ships changes against `main` (`main.js`, `styles.css`, or `manifest.json` apart from its version), with a dated section in both of its changelogs that names the suite release and links to that release's entry in the suite changelog, where the plugin's changes are listed ([Changelogs](#changelogs)). A plugin that ships the same files keeps its version. A change to a shared core module changes the bundle of every plugin that includes it.
- **Host plugin.** Orbit Identity carries the suite version: its version equals the suite version, and its `BUILD` constant (`Obsidian/orbit-identity/src/plugin.js`) is the release date as `YYYY.MM.DD`. Every device therefore records the suite build, `<suite version>+<YYYY.MM.DD>`, in the store's device records: `collaboration/state/devices/` in [store layout 2](../Obsidian/orbit-collab-core/CONTRACT.md#store-layouts) (TeamHub since 2026-10-29), `Agent/collaboration/devices/` in layout 1.

`suite.json` names one release: the suite name, the suite version, the date of the suite's dated changelog heading and every plugin by its Obsidian ID with the version it ships.

```json
{ "name": "Orbit Collab", "version": "0.0.5", "date": "2026-10-27",
  "plugins": { "orbit-identity": "0.0.5", "orbit-board": "0.0.5", "orbit-decisions": "0.0.5", "orbit-comments": "0.0.4",
    "orbit-notify": "0.0.4", "orbit-sync": "0.0.4", "orbit-split-explorer": "0.0.6", "orbit-diagrams": "0.0.2" } }
```

To prepare a suite release:

1. Raise the version of each plugin whose shipped files changed, and give both of its changelogs the dated section that points to the suite release.
2. Raise Identity to the new suite version and set `BUILD` to the release date.
3. Set the suite version and date in `suite.json` and `package.json`, list every plugin's version, and turn the suite changelog's `## Unreleased` into the dated section: move the newest build's items into the grouped sections and remove the build table's row of the build in preparation.
4. Rebuild with `node Obsidian/orbit-collab-core/build.mjs`, commit, and run the release checks.

`scripts/release-policy.mjs` enforces these rules. Its result includes a `suite` object (name, version, date, build and plugin versions). Copy it into the release notes and the TeamHub records: the release record `orbit-collab-v<suite version>.json` in the store's release folder, `collaboration/records/releases/` in store layout 2 (TeamHub) or `Agent/collaboration/releases/` in layout 1 (`version`, `build`, `plugins`, title `Orbit in Obsidian Team <suite version>`), and the `suite` entry of `Tools/obsidian/collaboration-plugins.json` (`tools/obsidian/` before TeamHub's 2026-11-09 restructure).

## Changelogs

Every tool keeps `CHANGELOG.md` and `CHANGELOG.zh-CN.md` beside its package, with the same structure in both languages, newest first, and `## Unreleased` at the top for the changes since the last release. The release policy reads only these two files, and a dated heading is exactly `## <version> — <YYYY-MM-DD>`.

- **One place per change.** Orbit in Obsidian Team records every change once, in the suite changelog (`Obsidian/orbit-collab-core/CHANGELOG.md`), with the plugin it concerns in bold where a section mixes plugins (`**Suite**` for what the plugins share). A plugin's changelog names only the plugin's own versions: its dated section says which suite release carried it and links to that release's entry in the suite changelog. Orbit in Obsidian Personal keeps the same structure in `Obsidian/orbit-personal/`.
- **One entry per version.** An entry opens with one paragraph and groups its changes by what members see: Major changes, New features, Improvements, Fixes, Process, and For developers and agents (重大更新, 新功能, 改进, 问题修复, 流程与规范, 面向开发者与 Agent). Each item is one sentence in the present tense about what members see, keeps the numbers a member can check, and names commit hashes and pull request numbers only under For developers and agents.
- **Development builds.** A version built in development builds lists them in a table (build, date, published pre-release, what it brought) and marks each item with the builds that brought it, such as `(dev.6, dev.12)`. The current round's items have their own section, `Development build <version>-dev.<N> (in preparation)`, until the next round starts; then they move into the grouped sections. A later fix of an earlier build's regression is folded into the item it belongs to instead of standing as a fix of its own.
- **Records that earlier builds cannot read.** A build normally reads what a later build wrote. A build that writes records which earlier builds cannot read needs the maintainer's decision, and its first item under Major changes says so and what members must do, as 0.1.0-dev.18 does for comments; the entry's opening paragraph promises nothing more.
- **Version lines.** When a version line ends, as 0.0.x did when the 0.1.0 builds began, its sections move unchanged into `CHANGELOG-<line>.md` and `CHANGELOG-<line>.zh-CN.md` beside the changelog (for example `CHANGELOG-0.0.md`), which link to the current changelog and from it, so that `CHANGELOG.md` holds only the current line.

## Release checks

From the repository root, after committing the candidate:

```sh
node --test scripts/release-policy.test.mjs
node scripts/release-policy.mjs --base origin/main --head HEAD --branch rich-markdown
cd Pi/rich-markdown
npm ci --ignore-scripts --legacy-peer-deps
npm run check && npm test
```

Use the appropriate branch/test commands for other tools. Orbit in Obsidian Personal uses `npm run check` in `Obsidian/orbit-personal` (syntax, every bundle, no process module, no banned wording); its GitHub Release attaches one archive with the built plugins and the installer. The Team edition of Orbit in Obsidian uses `pnpm --dir Obsidian/orbit-collab-core test` (which runs `build.mjs --check`), `node --test Obsidian/orbit-notify/test/*.test.cjs`, `cd Obsidian/orbit-sync && npm test`, `cd Obsidian/split-explorer && npm test`, `cd Obsidian/diagrams && npm test` and `cd Obsidian/tweet-card && npm test`; its GitHub Release attaches every file that `node Obsidian/installer/package-release.mjs --out <folder outside the repository> --label <version>` writes: each plugin's built files as `<id>-<version>.zip`, the one-step installers (`install.sh`, `install.ps1`, `Install-Orbit.command`, `Install-Orbit.cmd`) and their bundles `orbit-installer-macos-linux.zip` and `orbit-installer-windows.zip`, and `SHA256SUMS`, which the installers check before they write anything. Translator's complete local check is `npm run test:all`; it may skip host integrations that are unavailable. Pi Metrics uses `npm test` and `npm run typecheck` in `Pi/pi-metrics`; the latter requires Pi and a TypeScript compiler (see its README). Pi Antigravity uses `npm ci --ignore-scripts --legacy-peer-deps`, `npm run typecheck`, `npm test` and `npm audit --omit=dev` in `Pi/pi-antigravity`. Rich Markdown uses `npm ci --ignore-scripts --legacy-peer-deps`, `npm run check`, `npm test` and `npm audit --omit=dev` in `Pi/rich-markdown` on macOS/Linux using the selected Pi SDK's own TUI (select Pi 1.5.0 and available older regression hosts with `PI_SDK_PATH`); missing SDK/Translator fixtures fail rather than skip. Report unavailable regression hosts as unverified. Support is determined by runtime API/ownership checks, not version numbers. Report skips and untested phone/host behavior honestly; do not call paid models for release checks.

The policy rejects mixed-tool releases, unknown tool paths/branches, unchanged/downgraded/skipped-patch/prerelease versions, inconsistent manifests and missing bilingual dated release notes. It compares changed paths from the merge base but versions against current main, so an independent release does not pick up another branch's changes or reuse a stale version.

There is no CI. GitHub Actions is disabled for the Orbit-Labs-AI organization (since 2026-10-09), so nothing is checked, tagged or published automatically. These local checks are the release evidence: list the commands and their results in the release PR. The `Tool release checks` workflow is kept only for checks, in case Actions is re-enabled; it never tags or publishes.

### Explicit milestone approval

After the user explicitly approves a particular minor/major milestone, record that authorization on its PR with a comment from `yhyfhgs` whose entire body is, for example:

```text
Approve milestone: translator-v0.7.0
```

Before merging, and again before tagging, the publishing agent reads the PR comments through GitHub's API and accepts only a comment from that account whose body is exactly the target. A comment alone publishes nothing. The approval must exist before merging and must not be edited after the merge. It authorizes no other tool or version. **Agents must never generate this approval on their own initiative or manufacture it to make a check pass.** A shared GitHub login cannot cryptographically distinguish a human from an agent using the same credentials; the explicit user instruction remains mandatory.

Once that comment is confirmed, pass it to the validator as `MILESTONE_APPROVALS='["translator-v0.7.0"]'`. The variable is not evidence of user approval and cannot authorize a release on its own; without the comment, use it only for an authorized local dry run. Routine patch releases leave it unset.

### Enforcement limits

At setup, GitHub returned HTTP 403 for rulesets because this private repository's plan does not support them, and GitHub Actions is now disabled. These are therefore repository instructions and local checks, not an unbypassable server-side ban on direct pushes, manual tags or administrator overrides. No visibility/plan change was made. When available, require PRs for main and restrict release tag creation. Do not claim protections are enabled until verified.

Do not merge a release whose local checks fail. Distinguish an environment problem from a test failure, and record the actual evidence in the PR. Never bypass a failing policy or a missing milestone approval, rewrite a tag, force-push main or merge another tool's PR to unblock publication.

## Publishing a release by hand

Once the release PR is merged, the agent that merged it creates the tag and the GitHub Release by hand; npm or Obsidian registry publication still needs its own explicit approval. Never tag unfinished development commits or publish a version before its PR merges; the one exception is a [development build published as a pre-release](#development-builds-as-pre-releases).

1. Merge the release PR with a merge commit, not squash or rebase.
2. Confirm that `main` received exactly that merge, then validate it against its first parent. The validator prints the tag:

   ```sh
   git fetch origin
   MERGE=$(gh pr view <number> --json mergeCommit --jq .mergeCommit.oid)
   git merge-base --is-ancestor "$MERGE" origin/main
   git rev-list --parents -n 1 "$MERGE"   # the commit and exactly two parents
   node scripts/release-policy.mjs --base "$MERGE^1" --head "$MERGE" --branch translator
   ```

3. Tag the merge commit, with the release title as the tag message, and push only that tag:

   ```sh
   git tag -a translator-v0.6.3 "$MERGE" -m "Translator 0.6.3"
   git push origin refs/tags/translator-v0.6.3
   ```

4. Write the [release notes](#release-notes) to a file outside the repository (`$NOTES`) and publish them. When backfilling a release for an older tag, add `--latest=false`.

   ```sh
   gh release create translator-v0.6.3 --verify-tag --title "Translator 0.6.3" --notes-file "$NOTES"
   ```

5. Merge released `origin/main` back into the tool branch.

Existing tags are never moved, deleted or recreated. To correct a published release, edit its title or notes on GitHub; the tag stays.

### Development builds as pre-releases

A tool that builds toward a milestone publishes its development builds to its users without a release (Orbit in Obsidian Team toward 0.1.0: the builds `0.1.0-dev.N` that TeamHub installs). When `yhyfhgs` asks for it, such a build is also published on GitHub as a **pre-release**. It is not a version release:

- **No version changes and no PR to `main`.** `main` holds only version releases. The release policy validator is not run for a development build: it validates version releases to `main`, and it rejects prerelease versions and unchanged versions on purpose.
- **Tag** the exact commit of the tool branch whose build was installed, not a later one: `<tool>-v<milestone>-dev.<N>`, for example `orbit-collab-v0.1.0-dev.6`, annotated, with the title as its message. Push only that tag. Like every tag, it is never moved, deleted or recreated.
- **Publish** with `gh release create <tag> --verify-tag --prerelease --latest=false`, title `<Tool> <milestone>-dev.<N>`. The newest version release stays the repository's latest release.
- **Files.** For Orbit in Obsidian Team, attach one archive per plugin, built from the tagged commit: `<plugin ID>-<milestone>-dev.<N>.zip` with a folder named after the plugin ID that holds `main.js`, `manifest.json` and `styles.css`. The plugin versions inside stay those of the last release, so the build's label is in the file name; Identity's `BUILD` names the build.
- **Notes** follow [Release notes](#release-notes). Say in the first lines that it is a development build and which version is the last release. Under Verification, name the branch and the commit instead of a release PR, and say that the validator was not run.
- The milestone itself still needs [its approval](#explicit-milestone-approval) and a version-release PR. A development pre-release authorizes nothing of that.

### Release notes

The publishing agent writes the title and notes itself, from the dated changelog sections and the PR record; do not paste the changelog unedited.

- **Title:** `<Tool> <version>`, for example `Translator 0.6.3`, `Tweet Card 0.0.3` or `Rich Markdown 0.0.11`; for the suite, `Orbit in Obsidian Team <suite version>`. The tag message is the same text. Suite notes list every plugin's version after the first sentence and mark the plugins that changed.
- **Body**, in this order:
  1. One sentence on what the release means for users.
  2. The changes, under the changelog's headings (`### Highlights`, `### Added`, `### Changed`, `### Fixed`, `### Notes`) and rewritten for readers. Add `### Upgrading from <previous version>` when users must act.
  3. `### Verification`: the release PR and merge commit, each local check with its result, anything skipped, and behavior that still needs a person to check. Never describe local checks as CI.
  4. `## 简体中文`, with the same content and headings in Simplified Chinese (`### 亮点`, `### 新增`, `### 变更`, `### 修复`, `### 说明`, `### 从 <上一版本> 升级`, `### 验证`).
- State only what the changelogs and the PR record support; do not invent features, numbers or checks.

## Extracted repositories

- **WeChat Gateway** (`Gateways/wechat-gateway`, branch `wechat-gateway`) was extracted on 2026-11-20 into its own standalone repository, `Orbit-Labs-AI/Orbit-Durable`. Historical tags `wechat-gateway-v0.2.1` through `wechat-gateway-v0.2.10` remain immutable in Git history.
