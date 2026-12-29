---
added: 2026-10-09
updated: 2026-12-29
---

# Releases of Orbit in Obsidian

English | [简体中文](releases.zh-CN.md)

For maintainers and their agents: how versions are numbered, what a changelog holds, and how a release is checked and published.

## Branches and ownership of changes

| Edition | Branch | Folders | Versions and tag |
| --- | --- | --- | --- |
| Team edition, released as Orbit in Obsidian Team | `orbit-collab` | `Obsidian/orbit-core` and its test kit `Obsidian/orbit-testkit` (both shared by both editions), `Obsidian/orbit-collab-core`, the 10 plugins that its `plugins.mjs` lists, and the installers `Obsidian/install.sh` and `Obsidian/installer/` | One version for the suite and one for each plugin ([rules](#orbit-collab-versions)); `orbit-collab-v<suite version>` |
| Personal edition, released as Orbit Personal | `orbit-personal` | `Obsidian/orbit-personal` | One version; `orbit-personal-v<version>` |

`main` is the default branch and holds released versions only. Commit small, complete improvements to the edition's line often; a topic branch starts from the line and merges back into it. What members see goes into the edition's changelog, under `## Unreleased` ([Changelogs](#changelogs)). When the line is ready, open a version-release pull request from it to `main` and merge it with a merge commit. After publication, merge the released `main` back into the line. Change an edition's folders only on its own line, or on `next` for the unified plugin: a release never mixes the work of both.

`Obsidian/orbit-core/` and `Obsidian/orbit-testkit/`, which the core's tests load, are the same on both lines and come from `orbit-collab`. On `orbit-personal`, `node scripts/sync-orbit-core.mjs --from orbit-collab` takes both over, and with `--check` the script changes nothing and fails when the two differ. The Personal edition keeps its own storage and product rules.

Both lines release into `main`, so a release of the other edition can have changed it. Before you prepare a release, merge `origin/main` into the line. The two copies of the shared core and its test kit then conflict; keep the line's own:

```sh
git merge --no-commit --no-ff origin/main
git restore --source=HEAD --staged --worktree -- Obsidian/orbit-core Obsidian/orbit-testkit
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

[Continuous integration](../CONTRIBUTING.md#checking-a-change-to-next) checks pull requests into `next`. It does not tag or publish a release. Record the separate local release checks and their results in the release pull request, in English first and then completely in Chinese.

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

## Drafts for the unified plugin

The [draft workflow](../.github/workflows/draft-release.yml) runs only when a maintainer dispatches it for an existing tag. It does not run on merges and never creates or moves a tag. The workflow must be on the default branch and the tagged commit. The tag is `orbit-v<version>`, where `<version>` matches the `orbit` manifest. A development tag belongs on the first-parent history of `next`; a stable tag must name a merge on `main`.

A local build checks the plugin ID, name and version format. A draft also needs a version higher than the latest reachable Orbit release. The first unified release uses the last Team development build as its baseline. A stable version follows all its development builds. Keep both legacy suite manifests unchanged and give the version a dated entry with the same date in `Obsidian/orbit-collab-core/CHANGELOG.md` and `Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md`. An entry marked “in preparation” allows local builds but blocks a draft.

After checking the tag locally, run `gh workflow run draft-release.yml --ref "$TAG"`. The read-only builder verifies the tag, installs locked dependencies without install scripts, checks types, boundaries and budgets, builds the plugin into a temporary directory outside the worktree, packages it with `node Obsidian/installer/package-release.mjs --edition orbit --label "$VERSION" --from "$BUILD_DIR" --out "$RELEASE_DIR"`, and verifies the packaged directory with `node scripts/release-draft.mjs files "$TAG" "$RELEASE_DIR"`. Preview the same safeguards locally with `node scripts/release-draft.mjs source "$TAG"` and `node scripts/release-draft.mjs files "$TAG" "$RELEASE_DIR"`. Exactly the packaged release set is accepted: `main.js`, `manifest.json`, `styles.css`, `orbit-<version>.zip`, the four installers (`install.sh`, `install.ps1`, `Install-Orbit.command`, `Install-Orbit.cmd`), both installer archives (`orbit-installer-macos-linux.zip`, `orbit-installer-windows.zip`), `release.json` and `SHA256SUMS`.

[GitHub attestations](https://github.com/actions/attest/tree/v4.2.2#usage) require a public repository or Enterprise Cloud for a private repository. While this repository is private on the free plan the workflow stops after validation, without a draft. Once public, a separate job confirms `refs/tags/$TAG` still points to the same commit before attestation and before creating the draft. Before publishing by hand, inspect each file, verify its provenance with `gh attestation verify main.js --repo Orbit-Labs-AI/Orbit-in-Obsidian` and complete the bilingual release notes.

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

## The day of the update

A team gets a build through its own vault: a maintainer commits the files there, and Orbit Sync brings them to every computer within minutes. This is so for a release and for a development build. On that day every other computer still runs the build from before, and that build judges the new files. What the new build repairs does not help there yet; the order of these steps does.

Begin when the [release checks](#release-checks) pass and the scenario `upgrade` of the [testing guide](../Obsidian/orbit-collab-core/docs/testing.md) has run from the build that the team has now. Below, `<checkout>` is a checkout of the commit that you release, `<branch>` the branch that the vault syncs, and `<release>` your commit from step 2. Whenever Git refuses a pull or a push because both sides have new commits, run `git pull --no-rebase --no-edit` and go on.

1. On all other computers of the maintainers, choose **Sync now**, wait until the status bar shows the time, and quit Obsidian. Leave it closed until step 4. Only maintainers' computers send plugin files. If an old build there takes the new files for wrong ones, it puts its own back, and after a restart it sends them to the whole team.
2. Quit Obsidian on this computer too. In the folder of the vault, fetch the newest state and put the build in:

   ```sh
   git pull --ff-only
   node "<checkout>/Obsidian/orbit-collab-core/install.mjs" . --replace
   ```

   Write the checksums of the new files into the [lists of builds](agent/orbit-collab/contract/team-files.md#builds), and add a [release record](agent/orbit-collab/contract/notifications.md#releases), so that every member's inbox names the version. This loop names the files whose checksum is in no list, so it must print nothing:

   ```sh
   for file in .obsidian/plugins/orbit-*/{main.js,manifest.json,styles.css}; do
     grep -q "$(shasum -a 256 "$file" | cut -c1-64)" Tools/obsidian/*-plugins.json || echo "$file"
   done
   ```

   Put all of it into one commit:

   ```sh
   git add '.obsidian/plugins/orbit-*' 'Tools/obsidian/*-plugins.json' Collaboration/records/releases
   git commit -m "feat(orbit): install <version>"
   git show --stat
   ```

   The commit holds the builds, the lists and the record, and nothing else. Above all, `sync.json` must not change in the same push: the old build may then refuse all new files until Obsidian restarts. If all is as it should be, run `git push`.
3. Start Obsidian here and look at three things. Put right what is wrong before you go on, or [go back](#going-back).
	- The sync status names no plugin under **Team settings**.
	- **Members' Orbit builds** in the settings of Orbit Identity shows the new build for this computer.
	- `git log --stat` shows what this computer has sent by itself since. `Collaboration/catalog.json` is normal. Look into any other change in `Tools/` or `.obsidian/`, because the whole team gets it.
4. On each other computer of a maintainer, run `git pull --ff-only` in the vault while Obsidian is still closed. Then start Obsidian and look as in step 3. Do this also on a computer that you turn on only weeks later.
5. Ask every member to restart Obsidian once, as soon as the inbox names the new version. The guide says [what they see](human/en-US/orbit-collab/updates.md). Without the restart, a plugin that stays in front keeps its old build, and so does Orbit Sync, which loads last.
6. An hour later and on the next day, look whether the team still has your files:

   ```sh
   git fetch
   git diff --stat <release> origin/<branch> -- '.obsidian/plugins/orbit-*' 'Tools/obsidian/*-plugins.json'
   ```

   This must print nothing. If it names files, a maintainer's computer was started before step 4 and has sent its old ones: quit Obsidian there. Here, quit it too, run `git pull --ff-only` and `git checkout <release> -- '.obsidian/plugins/orbit-*' 'Tools/obsidian/*-plugins.json'`, commit and push. Then do step 4 there. Devices that have the new build keep it all the while.

   **Members' Orbit builds** shows which devices are behind. It names the build of Orbit Identity, which loads first. If a device stays behind, restart Obsidian there once more; if that does not help, do step 4 there.

### Going back

Repair a small fault and release the next build instead: going back is one more day like this for everybody. If it has to be:

1. Ask everybody to close the files of the vault that are open in other programs, such as Word, and to choose **Sync now**. Wait until no sync status says **the team's version could not be saved here yet: another program has the file open, or this device cannot create it; Orbit Sync tries again by itself**. An old build may not know that such a file waits. It then sends the old file, and somebody's change is gone.
2. Go through the 6 steps again. In step 2, install nothing: after the pull, run `git revert --no-edit <release>` and push. The old files and their checksums come back together, and the release record goes. For step 6, `<release>` is then this new commit.
3. Where the status bar then says **Sync paused**, run **Resume sync**. Where the sync status says **A stale Git lock stops sync**, because Obsidian was closed while the old build arrived, choose **Remove stale lock**.

What people have written stays. If Orbit Sync no longer works on a computer, the old build does not reach it by itself: do step 4 there. The tag and the GitHub Release stay too; say in the notes that the build was taken back.

## Older builds

Both editions used to be developed in `Orbit-Labs-AI/Orbit-Tools`. The releases up to `orbit-collab-v0.0.9` and `orbit-personal-v0.0.8` and the pre-releases up to `orbit-collab-v0.1.0-dev.17` are on [its releases page](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases). Their tags and commits are in this repository too, with the same hashes. A pull request number in a commit message from that time belongs to that repository: open `https://github.com/Orbit-Labs-AI/Orbit-Tools/pull/<number>`.

Up to 0.1.0-dev.22, Orbit Sync forgets at a restart which plugin files it has put back, refuses the builds that arrive in one push with a changed `sync.json`, and does not know which files of a pull still wait. The steps for [the day of the update](#the-day-of-the-update) avoid all three.
