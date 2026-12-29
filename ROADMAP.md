---
added: 2026-12-29
updated: 2026-12-30
---

# Roadmap

English | [简体中文](ROADMAP.zh-CN.md)

This roadmap describes what stands between the current unified development build and a public beta and 1.0. It sets order and exit conditions rather than promised dates, and it states only capabilities and checks that can be traced to code, tests, or recorded decisions. Active issue tracking runs in the [GitHub development milestone](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1).

One version constraint applies throughout: `orbitVersion` in `Obsidian/orbit/scripts/release.ts` currently accepts only `0.1.<N>` and `0.1.<N>-dev.<M>`. "Public beta" and "1.0" below name maturity stages; publishing tags named `0.1.0-beta.1` or `1.0.0` requires changing that validator and the release policy first with the maintainer's approval.

## Now: unified dev.24 integration

`0.1.0-dev.24` replaces the 10 Team plugins and 8 Personal plugins with one plugin, `orbit`, on a small kernel. The plugin manifest requires Obsidian `1.15.0` or newer, and `src/modules/*/features.ts` declares 63 feature catalogs while `src/modules/index.ts` currently wires 57 module contracts into the runtime. Finishing this stage means closing the gaps between declarations, wiring, and observed behavior:

1. Land and reconcile module migrations. Bring remaining in-flight module branches onto `next`, reconcile the 63 feature catalogs with the contracts wired in `src/modules/index.ts`, and regenerate `docs/reference/` from declarations. Exit evidence is passing `npm run check:registry`, `npm run check:docs`, and `npm run check:boundaries` on `next`, not the existence of branches.
2. Prove takeover without data loss. Close the open migration and concurrency defects tracked in [#127](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/127) (damaged or out-of-order legacy records hiding or reopening items), [#120](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/120) (edits made while another device moves a note), and [#25](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/25) (transport and backup independence). Rehearse takeover from the 10-plugin dev.23 suite and the 8-plugin Personal 0.0.12 layout on synthetic copies, verifying settings, drafts, comments, reviews, task dates, and renamed-note links. See [Update and migrate](docs/update.md).
3. Prove the four sync and backup combinations on two machines. Verify local-only, Obsidian Sync, Git sync (`sync.git`), and Obsidian Sync with Git live backup (`git.backup`) on two real machines with separate identities and synthetic vaults. Private paths stay out of team Git, and private work in a shared vault stays on the originating device. See [Privacy](docs/privacy.md).
4. Complete first-entry interactive onboarding. Merge the module coachmark engine and its 14 surface catalogs from `zone12/interactive-onboarding`, delivering the system.module-guides setting and the system.start-module-guide and system.reset-module-guides operations. Verify that coach cards never block dialogs, never break existing tests that assert dialog counts, and behave correctly in both languages and on narrow screens.
5. Settle telemetry before any package enables it. Resolve the gap between code (`telemetry.send` default false, loopback receiver `http://127.0.0.1:8411`, release workflow omitting `--usage`) and the owner decision for the `fhxgs.cc` receiver. Update `host.offline-default` text, defaults, and [Privacy](docs/privacy.md) to match whichever policy the owner confirms, and verify that community builds omit the sender.
6. Produce and verify the release candidate package. Select a commit on `next`, record passing release checks and head-specific reviews for protected changes, build and inspect `orbit-installer.zip` and `SHA256SUMS` per [Releases](docs/releases.md), and mark pre-release status honestly in [Release notes](docs/release-notes/0.1.0-dev.24.md#verification-status).

This stage is complete only when a checksum-verified package installs cleanly on macOS and Windows into synthetic vaults, earlier dev.23 and Personal records migrate on disposable copies with reviewed results, AlphainO answers an in-place `@` request with a human-granted model consent, and hosted CI actually runs rather than skipping.

## Next: public beta

Public beta starts after the repository becomes public and external users can install and reproduce the documented setup safely.

1. Close every public-release gate. Complete all seven items under [Pre-public release gates](GOVERNANCE.md#pre-public-release-gates): committed and passing adapted-file provenance ledger with archived MIT consent, passing `npm run check:public` on the release commit, an owner-approved telemetry policy and reachable receiver (if direct builds include it), a community-directory-compliant listing name decision, applied remote branch rulesets with green non-skipped CI, clean path and credential scans, and explicit visibility approval from `@yhyfhgs`.
2. Desktop public beta on macOS and Windows, with Linux evidence stated plainly. Verify release packages on clean macOS and Windows machines and hosted Windows workflows. Publish the exact tested matrix in [Support](SUPPORT.md#platform-status), including Linux checks that have or have not run; never count an installer launcher as platform proof.
3. Mobile public beta scope. Verify iPhone and iPad behavior on physical devices using the owner's device checklist, stating which features run locally, which use Obsidian Sync, and which hand off to a computer. Semantic vectors, local model servers, Git child processes, and multi-note PDF export stay desktop-only in the beta unless real device evidence changes that matrix. Android remains paused until the owner resumes it.
4. Model profiles and sign-in expansion. Today AlphainO's direct accounts use API keys (`auth.accounts` accepts only `api-key`) or a model server of your own, while Pi subscriptions connect external `@Pi` profiles on a computer. Evaluate additional Pi Durable profile and sign-in integrations only where provider terms permit them, keeping account choice and model-sending consent human-only and per profile.
5. Cross-device agent requests and team chats at scale. Extend two-machine proof to offline delivery, sleep and wake, revoked devices, multi-agent swarms across machines, and shared team chats that never publish private context retroactively. Track open delivery and context issues such as [#43](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/43) and [#44](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/44) to verified closure.
6. Measured performance and resource reporting. Measure cold start, idle CPU, memory footprint, and bundle size against Team `0.1.0-dev.23` on named hardware and publish the measured ratios and budgets (#31). Faster and lighter targets are directions; only measured results appear in release notes.
7. Community readiness. Keep a listing-ready build without telemetry code and with the approved directory display name ready, and run public issue and pull request triage under [GOVERNANCE.md](GOVERNANCE.md) and [SUPPORT.md](SUPPORT.md).

## Later: 1.0

A 1.0 release is the point at which local and team data formats and public agent interfaces carry a stability commitment.

1. Stable data and migration contract. Freeze documented record schemas in `Orbit-Ob/`, document one-way upgrade and downgrade behavior, and publish a written policy for which historical versions migrate automatically and which require an intermediate release.
2. Complete core workflows without experimental gaps. Close remaining high-risk functional issues across tasks, boards and dependency graphs, passage comments and anchors, human-only review and decisions, rich text and interactive blocks, diagrams, citations, cards, and PDF, Word, and Markdown export; resolve known narrow-pane and geometry defects tracked under [#41](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/41).
3. Verified platform matrix on physical devices. macOS and Windows verified on release packages; iPhone and iPad verified on the owner's physical devices with the ten-step acceptance list recorded; mobile limitations stated per feature rather than discovered by users.
4. Stable external agent interfaces. Keep the three MCP-facing tools (`help`, `read`, and `change`), the desktop CLI entry `obsidian orbit:request`, and the bilingual skills in `Obsidian/orbit/skills/` versioned with documented deprecation rules and permission codes.
5. Release version change with approval. Change `orbitVersion`, release-policy tests, and documentation together to admit the approved 1.0 version string (for example `1.0.0`), only with `@yhyfhgs`'s explicit written version approval. Tag the stable merge commit on `main` and publish bilingual release notes.

## Not planned

- Maintaining separate Team and Personal packages, per-plugin installers, or concurrent dual-edition writers in one vault.
- Supporting Obsidian older than `1.15.0`, or auto-migrating earliest legacy stores such as `Orbit/store-v1.json` and `.orbit-personal-v1` (rejected by preflight in favor of manual backup and intermediate steps).
- Active Android development or emulator testing while the owner's pause remains in force.
- Letting agents cast final review verdicts, grant model-sending consent, or confirm mass deletions on behalf of a person.
- Copying the architecture of the closed `0.2.0` experiment; legacy docs and code serve only as migration and behavior reference.
