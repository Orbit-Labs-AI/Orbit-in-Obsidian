---
added: 2026-10-09
updated: 2026-12-29
---

# Releases of Orbit in Obsidian

English | [简体中文](releases.zh-CN.md)

This guide explains how Orbit in Obsidian is versioned, checked, drafted, and published. It applies to the single unified plugin in `Obsidian/orbit/`.

## Branches and tags

| Branch | Purpose | Tag pattern |
| --- | --- | --- |
| `next` | Integration branch for the unified `orbit` plugin | `orbit-v<version>` pre-release tag on first-parent history |
| `main` | Released stable versions only | `orbit-v<version>` tag on a two-parent merge commit |

Active development merges into `next` through reviewed pull requests. A stable release merges into `main` with a merge commit (never squash or rebase), and `main` is merged back into `next` after publication. Release notes and changelogs are updated in English first and completely in Simplified Chinese in the same pull request.

## Version policy

The plugin manifest (`Obsidian/orbit/manifest.json`) holds the single version string for Orbit in Obsidian. Development builds use `-dev.<N>` pre-release suffixes on the target version, and routine stable releases raise only the patch number by one. Raising the minor or major number requires explicit written approval from the maintainer (`yhyfhgs`) on the release pull request.

Nothing is published to npm or the Obsidian community plugin directory without separate maintainer approval. A community directory build must omit all usage-reporting code (`--usage` off) and must rename the display name in `Obsidian/orbit/src/kernel/brand.ts` so it complies with Obsidian directory rules.

## Changelogs

All notable changes for the unified plugin live in the repository root files [CHANGELOG.md](../CHANGELOG.md) and [CHANGELOG.zh-CN.md](../CHANGELOG.zh-CN.md), newest first, following Keep a Changelog:

- `## [Unreleased]` collects work merged on `next` that has not entered a tagged build yet.
- Each release section uses `## [<version>] — <YYYY-MM-DD>` (or "in preparation" before tagging) and groups user-visible items under Added, Changed, Fixed, Removed, and Known limitations.
- Write one plain sentence per change from the reader's perspective. Link legacy changelogs under Earlier release lines instead of copying historical entries.
- Publish user-facing draft notes for each tagged build under `docs/release-notes/<version>.md` and `docs/release-notes/<version>.zh-CN.md`.

## Release checks

Run these checks locally from the repository root on the exact release commit before tagging:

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
node --test scripts/release-draft.test.mjs scripts/public-readiness.test.mjs scripts/provenance-guard.test.mjs
```

Confirm that `Obsidian/orbit/THIRD_PARTY_NOTICES.txt`, `THIRD_PARTY_NOTICES.md`, and `THIRD_PARTY_NOTICES.zh-CN.md` are up to date (run `npm run notices` when bundled dependencies or `package-lock.json` change). Also verify that any required real-device checks and risk readings listed in the release notes have completed; never present unverified platforms or stub-only tests as finished.

## Drafts for the unified plugin

The manual workflow [.github/workflows/draft-release.yml](../.github/workflows/draft-release.yml) runs only when a maintainer dispatches it for an existing `orbit-v<version>` tag. It does not run on merges and never creates or moves tags. Both the default branch and the tagged commit must contain the workflow file.

A local build checks the plugin ID, name, and version format. Before packaging, `scripts/release-draft.mjs` also verifies that `Obsidian/orbit/manifest.json` matches the tag, the version increases over the latest reachable Orbit release (using the last Team development build as the baseline before the first unified release, with a stable version above all its development builds), both legacy suite manifests remain unchanged, and root `CHANGELOG.md` and `CHANGELOG.zh-CN.md` both have a non-empty dated `## [<version>] — <YYYY-MM-DD>` entry with the same date (refusing “in preparation”). Preview the same safeguards locally with `node scripts/release-draft.mjs source "$TAG"` and `node scripts/release-draft.mjs files "$TAG" "$RELEASE_DIR"`.

After pushing the verified tag, run:

```sh
gh workflow run draft-release.yml --ref "$TAG"
```

The read-only builder job verifies the tag commit, installs locked dependencies without install scripts, runs type, boundary, and budget checks, builds `Obsidian/orbit/` into a temporary folder outside the worktree, packages the release with `Obsidian/installer/package-release.mjs`, and verifies the exact packaged file set with `scripts/release-draft.mjs`:

- `main.js`, `manifest.json`, `styles.css`, and `orbit-<version>.zip`
- `install.sh`, `install.ps1`, `Install-Orbit.command`, and `Install-Orbit.cmd`
- `orbit-installer.zip` and `THIRD_PARTY_NOTICES.txt`
- `release.json` and `SHA256SUMS`

You can preview the same checks locally with `node scripts/release-draft.mjs source "$TAG"` and `node scripts/release-draft.mjs files "$TAG" "$RELEASE_DIR"`.

GitHub build attestations require either a public repository or GitHub Enterprise Cloud for a private repository. While the repository is private on the free plan, the workflow stops cleanly after validation without creating a draft. Once the repository is public, a separate job confirms the tag still points to the same commit, generates attestations, and creates the draft release.

## Publishing a release by hand

1. Confirm all release checks, documentation pairs, and real-device checks for the release commit are recorded.
2. For a stable release, merge the release pull request into `main` with a merge commit (not squash or rebase) and verify it has two parents. For a development pre-release, pick the verified commit on the first-parent history of `next`.
3. Create an annotated tag `orbit-v<version>` on that exact commit and push only that tag:

   ```sh
   TAG="orbit-v<version>"
   TITLE="Orbit in Obsidian <version>"
   git tag -a "$TAG" "$COMMIT" -m "$TITLE"
   git push origin "refs/tags/$TAG"
   ```

4. Run `draft-release.yml` on `$TAG` (when the repository is public) or package locally with `Obsidian/installer/package-release.mjs`, then inspect every file and verify `SHA256SUMS` (and `gh attestation verify main.js --repo Orbit-Labs-AI/Orbit-in-Obsidian` when attested).
5. Publish the GitHub Release using the bilingual notes from `docs/release-notes/<version>.md` and `docs/release-notes/<version>.zh-CN.md`, marking `-dev.<N>` builds as pre-releases.
6. Never move, delete, or recreate a published tag.

## Older builds

Before `0.1.0-dev.24`, Orbit shipped as two separate plugin lines maintained on `orbit-collab` and `orbit-personal`. Those lines are retained for historical reference and legacy release policy checks (`scripts/release-policy.mjs` and `node --test scripts/release-policy.test.mjs`).

- Earlier Team suite (`orbit-collab`, 10 plugins): released up to `0.1.0-dev.23` (2026-12-23) with tag prefix `orbit-collab-v`. Historical changelog: [Obsidian/orbit-collab-core/CHANGELOG.md](../Obsidian/orbit-collab-core/CHANGELOG.md). Repository history from `Orbit-Labs-AI/Orbit-Tools` is archived in repository-history.md under `docs/archive`.
- Earlier Personal line (`orbit-personal`, 8 plugins): released up to `0.0.12` (2026-12-23) with tag prefix `orbit-personal-v`. Historical changelog snapshot on this branch: [Obsidian/orbit-personal/CHANGELOG.md](../Obsidian/orbit-personal/CHANGELOG.md) (through `0.0.8`); `0.0.12` lives on the `orbit-personal` branch.
- Earlier `0.2.0` experiment: tag `orbit-team-v0.2.0-dev.1` (2026-12-13) is kept only as historical reference.

### orbit-collab versions

Legacy anchor kept for historical links in `Obsidian/orbit-collab-core/` and `docs/archive/`. Before `0.1.0-dev.24`, `Obsidian/orbit-collab-core/suite.json` tracked the suite version and each of the 10 plugins carried its own version in `package.json` and `manifest.json`; `orbit-identity` carried the suite version and build date. Active development no longer uses separate suite or sub-plugin versions.

### The day of the update

Legacy anchor kept for historical links in `docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/maintainers.md`. In the legacy `orbit-collab` suite, teams coordinated updates via the release record and plugin build trust list. For the unified `orbit` plugin, see [docs/guide/earlier.md](guide/earlier.md) for switching safely from earlier installations.
