# Governance

English | [简体中文](GOVERNANCE.zh-CN.md)

This page defines how Orbit in Obsidian makes decisions, who holds authority over releases and sensitive code, how contributors become maintainers, and which gates must pass before the repository becomes public.

## Roles

- Contributor: Anyone who opens an issue, proposes a pull request, improves documentation, or reviews changes.
- Reviewer: A contributor or maintainer who checks a pull request for correctness, safety, compatibility, privacy, and bilingual completeness.
- Maintainer: Someone with write access and responsibility for keeping one or more repository zones healthy, reviewing changes, labeling issues and pull requests, and enforcing project standards. The current roster lives in [MAINTAINERS.md](MAINTAINERS.md).
- Project owner: `@yhyfhgs` (listed in `.github/CODEOWNERS`), who holds final authority over governance changes, milestone version numbers, repository visibility, and appointing or retiring maintainers.

## How decisions are made

- Routine changes: Documentation updates, tests, small bug fixes, and scoped changes inside one module move forward through a pull request to `next` once checks pass and an uninvolved reviewer approves (when branch rulesets are active).
- Protected and high-risk changes: Changes that can lose or expose user data, alter storage or migration formats, affect deletion or undo, change synchronization, permissions, or privacy rules, send data off the device, spend money, or modify cross-module contracts require explicit review by an independent reviewer (a different person, or a different model family when an agent helped write the code), targeted tests covering the failure case, and maintainer sign-off.
- Architecture and cross-zone decisions: Changes affecting multiple zones or kernel contracts are recorded in the pull request or parent issue so the reasoning remains searchable.
- Disagreements: Discuss the concrete technical behavior and propose an example or test. If consensus cannot be reached, the maintainers of the affected zones summarize the options and `@yhyfhgs` makes the final decision.
- Conflicts of interest: Any maintainer involved in a conduct report, dispute, or self-authored high-risk approval must step aside, following the recusal rule in [.github/CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md).

## Agent-assisted work and accountability

Orbit welcomes careful use of coding agents under the attribution rule in [CONTRIBUTING.md](CONTRIBUTING.md#agent-assisted-changes). An agent is not a decision maker: it may not approve its own pull request, post a milestone approval comment, publish a release, or weaken a check to make a build pass. A named human contributor remains responsible for every committed line and every approval.

## Becoming a maintainer and stepping down

There is no formal application form. Contributors are invited to become maintainers by `@yhyfhgs` (or nominated by an existing maintainer with `@yhyfhgs` approving) after demonstrating consistent work across a zone:

1. Landing focused, well-tested pull requests that follow the bilingual and compatibility rules.
2. Providing careful, respectful reviews of others' pull requests, including catching edge cases or privacy issues.
3. Communicating honestly about limitations, risks, and unverified platforms.

Maintainers may step down at any time by opening a pull request or notifying `@yhyfhgs`. A maintainer who has been inactive for 6 months without notice may be moved to emeritus status in [MAINTAINERS.md](MAINTAINERS.md) after a polite private check-in; they remain welcome to return through the same process.

## Versions and releases

Routine releases advance only the final patch number by 1. Advancing the minor or major number requires an explicit written approval comment from `@yhyfhgs` on the release pull request for that exact version.

Unified plugin tags follow `orbit-v<version>` (pre-releases carry `-dev.<N>` and point to `next`; stable releases point to merge commits on `main`). `scripts/release-draft.mjs` and `.github/workflows/draft-release.yml` validate the tag and packaged files. Full procedures live in [docs/releases.md](docs/releases.md).

## Pre-public release gates

Complete every gate below before changing repository visibility to public or submitting to the Obsidian community directory:

1. AlphainO provenance and consent: Archive written MIT consent from Alphainfix confirming that no third-party AGPL or copyleft code (such as external `@beaver/*` packages) remains, or replace unapproved parts with a clean-room implementation. Record an explicit maintainer decision on pull request #23 before closing or merging it.
2. Community directory readiness: Verify that community directory builds exclude client-side telemetry and keep the display name in a single source location so it can be renamed cleanly if required.
3. Automated readiness check: Run `npm run check:public` and confirm provenance, distribution, and local ruleset checks all pass.
4. Remote branch rulesets: Preview `.github/rulesets/` with `node scripts/rulesets.mjs`. Only after the repository is public, a repository administrator runs `node scripts/rulesets.mjs --apply` to require reviewed merge commits, block branch deletion and force pushes, and require the `Verify` status check on `next`.
5. Comment hygiene: Review pull request #87 and remove or redact internal local machine paths from override comments before opening the repository.

## Changing governance

Propose changes to this document through a pull request with rationale. Substantive changes require approval from `@yhyfhgs`.
