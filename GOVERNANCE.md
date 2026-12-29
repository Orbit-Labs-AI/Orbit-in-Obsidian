# Governance

English | [简体中文](GOVERNANCE.zh-CN.md)

This page defines decision authority, pull request and design-proposal review, maintainer responsibilities, version rules, and the gates required before Orbit in Obsidian becomes a public open-source project.

## Roles

| Role | Authority and responsibilities |
| --- | --- |
| Contributor | Opens issues or pull requests, improves code or documentation, and reports verification honestly. |
| Reviewer | Reads a pull request for correctness, architecture boundaries, privacy, security, migration safety, and English–Chinese parity; may be a contributor who is not a maintainer. |
| Repository maintainer | Holds GitHub write access, triages issues and labels, reviews pull requests, keeps the zones in [MAINTAINERS.md](MAINTAINERS.md) healthy, and enforces release and branch rules. The current roster in [MAINTAINERS.md](MAINTAINERS.md) lists `@yhyfhgs` as the only active repository maintainer. |
| Project owner | `@yhyfhgs` (listed in `.github/CODEOWNERS`) holds final authority over governance, repository visibility, appointing or retiring maintainers, and minor or major version changes. |

A repository maintainer on GitHub is distinct from a maintainer inside a team workspace (`guard.maintainers`), who administers one shared vault's rules and protected paths. Holding one role grants neither the other role nor access to private vault data.

## Pull requests and design proposals

All active unified-plugin work targets the `next` branch in `Obsidian/orbit/`. Historical branches `orbit-collab` and `orbit-personal` are maintained only for legacy release history and are not targets for new unified features.

1. Open an issue first for defects that affect data, permissions, migration, or public contracts, and link it from the pull request with `Refs #` syntax. Small self-contained fixes and documentation corrections may go straight to a pull request.
2. Target `next` with a focused branch and a title in the form `type(scope): summary` (ASCII, at most 120 characters), checked by `scripts/repo-check.mjs`. Use the conventions in [CONTRIBUTING.md](CONTRIBUTING.md).
3. Ship tests beside behavior changes, update `features.ts`, contract declarations, and `docs/guide/pages.json` together, and ship English documentation with complete Simplified Chinese in the same commit. Record member-visible behavior changes under `## Unreleased` in the bilingual changelogs.
4. Confirm the `Verify` check passes. Labels such as `state: ready` and `ci: cross-platform` follow the rules in [CONTRIBUTING.md](CONTRIBUTING.md). A skipped check is reported as skipped, and a failing check is never treated as a pass.
5. Keep commits without force-pushing after review begins. Maintainers merge with a merge commit; topic branches are deleted after merge.

The project keeps no separate RFC directory. A design proposal for a kernel contract, cross-module boundary, record format, migration rule, sync transport, permission model, or external agent interface is written as a GitHub issue or a draft pull request against `next`. The proposal states:

- the problem and user-visible behavior, with a concrete example or failure case;
- the contracts and operations affected (declared in `Obsidian/orbit/src/contracts/`) and why existing contribution points cannot carry the change;
- record compatibility, migration, rollback, and two-device conflict behavior, including older records in `Orbit-Ob/log/`;
- privacy, permission, outbound-network, and spending effects, with platform differences for desktop and mobile;
- required updates to module reference pages, `docs/wiki/`, `docs/guide/`, and skills under `Obsidian/orbit/skills/`.

The maintainers of the affected zones and the project owner record the decision and its conditions in that issue or pull request before the implementation merges. Disagreements are settled on concrete behavior, examples, and tests; if consensus fails, the affected zone maintainers summarize the options and `@yhyfhgs` decides.

## Protected and high-risk changes

A change is protected when it can lose, overwrite, expose, or erase user data; alter storage or migration formats, deletion, or undo; change synchronization, identity, rights, protected files, or privacy rules; send data off the device; spend money or change spending limits; or modify shared kernel contracts. Protected changes require:

1. targeted tests that fail before the fix and pass after it, covering the failure case and a second-device or offline case where relevant;
2. an independent reviewer who did not author the change — a different person, or a different model family for agent-written code — who checks the exact head commit;
3. head-specific approval for that diff. An earlier blanket approval, or approval of a different commit, never clears a protected change to data, rights, synchronization, privacy, or spending;
4. explicit maintainer sign-off, plus a real walkthrough when the risk concerns installation, takeover, or cross-device delivery.

Protected approvals apply only to the commit reviewed. Later changes to a protected diff require a fresh look at the new head.

## Agent-assisted work and accountability

Agents may draft code, tests, and documentation, but they do not hold authority in the project:

- Commits changed with an AI tool carry the trailer required by [CONTRIBUTING.md](CONTRIBUTING.md):

  ```text
  Assisted-by: <agent>:<model>
  ```

- The human contributor who opens the pull request is responsible for every line, license, check result, and claim in it.
- An agent may not approve its own pull request, publish a release, apply remote branch rulesets, or weaken a check to obtain a green result.
- Product rules enforce the same boundary inside Orbit: granting model-sending consent (`model.create-consent`), starting record import (`transfer.start`), and casting final review verdicts are restricted to people (`review.people-decide`).

## Becoming a maintainer and stepping down

`@yhyfhgs` appoints repository maintainers. An existing maintainer may nominate a contributor, and `@yhyfhgs` approves the appointment in a pull request that updates [MAINTAINERS.md](MAINTAINERS.md) (and `.github/CODEOWNERS` where ownership changes). Nominees demonstrate:

1. focused pull requests with tests and bilingual documentation that landed without leaving unresolved review gaps;
2. careful reviews that catch data-safety, privacy, or boundary problems and state what was and was not run;
3. reliable handover and scope discipline, including clean commits with explicit pathspecs.

Maintainers may step down at any time by notifying `@yhyfhgs` and opening a pull request to update the roster. After 6 months of inactivity without notice, a maintainer may be moved to emeritus status after a private check-in, and may return later through the same appointment process. Anyone named in a conduct or conflict dispute recuses themselves under [.github/CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md).

## Versions and releases

`Obsidian/orbit/manifest.json` holds the single plugin version. Version strings accepted by `orbitVersion` in `Obsidian/orbit/scripts/release.ts` are `0.1.<N>` or `0.1.<N>-dev.<M>`. Routine stable releases raise only the last number by 1; raising the middle or first number requires explicit written approval from `@yhyfhgs` on the release pull request for the exact version.

Tags use the prefix `orbit-v`: development pre-releases such as `orbit-v<version>` are tagged on first-parent history of `next` and marked as GitHub pre-releases; stable tags point to two-parent merge commits on `main`, and `main` is merged back into `next` after publication. Packaging and tag verification run through `scripts/release-draft.mjs` and the manually dispatched `.github/workflows/draft-release.yml`. Tags are never moved, deleted, or recreated. Full procedures are in [docs/releases.md](docs/releases.md).

## Pre-public release gates

Every gate below must be closed and evidenced on the release pull request before repository visibility changes from `PRIVATE` or before any submission to the Obsidian community directory. Status below was checked on 2026-12-30.

1. Adapted-code MIT consent and ledger check. Pull request #23 is closed unmerged. Issue comment `8173720791` on pull request #23, posted by `@Alphainfix` on 2026-12-29, grants MIT rights for three named source files (zotero-bridge.js, edit-review.js, and kept-selection.js) and states they contain no Beaver or third-party code, with the footer "Written by Antigravity on behalf of @Alphainfix". Two adapted files (`kept-passage.ts` and `rewrite.ts`) are listed in the swarm ledger library/agent/provenance.md. Four gaps remain open: the ledger lives outside the repository and is not archived at a durable repository reference; the strict ledger command currently rejects both ledger rows because their Beaver Imports Stripped cells read `N/A (zero Beaver code)` instead of `yes`; the default `npm run check:public` does not pass `--ledger` and therefore does not test that table; and the project owner must confirm that consent recorded with an agent-authored footer covers every adapted file in the tree, or obtain a fresh direct confirmation from the author. Run `node scripts/provenance-guard.mjs --ledger library/agent/provenance.md` against an archived in-repository ledger until it exits cleanly.
2. Public readiness command. `npm run check:public` returned `ok: true` on trunk commit `16bc2020376` when run on 2026-12-30: provenance reference and lockfile checks over `Obsidian/orbit`, `scripts`, and `Obsidian/installer`, distribution checks (community bundle omits telemetry modules, settings, and receiver markers; `--usage` bundle emits them), and local ruleset validation all passed. Repeat this on the exact public-release commit and archive its JSON output.
3. Telemetry policy and receiver alignment. In current source, `receiver` in `Obsidian/orbit/scripts/build.ts` is `http://127.0.0.1:8411` (loopback), `telemetry.send` defaults to false, and official `draft-release.yml` runs `npm run build` without `--usage`, so tagged packages built by that workflow contain no sender. Owner decisions recorded for this release line instead specify an owner-operated receiver under a subdomain of `fhxgs.cc` and background sending after first-page disclosure, and `host.offline-default` feature text still describes the default-on behavior. Before public release, the owner must choose and implement one consistent policy, replace loopback with the verified HTTPS receiver if usage reporting ships, align setting defaults, feature text, and [Privacy](docs/privacy.md), and keep community-directory builds free of the sender.
4. Community directory display name. `PRODUCT_NAME` in `Obsidian/orbit/src/kernel/brand.ts` is `Orbit in Obsidian`. As stated in [docs/releases.md](docs/releases.md), the Obsidian community directory does not accept a listed plugin name containing "Obsidian". Choose and approve the directory listing name, keep it in the single brand source, and verify the community build with `--usage` off before applying to the directory. Direct GitHub distribution may keep the product name.
5. Remote branch rulesets and genuine hosted CI. Remote branch rulesets are not applied while the repository is private. Preview them with `node scripts/rulesets.mjs`; only after the repository becomes public does a repository administrator run `node scripts/rulesets.mjs --apply` to require merge commits, block branch deletion and force pushes, and require `Verify` on `next`. On 2026-12-30, all 60 most recent GitHub Actions workflow runs inspected were `skipped` because hosted CI was paused. Required CI and cross-platform jobs must run and pass on the exact release commit before public beta.
6. Internal-path and credential hygiene. Pull request #87, formerly named as a source of override comments, was merged on 2026-12-28. A source scan of `Obsidian/orbit/src` on 2026-12-30 found 0 hard-coded `/Users/` paths, and `scripts/repo-check.mjs` scans tracked changes for credentials. Before publication, re-run secret and internal-machine-path scans across the active tree and review historical commit exposure rather than relying on a closed pull request number.
7. Explicit visibility approval. Repository visibility is `PRIVATE`. Only `@yhyfhgs` may authorize changing it, after items 1 to 6 above are verified in writing on the release pull request.

## Changing governance

Open a pull request with the rationale, impact on contributors and maintainers, and matching edits to `GOVERNANCE.md` and `GOVERNANCE.zh-CN.md`. Substantive changes to authority, release gates, or maintainer tenure require approval from `@yhyfhgs`.
