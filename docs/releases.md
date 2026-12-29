---
added: 2026-10-09
updated: 2026-12-30
---

# Releases of Orbit in Obsidian

English | [简体中文](releases.zh-CN.md)

This guide explains how the single unified plugin, Orbit in Obsidian (`orbit`), is versioned, checked, packaged, and published. It describes the behavior of `scripts/release-draft.mjs`, `scripts/release-policy.mjs`, `Obsidian/installer/package-release.mjs`, and `.github/workflows/draft-release.yml` on branch `next` as checked on 2026-12-30.

## Branches and tags

| Branch | Role | Release tags |
| --- | --- | --- |
| `next` | Integration branch for the unified `orbit` plugin; feature and fix pull requests target it and merge with merge commits | Development pre-release tags `orbit-v0.1.0-dev.<N>` on first-parent history of `origin/next` |
| `main` | Stable released versions only | Stable tags `orbit-v0.1.<N>` on a two-parent merge commit on `main` |

Unified tag names start with `orbit-v`, verified by `releaseVersion` in `scripts/release-draft.mjs`. The tag's version decides its branch line: a version containing `-dev.` belongs to `next`, and a version without `-dev.` belongs to `main`. Nothing publishes automatically on merge. `draft-release.yml` runs only on manual `workflow_dispatch` for an already-existing tag, and never creates, moves, or deletes a tag. Never move, delete, or recreate a published tag.

Historical branches `orbit-collab` and `orbit-personal` are kept for legacy history and their own legacy release tooling; they are not branches for new unified-plugin work.

## Version policy

`Obsidian/orbit/manifest.json` holds the single version of the plugin, alongside its fixed ID `orbit`, display name, and minimum Obsidian version (`1.15.0`). The validator `orbitVersion` in `Obsidian/orbit/scripts/release.ts` accepts only:

- `0.1.<N>` for a stable build, where `N` is `0` or a positive integer (for example `0.1.0`);
- `0.1.<N>-dev.<M>` for a development pre-release, where `M` is a positive integer starting at `1` (for example `0.1.0-dev.24`).

Forms such as `0.2.0`, `0.1.0-rc.1`, `0.1.0-beta.1`, or `0.1.0-dev.0` fail validation today.

Routine stable releases raise only the last number by `1`. Raising the middle or first number requires explicit written approval from `@yhyfhgs` for that exact version on the release pull request (and widening `orbitVersion` if the new format lies outside `0.1.<N>`). For unified releases, `validateOrbitRelease` in `scripts/release-policy.mjs` additionally requires the new version to sort strictly above the highest merged tag among `orbit-v*` and the baseline tag `orbit-collab-v0.1.0-dev.23`. A non-development version of a patch sorts above all `-dev.<M>` builds of that same patch.

Orbit is not published to npm or the Obsidian community plugin directory without separate maintainer approval. A community-directory build must omit usage-reporting code (the default build without `--usage`; `--usage` is accepted only with `--distribution=direct`) and must use a display name approved for that directory, set only in `PRODUCT_NAME` in `Obsidian/orbit/src/kernel/brand.ts`. Directory naming constraints and open pre-public items are listed under [Pre-public release gates](../GOVERNANCE.md#pre-public-release-gates).

## Changelogs

Notable changes to the unified plugin live in root [CHANGELOG.md](../CHANGELOG.md) and [CHANGELOG.zh-CN.md](../CHANGELOG.zh-CN.md), newest first, following Keep a Changelog:

- `## [Unreleased]` collects work merged on `next` that has not entered a tagged build.
- A release section must have the exact heading form `## [<version>] — <YYYY-MM-DD>` (an em dash or hyphen followed by an ISO date is accepted by `orbitHeading`, and brackets around the version are required). Both files must carry the same date for the release and a non-empty body under that heading before the same date is written until the release date is fixed.
- Group entries under Added, Changed, Fixed, Removed, and Known limitations. Write one plain sentence per change from the user's perspective, stating real limits where relevant. Link legacy changelogs under Earlier release lines instead of copying them.
- User-facing release notes for a tagged build live in pairs at `docs/release-notes/<version>.md` and `docs/release-notes/<version>.zh-CN.md`, for example [0.1.0-dev.24 release notes](release-notes/0.1.0-dev.24.md). A GitHub Release body holds the complete English text first and the complete Simplified Chinese below it in the same release, matching repository policy.

On 2026-12-30 both root changelogs already contain `## [0.1.0-dev.24] — 2026-12-30`, while no `orbit-v*` tag or GitHub release exists yet. The date is therefore prepared in source, not evidence that a release was tagged or published. Move remaining unreleased entries into the version section (or keep them under Unreleased only if they are genuinely unreleased) as part of the release pull request.

## Release checks

Before tagging, run these checks from the repository root on the exact release commit:

```sh
npm run typecheck
npm run check:boundaries
npm run check:craft
npm run check:settings
npm run check:look
npm run check:budgets
npm run check:notices
npm run check:docs
npm run check:registry
npm run check:public
node Obsidian/orbit/scripts/docs.ts --check --release
node --test scripts/release-draft.test.mjs scripts/public-readiness.test.mjs scripts/provenance-guard.test.mjs scripts/release-policy.test.mjs
git diff --check
```

Notes on what those commands prove and what they leave to you:

- `npm run check:docs` checks guides, entry pages, and declared names, but runs reference freshness only when `--release` is passed; the explicit `node Obsidian/orbit/scripts/docs.ts --check --release` line above verifies that generated pages under `docs/reference/` match declarations. If declarations changed, regenerate with `npm run docs:reference` and `npm run docs` and commit the result first.
- `npm run check:public` checks provenance forbidden references and lockfile licenses, community and direct bundle distribution (default build omits telemetry sender code; `--usage` build emits it), and local rulesets. By default it does not pass a ledger file. Also run `node scripts/provenance-guard.mjs --ledger <ledger-file>` on the in-repository adapted-file ledger until it passes (current open ledger status is tracked in [GOVERNANCE.md](../GOVERNANCE.md#pre-public-release-gates)).
- Confirm `Obsidian/orbit/THIRD_PARTY_NOTICES.txt`, `THIRD_PARTY_NOTICES.md`, and `THIRD_PARTY_NOTICES.zh-CN.md` are current (run `npm run notices` when bundled dependencies or `package-lock.json` change).
- Legacy release policy tests in `scripts/release-policy.test.mjs` still guard the `orbit-collab` and `orbit-personal` lines and shared repository paths. Among other rules, a governance-only commit touching only files such as `AGENTS.md` cannot stand alone as a legacy release, and shared paths such as `AGENTS.zh-CN.md` may accompany a release but cannot trigger one alone.
- Do not treat skipped hosted workflow runs as passes. Confirm the required CI and cross-platform checks actually ran and passed on the release commit, that protected changes have head-specific reviews on the exact final diff, and that real-device results listed in release notes were performed on a named package. Record commands run, exact outcomes, and unverified platforms honestly in the release pull request.

## Drafts for the unified plugin

### Source and package verification

`scripts/release-draft.mjs` has two modes:

- `node scripts/release-draft.mjs source <tag>` verifies the Git source and changelog state through `verifySource`:
  1. the tag begins with `orbit-v` and the remainder is a valid version;
  2. the checkout's `HEAD` equals the commit the tag points to (`refs/tags/<tag>^{commit}`);
  3. that commit is on the first-parent history of `refs/remotes/origin/next` for `-dev.` versions, or `refs/remotes/origin/main` for stable versions — fetch tags and remote branches locally first so both refs exist and are current;
  4. for `main`, the tag points to a merge commit with two parents (never squash-merged or fast-forwarded);
  5. `Obsidian/orbit/manifest.json` has ID `orbit`, the product display name, and version equal to the tag's version, the version increases over the latest merged baseline tag, legacy `suite.json` manifests are unchanged relative to the previous baseline tag, and both changelogs contain the non-empty dated section for the version with matching dates.
- `node scripts/release-draft.mjs files <tag> <dir>` verifies a packaged release directory. `verifyFiles` requires an exact file set with no extra, missing, linked, or empty files:
  - plugin build files `main.js`, `manifest.json`, and `styles.css`, plus the plugin archive named `orbit-0.1.0-dev.24.zip` for version `0.1.0-dev.24` (in general `orbit-<version>.zip`);
  - installer launchers:
    - `install.sh`, `install.ps1`, `Install-Orbit.command`, and `Install-Orbit.cmd`
  - `orbit-installer.zip` (the offline installer bundle) and `THIRD_PARTY_NOTICES.txt`;
  - `release.json` and `SHA256SUMS`.

On every OS, `verifyFiles` checks that all four launcher files above are present and non-empty. Inside `orbit-installer.zip`, `offlineInstaller` bundles the offline form of all four launchers together with the plugin archive, notices, `release.json`, and `SHA256SUMS`, storing executable Unix permissions on the command and shell launchers. The Windows command launcher calls the PowerShell launcher, and the macOS command launcher calls the shell launcher.

`verifyFiles` also verifies integrity and deterministic structure, not just names:

- `SHA256SUMS` lists one line per asset other than itself as lowercase 64-character SHA-256 hex, two spaces, and the bare filename; the listed names and hashes must match the directory exactly.
- `release.json` must have exactly the schema version `1`, plugin ID, name, version, tag (`orbit-v<version>`), `minAppVersion` from `manifest.json`, `prerelease` equal to whether the version contains a hyphen, archive filename, per-file `size` and `sha256` for `pluginFiles` and all other assets, and no extra keys.
- The plugin archive is rebuilt in memory from the directory's three plugin files and must match byte for byte. The offline installer archive is also rebuilt in memory and must match byte for byte.

### Local packaging rules

Build the plugin first with `npm run build -- --out <build-dir>` (default build omits telemetry), then run `package-release.mjs`. The output directory you pass to `--out` must be outside every Git work tree and either not yet exist or be completely empty: `packageRelease` refuses an output path inside the repository checkout and writes each file with exclusive create, so it never overwrites earlier files. For `--label` it expects a version such as `0.1.0-dev.24` matching `manifest.json`.

```sh
TAG="orbit-v0.1.0-dev.24"
VERSION="${TAG#orbit-v}"
BUILD_DIR="$(mktemp -d)"
RELEASE_DIR="$(mktemp -d)/out"
npm run build -- --out "$BUILD_DIR"
node Obsidian/installer/package-release.mjs --edition orbit --label "$VERSION" --from "$BUILD_DIR" --out "$RELEASE_DIR"
node scripts/release-draft.mjs files "$TAG" "$RELEASE_DIR"
```

In the command above, `mktemp -d` creates directories outside the Git checkout. The directory printed as `RELEASE_DIR` must not have been populated beforehand. Clean up temporary directories after inspecting them.

### GitHub draft workflow

Workflow [.github/workflows/draft-release.yml](../.github/workflows/draft-release.yml) has one trigger: `workflow_dispatch`. Both the repository's default branch (from which GitHub dispatches) and the target tag commit must contain the workflow file. Its single job guard requires the repository to be `Orbit-Labs-AI/Orbit-in-Obsidian` and the ref to be a tag.

After pushing a verified annotated tag (push only that tag, never move an existing one), dispatch it from the command line with GitHub CLI:

```sh
TAG="orbit-v0.1.0-dev.24"
gh workflow run draft-release.yml --ref "$TAG"
```

The read-only `build` job runs on `ubuntu-latest` with Node.js 26 and:

1. runs `node scripts/release-draft.mjs source "$GITHUB_REF_NAME"` before installing dependencies;
2. installs with `npm ci --ignore-scripts --no-audit --no-fund` and runs `npm run check:public`, `npm run check:notices`, `npm run typecheck`, `npm run check:boundaries`, `npm run check:craft`, and `npm run check:budgets`;
3. builds with `npm run build -- --out "$BUILD_DIR"` into a runner temp directory, packages with `package-release.mjs --edition orbit`, and verifies the exact output with `node scripts/release-draft.mjs files "$GITHUB_REF_NAME" "$RELEASE_DIR"`.

What happens next depends on repository visibility in GitHub's API (`github.event.repository.private`), exactly as written in the workflow:

- **While the repository is private:** after all verification above succeeds, the step named `Require GitHub artifact attestations` runs because `github.event.repository.private` is true, prints the error `Private repositories on the free plan cannot attest artifacts. No draft was created.`, and exits with status `1`. The job therefore ends as failed at that step after package verification, the artifact upload step is skipped, and the `draft` job never runs. It does not produce a draft release and does not create any tag. (This is a deliberate non-zero exit, not a silent green pass.) Do not read a failed `draft-release.yml` run on a private repository as proof that package verification failed; read the step log to see which step failed.
- **When the repository is public (or attestation-capable):** the artifact is uploaded and a second job (`draft`) with `contents: write`, `id-token: write`, and `attestations: write` downloads it with `digest-mismatch: error`. It checks through the GitHub API that the tag still resolves to `$GITHUB_SHA`, runs `actions/attest` over `release/*` without a storage record, checks the tag SHA a second time, and runs `gh release create` with `--draft`, `--verify-tag`, and `--latest=false` (adding `--prerelease` for tags containing `-dev.`). The created draft has title `$TAG` and short placeholder bilingual notes. A maintainer must replace or complete the body with the reviewed bilingual release notes and publish the draft deliberately.

GitHub build attestations and this draft workflow are unavailable as a publish path while the repository is private on the free plan. For internal testing while private, package locally into a folder outside Git and distribute through the swarm's private package channel only after verification; never attach unverified local builds to a public release.

## Publishing a release by hand

1. Choose the exact commit. For a development pre-release, select a commit on the first-parent history of `next`. For a stable release, merge the release pull request into `main` with a merge commit (never squash or rebase) and confirm it has two parents.
2. Complete the bilingual changelog section for the version with identical dates and non-empty content, confirm `Obsidian/orbit/manifest.json` carries the matching version, and place the finished bilingual pair under `docs/release-notes/`. Confirm the release pull request records release checks, provenance ledger result, head-specific protected-diff reviews, and actual platform verification.
3. Fetch tags and remote-tracking branches so `origin/next` or `origin/main` and the baseline tags are present locally, then create an annotated tag on that exact commit and push only that tag:

   ```sh
   TAG="orbit-v0.1.0-dev.24"
   COMMIT="0123456789abcdef0123456789abcdef01234567"
   git fetch origin --tags
   git tag -a "$TAG" "$COMMIT" -m "Orbit in Obsidian ${TAG#orbit-v}"
   git push origin "refs/tags/$TAG"
   node scripts/release-draft.mjs source "$TAG"
   ```

   Substitute the real 40-character commit SHA for `COMMIT` rather than typing a placeholder into an actual command.
4. Verify the package. Run local packaging into a fresh directory outside Git and verify `files` mode, or (once public) run `draft-release.yml` on the tag and inspect its verified artifact before publishing its draft. For `orbit-installer.zip` and every other file you hand to a tester, check the SHA-256 against `SHA256SUMS` in the same release; when GitHub attestations exist on a public repository, also verify with `gh attestation verify` against repository `Orbit-Labs-AI/Orbit-in-Obsidian`.
5. Publish the GitHub Release with the complete English release notes first and the complete Simplified Chinese below them, sourced from `docs/release-notes/<version>.md` and `docs/release-notes/<version>.zh-CN.md`. Attach all files from `SHA256SUMS` (and `SHA256SUMS` itself). Mark builds whose version contains `-dev.` as **pre-releases**, and do not mark a development build as GitHub's **latest** stable release.
6. For a stable release on `main`, merge `main` back into `next` after publication so version and changelog records stay together. Never move, delete, or recreate a published tag; if a packaged release is broken, yank or mark the GitHub Release appropriately with maintainer approval and cut a new version with a higher number.

## Older builds

Before `0.1.0-dev.24`, Orbit shipped as two separate plugin lines on branches `orbit-collab` and `orbit-personal`. Those branches, their plugin folders, and their changelogs are preserved for historical reference, migration readers, and legacy release policy checks (`scripts/release-policy.mjs` and `node --test scripts/release-policy.test.mjs`).

- **Earlier Team suite (`orbit-collab`, 10 plugins):** released up to `0.1.0-dev.23` (published 2026-12-23, GitHub pre-release) with tag prefix `orbit-collab-v` and tag `orbit-collab-v0.1.0-dev.23` (which is also the first unified release's version baseline). The ten plugin IDs are `orbit-identity`, `orbit-board`, `orbit-decisions`, `orbit-comments`, `orbit-notify`, `orbit-sync`, `orbit-projects`, `orbit-tweet-card`, `orbit-split-explorer`, and `orbit-diagrams`. Historical changelog: [Obsidian/orbit-collab-core/CHANGELOG.md](../Obsidian/orbit-collab-core/CHANGELOG.md). Earlier repository history from `Orbit-Labs-AI/Orbit-Tools` is kept in `docs/archive/repository-history.md` and indexed in [Archive index](archive/README.md).
- **Earlier Personal line (`orbit-personal`, 8 plugins):** released up to `0.0.12` (2026-12-23) with tag prefix `orbit-personal-v` and latest tag `orbit-personal-v0.0.12`. Its plugin IDs are `orbit-personal`, `orbit-board`, `orbit-notify`, `orbit-split-explorer`, `orbit-diagrams`, `orbit-pdf`, `orbit-projects`, and `orbit-tweet-card`. The changelog snapshot in the working tree at `Obsidian/orbit-personal/CHANGELOG.md` runs through `0.0.8`; `0.0.12` notes live on branch `orbit-personal` ([CHANGELOG.md on orbit-personal](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/CHANGELOG.md)).
- **Earlier `0.2.0` experiment:** tag `orbit-team-v0.2.0-dev.1` (2026-12-13) is retained only as historical reference. It is not a release line for unified `orbit` and is not a baseline for `orbit-v` tags.

### orbit-collab versions

Legacy anchor kept for historical links from `Obsidian/orbit-collab-core/` and files under `docs/archive/`. Before `0.1.0-dev.24`, `Obsidian/orbit-collab-core/suite.json` tracked the Team suite version while each of the 10 plugins carried its own version in `package.json` and `manifest.json`, and `orbit-identity` carried the suite version and build date. Active unified development uses only `Obsidian/orbit/manifest.json` for the plugin version; per-plugin versions of retired folders are frozen.

### The day of the update

Legacy anchor kept for historical links from archived maintainer guides (now under `docs/archive/legacy-dev23/`). Legacy `orbit-collab` coordinated upgrades across devices through release records and plugin build trust lists. For unified `orbit`, verify a package's checksums, follow [Update and migrate](update.md) for switching or upgrading, use **Maintenance** → **Version and updates** → **Check for updates** for verified update checks ([lead-care guide](guide/lead-care.md)), and coordinate team format upgrades on one day.
