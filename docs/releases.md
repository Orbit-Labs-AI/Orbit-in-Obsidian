---
added: 2026-10-09
updated: 2026-12-23
---

# Releases of Orbit in Obsidian

English | [简体中文](releases.zh-CN.md)

For maintainers and their agents: how versions are numbered, what a changelog holds, and how a release is checked and published.

## Branches and ownership of changes

| Edition | Branch | Folders | Versions and tag |
| --- | --- | --- | --- |
| Team edition, released as Orbit in Obsidian Team | `orbit-collab` | `Obsidian/orbit-core` (shared by both editions), `Obsidian/orbit-collab-core`, the 10 plugins that its `plugins.mjs` lists, the test kit `Obsidian/orbit-testkit`, and the installers `Obsidian/install.sh` and `Obsidian/installer/` | One version for the suite and one for each plugin ([rules](#orbit-collab-versions)); `orbit-collab-v<suite version>` |
| Personal edition, released as Orbit Personal | `orbit-personal` | `Obsidian/orbit-personal` | One version; `orbit-personal-v<version>` |

`main` is the default branch and holds released versions only. Commit small, complete improvements to the edition's line often; a topic branch starts from the line and merges back into it. What members see goes into the edition's changelog, under `## Unreleased` ([Changelogs](#changelogs)). When the line is ready, open a version-release pull request from it to `main` and merge it with a merge commit. After publication, merge the released `main` back into the line. Change an edition's folders only on its own line: a release never mixes the work of both.

`Obsidian/orbit-core/` is the same on both lines and comes from `orbit-collab`. On `orbit-personal`, `node scripts/sync-orbit-core.mjs --from orbit-collab` takes it over, and with `--check` the script changes nothing and fails when the two differ. The Personal edition keeps its own storage and product rules.

Both lines release into `main`, so a release of the other edition can have changed it. Before you prepare a release, merge `origin/main` into the line. The two copies of the shared core then conflict; keep the line's own:

```sh
git merge --no-commit --no-ff origin/main
git restore --source=HEAD --staged --worktree -- Obsidian/orbit-core
```

Resolve what is left so that each edition's files, and its entry in `TOOLS` (`scripts/release-policy.mjs`), come from its own line. Then commit the merge.

## Version policy

A routine release raises the last number by exactly 1. New features, many commits or elapsed time never justify more. Only `yhyfhgs` can authorize a release that raises the middle or the first number, for exactly one edition and version ([Explicit milestone approval](#explicit-milestone-approval)). When changes are incompatible, wait for that decision instead of hiding them in a patch.

The Personal edition has one version. `package.json`, `suite.json` and the `manifest.json` of each of its 8 plugins hold it, and a release raises these 10 files together. The Team edition has several versions; the next section has the rules.

In both changelogs, `## Unreleased` becomes the dated section of the release, and older sections stay. A release never changes a version of the other edition. Nothing is published to npm or to Obsidian's community plugins; that would need an approval of its own.

## `orbit-collab` versions

- The suite version stands in `Obsidian/orbit-collab-core/suite.json` and in the `package.json` beside it. A routine release raises it by 1 patch.
- Orbit Identity carries the suite version. Its constant `BUILD` (`Obsidian/orbit-identity/src/plugin.js`) is the release date as `YYYY.MM.DD`. Together they name the build, `<suite version>+<YYYY.MM.DD>`. Every bundle contains it, and every device writes it into its device record in the team's store.
- The other 9 plugins have versions of their own, each in its `package.json` and `manifest.json`. Because every bundle contains the build, every suite release changes every plugin: each takes the next patch after its version on `main`. A plugin that is not on `main` yet takes the patch after its baseline in `TOOLS` (`scripts/release-policy.mjs`).
- `suite.json` describes one release: the name of the suite, its version, its date, and every plugin ID with its version.

To prepare a suite release:

1. Write the suite version into `suite.json`, the `package.json` beside it, and the `package.json` and `manifest.json` of Orbit Identity. Write the release date into `suite.json` and `BUILD`.
2. Raise the version of each other plugin in its `package.json` and `manifest.json`.
3. Write the changelogs. In the suite's, turn `## Unreleased` into the dated section, move the items of the newest development build into their groups, and remove the table row of a build that is still in preparation. In each plugin's, add a dated section that names the suite release and links to its entry in the suite changelog.
4. Run `node Obsidian/orbit-collab-core/build.mjs --sync-suite`. It copies the plugin versions into `suite.json` and builds every plugin.
5. Commit, then run the [release checks](#release-checks).

The validator, `scripts/release-policy.mjs`, prints a `suite` object with the name, version, date, build and plugin versions. Copy it into the release notes. A team that runs the suite also copies it into its own vault: into the release record, from which Orbit Notify tells every member about the update, and into the team's list of plugin builds, by which Orbit Sync decides whether to trust a build.

## Changelogs

The suite, each of its plugins and the Personal edition keep `CHANGELOG.md` and `CHANGELOG.zh-CN.md` beside their `package.json`, with the same structure in both languages and the newest version first. `## Unreleased` at the top holds the changes since the last release. The heading of a release is `## <version> — <YYYY-MM-DD>`; the validator looks for it in both files.

- Record a change once. In the Team edition, that is in the suite changelog (`Obsidian/orbit-collab-core/CHANGELOG.md`), and the item starts with the name of the plugin in bold, or with `**Suite**` for what the plugins share. A plugin's own changelog holds only its versions: each dated section names the suite release that carried it and links to that release's entry in the suite changelog.
- Write an entry in English, then translate it completely into Chinese in the same commit: the same sections and items in the same order, with the same numbers ([policy](../CONTRIBUTING.md#language-and-documentation-policy)).
- A version's entry opens with one paragraph and groups its changes. The groups of the Team edition are Major changes, New features, Improvements, Fixes, Process, and For developers and agents (重大更新、新功能、改进、问题修复、流程与规范、面向开发者与 Agent); those of the Personal edition are Highlights, Added, Changed, Fixed and Notes (亮点、新增、变更、修复、说明).
- An item is one sentence in the present tense about what members see, with the numbers that a member can check. Commit hashes and pull request numbers stand only under For developers and agents.
- A version that grows in development builds lists them in a table: build, date, published pre-release, and what it brought. Each item names the builds that brought it, such as `(dev.<N>)`. The newest build has its own section, `### Development build <version>-dev.<N> (in preparation)`, in Chinese `### 开发版 <version>-dev.<N>（准备中）`; once the build is out, its date stands in the brackets. When the next round starts, its items move into the groups. When a later build repairs what an earlier one broke, the repair goes into the item it belongs to, not into an item of its own.
- When a version line ends, its sections move unchanged into `CHANGELOG-<line>.md` and `CHANGELOG-<line>.zh-CN.md` beside the changelog, for example `CHANGELOG-0.0.md`. The old and the current file link to each other, and `CHANGELOG.md` holds only the current line.

## Release checks

After committing the release, run from the repository root:

```sh
node --test scripts/release-policy.test.mjs
node scripts/release-policy.mjs --base origin/main --head HEAD --branch orbit-collab
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
```

For the Personal edition, use `--branch orbit-personal`, and run `npm run check` and `npm test` in `Obsidian/orbit-personal` instead of the last two commands.

The validator takes the files that changed since the last commit the line shares with `main`, and the old versions from `main` as it is now. It refuses:

- files of both editions, a file that belongs to neither, and a branch that is not the edition's own;
- a version that is unchanged, lower, a pre-release or more than 1 patch higher, unless it is an approved milestone;
- manifests that disagree, and a `suite.json` whose name, date or plugin list is wrong;
- a plugin whose `main.js`, `styles.css` or `manifest.json` changed while its version did not, or the other way round;
- a changelog that lacks a dated section for the version in either language, or in which that section is empty.

There is no CI: GitHub Actions is off, so nothing is checked, tagged or published automatically. The local checks are the release evidence: list the commands and their results in the release pull request, which is written in English first and then completely in Chinese, like every pull request.

### Explicit milestone approval

A release that raises the middle or the first number needs a comment from `yhyfhgs` on its pull request. The whole comment is this line, with the tag of the release:

```text
Approve milestone: orbit-personal-v<version>
```

The comment authorizes this one edition and version, and it publishes nothing by itself. It must be there before the merge and must not be edited after it. Before merging, and again before tagging, the publishing agent reads the comments of the pull request through GitHub's API and accepts only one from that account with exactly this text.

Agents must never write this approval on their own initiative, nor to make a check pass. A shared GitHub login cannot show whether a person or an agent wrote the comment, so the maintainer's explicit instruction remains necessary.

When the comment is confirmed, pass its tag to the validator: `MILESTONE_APPROVALS='["orbit-personal-v<version>"]'`. The variable is no evidence of an approval; without the comment, use it only for a local trial that the maintainer has authorized. A routine release leaves it unset.

### Enforcement limits

These rules are instructions and local checks. Do not count on GitHub to stop a direct push to `main`, a tag made by hand or an administrator, and do not claim that a protection is on before you have checked it.

Do not merge a release whose local checks fail. Distinguish a problem of the environment from a failing test, and record what really happened in the pull request. Never bypass a failing check or a missing approval, rewrite a tag, force-push `main` or merge a pull request of the other edition to unblock a release.

## Publishing a release by hand

The agent that merged the release pull request creates the tag and the GitHub Release. Never tag unfinished commits or publish a version before its pull request is merged; the one exception is a [development build published as a pre-release](#development-builds-as-pre-releases).

1. Merge the release pull request with a merge commit, not with squash or rebase.
2. Confirm that `main` received exactly that merge, then validate it against its first parent. The validator prints the tag:

   ```sh
   git fetch origin
   MERGE=$(gh pr view <number> --json mergeCommit --jq .mergeCommit.oid)
   git merge-base --is-ancestor "$MERGE" origin/main
   git rev-list --parents -n 1 "$MERGE"   # the commit and exactly two parents
   node scripts/release-policy.mjs --base "$MERGE^1" --head "$MERGE" --branch orbit-personal
   ```

3. Tag the merge commit, with the release title as the message, and push only that tag:

   ```sh
   TAG="orbit-personal-v<version>"
   TITLE="Orbit Personal <version>"
   git tag -a "$TAG" "$MERGE" -m "$TITLE"
   git push origin "refs/tags/$TAG"
   ```

4. Put the [release files](#release-files) into a folder outside the repository (`$FILES`), and write the [release notes](#release-notes) into a file outside it (`$NOTES`). Then publish; for a tag that is older than the latest release, add `--latest=false`:

   ```sh
   gh release create "$TAG" "$FILES"/* --verify-tag --title "$TITLE" --notes-file "$NOTES"
   ```

5. Merge the released `origin/main` back into the line.

Existing tags are never moved, deleted or recreated. To correct a published release, edit its title or notes on GitHub; the tag stays.

### Release files

A release of the Team edition carries what the one-step installers download. In a checkout of the tagged commit, one command writes all of it into `$FILES`, a new or empty folder:

```sh
node Obsidian/installer/package-release.mjs --out "$FILES"
```

- One archive for each plugin, `<plugin ID>-<suite version>.zip`: a folder named after the plugin ID with `main.js`, `manifest.json` and `styles.css`.
- The installers `install.sh`, `install.ps1`, `Install-Orbit.command` and `Install-Orbit.cmd`, and the same installers packed as `orbit-installer-macos-linux.zip` and `orbit-installer-windows.zip`. Started without an option, the installers of a version release take the newest version release, and those of a development build take that build.
- `SHA256SUMS` with the checksum of every other file. The installers refuse a release without it.

A release of the Personal edition carries one archive, `orbit-personal-<version>.zip`, with the built plugins and their installer; its [development guide](../Obsidian/orbit-personal/docs/development.md#releasing) on `orbit-personal` has the commands.

### Development builds as pre-releases

While a line builds toward a milestone, its users receive development builds without a release. When `yhyfhgs` asks for it, such a build is also published on GitHub, as a pre-release. It is not a version release:

- No version changes, and there is no pull request to `main`. The validator is not run: it refuses pre-release and unchanged versions on purpose.
- The tag stands on the exact commit whose build was installed, not on a later one: `orbit-collab-v<milestone>-dev.<N>`, annotated, with the title as its message. Push only that tag. Like every tag, it is never moved, deleted or recreated.
- The title is `Orbit in Obsidian Team <milestone>-dev.<N>`. Publish with `--prerelease --latest=false`, so that the newest version release stays the latest release.
- Make the [release files](#release-files) with `--label <milestone>-dev.<N>`, exactly as in the tag, because the installers inside look for that tag. The plugins inside keep the versions of the last release; the file names and Identity's `BUILD` name the development build.
- The first lines of the [notes](#release-notes) say that it is a development build and which version is the last release. Under Verification, name the branch and the commit instead of a pull request, and say that the validator was not run.
- The milestone itself still needs [its approval](#explicit-milestone-approval) and a version-release pull request.

### Release notes

The publishing agent writes the title and the notes itself, from the dated sections of the changelogs and the pull request; it does not paste the changelog unedited. The title is `Orbit in Obsidian Team <suite version>` or `Orbit Personal <version>`, the same text as the tag message. The notes have, in this order:

1. One sentence on what the release means for users. The notes of the Team edition then list the version of every plugin.
2. The changes, under the groups of the edition's changelog and rewritten for readers. Add `### Upgrading from <previous version>` when users must act.
3. `### Verification`: the release pull request and its merge commit, each local check with its result, anything skipped, and what a person still has to check. Never describe local checks as CI.
4. `## 简体中文`: the complete translation of the parts above, with the same points, numbers and links under the Chinese headings (`### 从 <上一版本> 升级`, `### 验证`).

State only what the changelogs and the pull request support; do not invent features, numbers or checks.

## Older builds

Both editions used to be developed in `Orbit-Labs-AI/Orbit-Tools`. The releases up to `orbit-collab-v0.0.9` and `orbit-personal-v0.0.8` and the pre-releases up to `orbit-collab-v0.1.0-dev.17` are on [its releases page](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases). Their tags and commits are in this repository too, with the same hashes. A pull request number in a commit message from that time belongs to that repository: open `https://github.com/Orbit-Labs-AI/Orbit-Tools/pull/<number>`.
