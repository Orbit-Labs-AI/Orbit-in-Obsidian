---
added: 2026-10-09
updated: 2026-12-30
---

# Releases of Orbit in Obsidian

English | [简体中文](releases.zh-CN.md)

Merging a pull request does not publish Orbit. To give testers an internal build, [package and verify it locally](#local-packaging-rules). To publish, first verify the release commit, then the tag and package. A maintainer must publish the reviewed draft.

## Branches and tags

| Release | Tag | Where the tag must point |
| --- | --- | --- |
| Development pre-release | `orbit-v0.1.<N>-dev.<M>` | A commit on the first-parent history of `origin/next` |
| Stable release | `orbit-v0.1.<N>` | A two-parent merge commit on the first-parent history of `origin/main` |

Merge feature and fix pull requests into `next`. Merge only stable release pull requests into `main`. Use merge commits, never squash, rebase, or fast-forward a stable release. Never move, delete, or recreate a published tag.

## Version policy

`Obsidian/orbit/manifest.json` holds the plugin ID `orbit`, display name, version, and minimum Obsidian version (`1.15.0`). The [version validator](../Obsidian/orbit/scripts/release.ts) accepts:

- `0.1.<N>`, where `N` is `0` or a positive integer, for example `0.1.0`;
- `0.1.<N>-dev.<M>`, where `M` is a positive integer starting at `1`, for example `0.1.0-dev.24`.

It rejects `0.2.0`, `0.1.0-rc.1`, `0.1.0-beta.1`, and `0.1.0-dev.0`. A routine stable release increases the last number by `1`. To change the first or middle number, obtain `@yhyfhgs`'s written approval for that exact version on the release pull request and update `orbitVersion`.

The [release policy](../scripts/release-policy.mjs) requires a version higher than the highest merged `orbit-v*` tag or the baseline `orbit-collab-v0.1.0-dev.23`, whichever is higher. A stable version sorts above every `-dev.<M>` build of the same patch.

Publishing to npm or the Obsidian community directory needs separate maintainer approval. Only a direct build (`--distribution=direct`) can use `--usage`. Before a directory submission, check the [name, usage reporting, and other public-release requirements](../GOVERNANCE.md#pre-public-release-gates).

## Changelogs

Keep [CHANGELOG.md](../CHANGELOG.md) and [CHANGELOG.zh-CN.md](../CHANGELOG.zh-CN.md) in sync, newest first, following Keep a Changelog.

- Add `## Unreleased` above the latest version when the first change for a later build lands on `next`. Record each visible change once, from the user's perspective. Group entries under Added, Changed, Fixed, Removed, or Known limitations. Link earlier release lines rather than copying them.
- In the release pull request, move only the entries that ship to `## [<version>] — <YYYY-MM-DD>`. Keep the brackets, matching dates, and nonempty text in both files. `orbitHeading` also accepts a hyphen in place of the em dash.
- Write the release notes in `docs/release-notes/<version>.md` and `docs/release-notes/<version>.zh-CN.md`. See the [0.1.0-dev.24 notes](release-notes/0.1.0-dev.24.md).

On 2026-12-30 both files began with `## [0.1.0-dev.24] — 2026-12-30` and had no Unreleased section. No `orbit-v*` tag existed at that check. A date in the changelog does not establish that a build has shipped.

## Release checks

Before tagging, run the [static checks](contributing-checks.md#verification-commands) from `npm run typecheck` through `npm run check:notices` on the exact release commit. From the repository root, finish with:

```sh
npm run --silent check:public -- --json
node Obsidian/orbit/scripts/docs.ts --check --release
node --test scripts/release-draft.test.mjs scripts/public-readiness.test.mjs scripts/provenance-guard.test.mjs scripts/release-policy.test.mjs
git diff --check
```

Save the JSON output from the first command. It checks the adapted-file ledger `docs/provenance.md` by default, forbidden references, lockfile licenses, community and direct bundles, and local rulesets. It does not enable remote protection.

The `--release` check also compares the generated reference against declarations. If stale, run `npm run docs:reference` and `npm run docs`. If bundled dependencies or `package-lock.json` changed, use `npm run notices` to update `Obsidian/orbit/THIRD_PARTY_NOTICES.txt` and the root `THIRD_PARTY_NOTICES.md` pair. Commit corrections and verify the new commit.

On the release pull request, record commands, outcomes, the ledger result, [approvals for protected changes](../GOVERNANCE.md#protected-and-high-risk-changes), and platforms not verified. Name the package used for each device test. Required hosted CI and cross-platform jobs must actually pass on this commit. A skipped job does not count.

## Local packaging rules

Use the tag for the version in the manifest. For local testing the tag name is enough; the package check does not verify Git history. Choose fresh directories outside any Git worktree. The output directory must be empty or absent. The packager creates files exclusively and refuses to overwrite them.

```sh
TAG="orbit-v0.1.0-dev.24"
VERSION="${TAG#orbit-v}"
BUILD_DIR="$(mktemp -d)"
RELEASE_DIR="$(mktemp -d)/out"
npm run build -- --out "$BUILD_DIR" &&
node Obsidian/installer/package-release.mjs --edition orbit --label "$VERSION" --from "$BUILD_DIR" --out "$RELEASE_DIR" &&
node scripts/release-draft.mjs files "$TAG" "$RELEASE_DIR"
```

The default build omits the usage sender. Inspect the output at `$RELEASE_DIR` before sharing it with testers. Remove temporary directories when you finish.

### What the package check verifies

The [draft verifier](../scripts/release-draft.mjs) requires exactly these nonempty, regular files on every platform. No links, missing files, or extra files are allowed.

| Contents | Files |
| --- | --- |
| Plugin and archive | `main.js`, `manifest.json`, `styles.css`, `orbit-<version>.zip` |
| Launchers | `install.sh`, `install.ps1`, `Install-Orbit.command`, `Install-Orbit.cmd` |
| Offline installer and notices | `orbit-installer.zip`, `THIRD_PARTY_NOTICES.txt` |
| Metadata and checksums | `release.json`, `SHA256SUMS` |

- Each checksum line names one file other than the checksum list itself: 64 lowercase SHA-256 hex digits, two spaces, then the bare filename. Names and hashes must match the directory exactly.
- The descriptor must match schema `1` exactly: plugin ID, name, version, tag, `minAppVersion` from the manifest, `prerelease` based on the version suffix, archive name, and `size` and `sha256` for the listed plugin files and assets. Extra keys fail verification.
- Both archives are rebuilt in memory and compared byte for byte. The plugin archive contains the three build files. The offline installer contains the plugin archive, offline launchers, notices, descriptor, and checksums. The Windows launcher calls PowerShell; the macOS launcher calls the shell script. The command and shell scripts retain Unix execute permissions.

## Publishing a release by hand

### Verify the tag before pushing

Check out the reviewed commit in a clean worktree. Set `COMMIT` to its full 40-character SHA and `TAG` to the approved tag. Fetch the remote branches and tags, confirm that the checkout matches, and create an annotated tag locally.

```sh
git fetch origin --tags &&
test "$(git rev-parse HEAD)" = "$COMMIT" &&
git tag -a "$TAG" "$COMMIT" -m "Orbit in Obsidian ${TAG#orbit-v}" &&
node scripts/release-draft.mjs source "$TAG"
```

Stop if any command fails. The source check compares the tag with `HEAD`, verifies its branch and parents, checks the manifest ID, name, and version against the release, and validates version order and both dated changelogs. Legacy `suite.json` manifests must be unchanged since the previous baseline.

### GitHub draft workflow

On a private repository the [workflow](../.github/workflows/draft-release.yml) deliberately fails after package verification. Read the failed step before diagnosing a packaging problem. At `Require GitHub artifact attestations` it exits with status `1`; nothing uploads and no draft is created. Use local packaging for private tests. Never attach an unverified build to a public release.

For a public release, confirm that the workflow exists on the default branch (`main`) and the target tag. Its only trigger is manual `workflow_dispatch` in `Orbit-Labs-AI/Orbit-in-Obsidian` with a tag as `GITHUB_REF_NAME`. The workflow creates no tags. With approval, push only the verified tag and dispatch the workflow:

```sh
git push origin "refs/tags/$TAG" &&
gh workflow run draft-release.yml --ref "$TAG"
```

The read-only `build` job runs on `ubuntu-latest` with Node.js 26:

1. Verify the tag and source before installing dependencies.
2. Run `npm ci --ignore-scripts --no-audit --no-fund`, then the public-readiness, notices, type, boundary, registry, craft, and build-output checks.
3. Build in a temporary directory, package with `package-release.mjs --edition orbit`, verify the files, and upload the artifact on a public repository.

The `draft` job has `contents: write`, `id-token: write`, and `attestations: write` permissions. It:

1. downloads the artifact with `digest-mismatch: error` and checks that the tag still resolves to `$GITHUB_SHA`;
2. runs `actions/attest` on `release/*` without a storage record and checks the tag again;
3. runs `gh release create` with `--draft`, `--verify-tag`, and `--latest=false`, adding `--prerelease` for `-dev.` tags. The title is the tag; the bilingual text is a placeholder.

### Publish the reviewed draft

1. Inspect the verified artifact. Check each file, including `orbit-installer.zip`, against the same release's `SHA256SUMS` before handing it to testers. For public attestations use `gh attestation verify` against `Orbit-Labs-AI/Orbit-in-Obsidian`.
2. Attach all listed files and the checksum list itself. Replace the placeholder with the complete reviewed English release notes followed by the complete Simplified Chinese notes. Mark development builds as pre-releases, never as the latest stable release. Publish only with approval.
3. After a stable release, merge `main` back into `next`. If a release is broken, get maintainer approval to withdraw it or mark it accordingly, then release a higher version. Leave the original tag intact.

## Older builds

Before `0.1.0-dev.24`, Orbit shipped on two separate branches. Keep them, their plugin folders, and changelogs for migration readers, history, and legacy policy tests. Shared files such as `AGENTS.md` can accompany a legacy release, but governance changes alone cannot trigger one.

- The [Team suite](../Obsidian/orbit-collab-core/CHANGELOG.md) on `orbit-collab` ended with the GitHub pre-release `orbit-collab-v0.1.0-dev.23` on 2026-12-23. Its 10 plugins were `orbit-identity`, `orbit-board`, `orbit-decisions`, `orbit-comments`, `orbit-notify`, `orbit-sync`, `orbit-projects`, `orbit-tweet-card`, `orbit-split-explorer`, and `orbit-diagrams`. The archive records the earlier `Orbit-Labs-AI/Orbit-Tools` history in `docs/archive/repository-history.md`.
- The Personal line on `orbit-personal` ended with `orbit-personal-v0.0.12` on 2026-12-23. Its 8 plugins were `orbit-personal`, `orbit-board`, `orbit-notify`, `orbit-split-explorer`, `orbit-diagrams`, `orbit-pdf`, `orbit-projects`, and `orbit-tweet-card`. The local `Obsidian/orbit-personal/CHANGELOG.md` stops at `0.0.8`; see the [branch changelog](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/CHANGELOG.md) for `0.0.12`.
- The experimental `orbit-team-v0.2.0-dev.1` tag (2026-12-13) is historical only. It is not a baseline for `orbit-v` releases.

### orbit-collab versions

`Obsidian/orbit-collab-core/suite.json` tracked the Team suite version. Each plugin had a version in `package.json` and `manifest.json`; `orbit-identity` also carried the suite version and build date. Those versions are frozen.

### The day of the update

The old suite coordinated updates through release records and trusted build lists. For Orbit, verify the checksums and follow [Update and migrate](update.md). Coordinate team format upgrades on one day using the [team update checklist](maintainers.md#updates-and-version-coordination).
