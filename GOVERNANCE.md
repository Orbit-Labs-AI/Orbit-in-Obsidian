# Governance

English | [简体中文](GOVERNANCE.zh-CN.md)

Maintainers review and merge contributions. The project owner, `@yhyfhgs`, decides unresolved disputes, appoints or retires maintainers, and has final authority over governance, repository visibility, and major or minor version changes.

## Roles

| Role | Responsibilities |
| --- | --- |
| Contributor | Open issues or pull requests, improve code or documentation, and report what you verified and what you did not. |
| Reviewer | Check behavior, architecture, migration safety, security, privacy, and agreement between English and Chinese. You need not be a maintainer. |
| Repository maintainer | Use GitHub write access to triage issues, manage labels, review pull requests, maintain [assigned areas](MAINTAINERS.md), and enforce branch and release rules. |

[CODEOWNERS](.github/CODEOWNERS) names `@yhyfhgs`, currently the sole repository maintainer. A [team workspace maintainer](docs/maintainers.md) manages rules and protected paths in one vault. Neither role grants the other or access to private vault data.

## Pull requests and design proposals

Follow [Contributing](CONTRIBUTING.md) for issues, tests, bilingual documentation, and review. For changes to kernel contracts, module boundaries, record formats, migration, sync, permissions, or external agent interfaces, propose the design in a GitHub issue or a draft pull request against `main`. There is no separate RFC directory.

Include:

- an example of the problem and what the user should see instead;
- the affected operations and contracts in `Obsidian/orbit/src/contracts/` and why existing extension points cannot handle the change;
- how older records in `Orbit-Ob/log/` will be read, migrated, or rolled back, and what happens if two devices disagree;
- effects on privacy, permissions, outbound requests, and spending on desktop and mobile;
- updates to the module reference, `docs/wiki/`, `docs/guide/`, and `Obsidian/orbit/skills/`.

Before implementation merges, the maintainers responsible for those areas and the owner record the decision and conditions in the proposal. Resolve differences with examples and tests. If disagreement remains, the maintainers summarize the options for the owner to decide.

## Protected and high-risk changes

Treat a change as protected if it can lose, overwrite, expose, or erase user data; change storage, migration, deletion, undo, sync, identity, permissions, protected files, or privacy; send data off the device; incur costs or change spending limits; or alter a shared kernel contract.

1. Show a targeted test failing before the fix and passing afterward. Include a second device or an offline case where relevant.
2. Have someone who did not write the change review the exact head commit. Use a different person, or a different model family for agent-written code.
3. Record approval for that commit and obtain explicit maintainer sign-off. Blanket approval does not count. If the head changes, review and approve the new head.
4. For installation, migration from an earlier plugin, or cross-device delivery risks, also walk through the actual workflow.

## Agent-assisted work and accountability

Agents can draft code, tests, and documentation. [The contributor remains responsible](CONTRIBUTING.md#agent-assisted-changes) for the change, attribution, and verification. Agents have no decision-making authority.

Within Orbit, only people may consent to sending data to a model (`model.create-consent`), start a record import (`transfer.start`), or give a final review verdict (`review.people-decide`).

## Becoming a maintainer and stepping down

A maintainer may nominate a contributor. The owner approves appointments in a pull request updating the [roster](MAINTAINERS.md) and, if ownership changes, `.github/CODEOWNERS`. Nominees must have shown that they can:

- get focused changes merged with tests, bilingual documentation, and all review questions resolved;
- catch data, privacy, and architecture risks in reviews and say which checks they ran or skipped;
- hand work over reliably and commit only the intended paths.

To step down, notify the owner and open a roster pull request. After 6 months of inactivity without notice, a maintainer may move to emeritus status following a private check-in. The same appointment process applies on return. Anyone involved in a conduct or conflict dispute must recuse themselves under the [code of conduct](.github/CODE_OF_CONDUCT.md).

## Versions and releases

Follow the [release procedure](docs/releases.md). A major or minor version change requires the owner's written approval of the exact version on the release pull request.

## Pre-public release gates

Before making the repository public or applying to the Obsidian community directory, document each check on the release pull request. The findings named below are a snapshot from 2026-12-30, commit `a847b2ebcb`. Repeat every check on the actual release commit.

1. Confirm MIT permission for each adapted file against the [provenance ledger](docs/provenance.md). In an archived written consent of 2026-12-29 (PR #23, `#issuecomment-8173720791`), `@Alphainfix` granted permission for zotero-bridge.js, edit-review.js, and kept-selection.js and stated they contained no Beaver or other third-party code. The ledger lists the adaptations `kept-passage.ts` and `rewrite.ts`, and the owner confirmed this list on 2026-12-30. One question is open: the comment is signed “Written by Antigravity on behalf of @Alphainfix”. Decide before the repository becomes public whether that is enough or `@Alphainfix` should confirm it in person.
2. Archive the JSON from `npm run check:public -- --json`. The check passed on the snapshot. It covers the ledger, forbidden references, lockfile licenses, both distribution builds, and local branch rulesets. See [release checks](docs/releases.md#release-checks).
3. Keep usage reporting off until the person opts in (owner decision, 2026-12-30). `Obsidian/orbit/scripts/build.ts` requires an explicit HTTPS receiver for usage reporting. Direct GitHub release packages are built with `--usage` targeting https://pulse.fhxgs.cc/v1/days, stay off by default (`telemetry.send` is `false` until enabled under Settings → Orbit in Obsidian → **Maintenance** → **Send usage data**), and are documented in [Privacy](docs/privacy.md#usage-data). The [draft workflow](.github/workflows/draft-release.yml) builds without `--usage`. Community builds and default `npm run build` output must never contain the sender.
4. Approve a directory name without “Obsidian” before applying. Keep it in the single brand constant `PRODUCT_NAME` in `Obsidian/orbit/src/kernel/brand.ts` and verify the community build without `--usage`. Direct GitHub distribution may keep the current name, Orbit in Obsidian.
5. Preview branch rules with `node scripts/rulesets.mjs`. On the snapshot, hosted `Verify` runs were skipped. Before public beta, require passing hosted CI and cross-platform jobs on the exact release commit. Only after the repository becomes public may an administrator run `node scripts/rulesets.mjs --apply` to require merge commits, prevent branch deletion and force pushes, and require `Verify` on `main`.
6. Scan the active tree for secrets and local machine paths and review exposure in Git history. The snapshot had no hard-coded `/Users/` paths under `Obsidian/orbit/src`. The credential checks that `scripts/repo-check.mjs` runs on tracked changes do not replace this review.
7. Only `@yhyfhgs` may authorize a repository visibility change, after reviewing written evidence for items 1 through 6.

## Changing governance

Explain the rationale and effects on contributors and maintainers in a pull request updating `GOVERNANCE.md` and `GOVERNANCE.zh-CN.md` together. Substantive changes to authority, release gates, or maintainer tenure require the owner's approval.
