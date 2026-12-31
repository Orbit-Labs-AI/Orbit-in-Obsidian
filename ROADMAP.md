---
added: 2026-12-29
updated: 2026-12-30
---

# Roadmap

English | [简体中文](ROADMAP.zh-CN.md)

This page says what comes after `0.1.0-dev.24`, in order, and what has to be true before a step counts as done. It promises no dates. The work is tracked in the [development milestone](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1) on GitHub.

"Public beta" and "1.0" are names of stages. A version number such as `1.0.0` needs the owner's written approval first; until then, versions stay at `0.1`.

## Now: trying out 0.1.0-dev.24

`0.1.0-dev.24` brings the Team and the Personal edition together in one plugin. The [release notes](docs/release-notes/0.1.0-dev.24.md) say what it does and what it can't do yet. Four things are open before the public beta:

1. Take over vaults from `0.1.0-dev.23` and Personal `0.0.12`. Old decisions with their votes and the signing keys a device trusted are not taken over, and the switch of a whole team is not proven. This step is done when copies of vaults of both kinds have switched without losing a setting, draft, comment, review, task date or link, and a person has compared them. See [Update and migrate](docs/update.md).
2. Use it on real devices. Nobody has tried this version on a physical iPhone, iPad or Windows computer. This step is done when one person has gone through the first steps, a task, a comment, a sync and an export on each of them.
3. Use it with real accounts. The automated checks never call the account of a model provider. This step is done when AlphainO has answered with an API key of each provider we name and with each subscription that Pi offers.
4. Finish verifying opt-in usage data end to end. The `0.1.0-dev.24` direct release packages include the opt-in sender targeting https://pulse.fhxgs.cc/v1/days (off by default until turned on under Settings → Orbit in Obsidian → **Maintenance** → **Send usage data**; community and default `npm run build` packages contain no sender). Complete live opt-in/opt-out verification and release registration on the receiver. See [Privacy](docs/privacy.md#usage-data).

## Next: public beta

The public beta begins when the repository is public and people outside the project can install Orbit safely by following the documentation.

1. Close the seven [gates before publication](GOVERNANCE.md#pre-public-release-gates), from the origin of adapted code to the owner's written approval.
2. Install the release package on clean computers with macOS and Windows and state in [Support](SUPPORT.md#platform-status) exactly what was tried. For Linux, state which checks ran and which did not.
3. Confirm on physical devices what an iPhone and an iPad do themselves, what they receive through Obsidian Sync and what stays on a computer. [What works where](docs/reference/platforms.md) lists this for every function. Android stays paused until the owner resumes it.
4. Offer AlphainO more ways to sign in. Today it takes API keys, a model server of your own and, on a computer, a subscription in Pi. Others follow only where a provider's terms allow them, and a person always chooses the account and agrees to sending.
5. Prove requests between devices and shared team chats in daily use: with devices that are offline, asleep or removed, and with several agents on several computers. Nothing private may reach a shared chat, not even later.
6. Measure start-up, processor load at rest, memory and size against `0.1.0-dev.23` on named hardware, and publish the numbers.
7. Prepare the build for Obsidian's community directory, without a sender for usage data and under a name the directory accepts. Then handle public issues and pull requests as [Governance](GOVERNANCE.md) and [Support](SUPPORT.md) describe.

## Later: 1.0

From 1.0 on, the formats of the stored data and the interfaces for other agents stay compatible.

1. Freeze the documented records in `Orbit-Ob/`, describe how to update and how to go back, and say which earlier versions are taken over directly and which need a step in between.
2. Close the remaining serious defects in tasks, board, comments, review, decisions, writing, search, citations and export, and in every view at every supported size.
3. Verify the release package on macOS and Windows and on the owner's own iPhone and iPad, and say for each function where it has limits.
4. Give versions to the three tools for other agents (`help`, `read` and `change`), to the entry `obsidian orbit:request` on a computer and to the skills in `Obsidian/orbit/skills/`, with rules for retiring an older form.
5. Change the version check, its tests and the documentation together once `@yhyfhgs` has approved the version in writing. Then tag the merge commit on `main` and publish the release notes in both languages.

## Not planned

- Separate packages or installers for teams and single persons, and old and new plugins writing in one vault at the same time.
- Obsidian older than `1.15.0`, and the automatic takeover of the earliest stores `Orbit/store-v1.json` and `.orbit-personal-v1`. Orbit stops there and asks for a backup and a step in between.
- Work on Android while the owner's pause lasts.
- Agents that give the final verdict of a review, agree to sending content to a model or confirm the deletion of many files in place of a person.
- The architecture of the ended `0.2.0` experiment. Its code and documents serve only as a reference for takeover and behavior.
