# Orbit in Obsidian for maintainers

English | [简体中文](maintainers.zh-CN.md)

This handbook is for people who set up and administer a shared **team workspace** inside Orbit in Obsidian. It covers authority, protected paths, updates, cleanups, offboarding, and incident handling. Maintaining the open-source repository on GitHub is a separate role: its roster lives in root [MAINTAINERS.md](../MAINTAINERS.md) and its rules in [GOVERNANCE.md](../GOVERNANCE.md). Guides for individual contributors working in a shared vault are indexed on [Team guide](team.md).

> Preview safety: administer team workspaces only on synthetic test vaults during the preview. Require head-specific review and a verified build for any package you ask your group to install, and never trust plugin files carried only by Git sync.

<!-- guide:start -->
## Start here

| Page | Question |
| --- | --- |
| [Set up a team space](guide/lead-start.md) | How do I make a vault for a team and get everybody in? |
| [Say who may change what](guide/lead-rules.md) | How do I protect folders and files, and what can't be prevented? |
| [Keep the team space healthy](guide/lead-care.md) | How do I update everybody, and repair what broke? |

## For maintainers

| Page | Question |
| --- | --- |
| [Set up a team space](guide/lead-start.md) | How do I make a vault for a team and get everybody in? |
| [Say who may change what](guide/lead-rules.md) | How do I protect folders and files, and what can't be prevented? |
| [Set something for everybody](guide/lead-settings.md) | How do I share settings, looks and plugins with the team, or lock them? |
| [Keep the team space healthy](guide/lead-care.md) | How do I update everybody, and repair what broke? |

## Team guide pages

### In a team space

| Page | Question |
| --- | --- |
| [Share tasks](guide/share-tasks.md) | How do I give somebody a task, and who says that it is done? |
| [Talk with the others](guide/talk.md) | How do I reach somebody, and where do I read the answer? |
| [Join a team](guide/join.md) | How do I get in, and what do the others see of me? |
| [Write in one vault](guide/together.md) | What happens when two of us change the same note, and why may I not edit this one? |
| [Decide together](guide/vote.md) | How does the team vote, and when does a vote count? |
| [Have a note approved](guide/review.md) | How does a note get its approval, and what ends it? |
| [Ask somebody else's agent](guide/others-agents.md) | How do I give work to an agent on another person's computer? |
| [See what the team did](guide/team-done.md) | What happened while I was away? |
<!-- guide:end -->

## Maintainer responsibilities and boundaries

Three different authorities meet around a shared vault. Keeping them separate prevents dangerous assumptions:

| Authority | What it controls | What it does not control |
| --- | --- | --- |
| Vault **Maintainer** (listed in team roster `guard.maintainers`) | Team settings, shared policies, protected paths, folder edit rules, team startup list, team GitHub repository bindings, shared Obsidian configuration files, and obsolete-file cleanup. | Cannot read a person's device-only private records, change another person's personal startup list or saved view, take back someone's review decision, grant model-sending consent for someone else, or revoke GitHub repository access. |
| Single **Super administrator** | Everything a maintainer can do, plus opening **Hand over maintainers** to add or remove maintainers and **Transfer authority** to hand over super-administrator status. | Same data-privacy and human-only decision limits as above; authority is recorded in signed team records, not by self-declaration. |
| GitHub **Repository maintainer** (roster in [MAINTAINERS.md](../MAINTAINERS.md)) | Source code merges to `next`, labels and issues, releases, and repository governance on GitHub. | Has no automatic authority inside any team's vault, and no right to read private vault content because they maintain the code. |

Before asking your team to rely on a maintainer action, verify these hard limits in current behavior:

- Device removal in Orbit stops agent requests after removal syncs; it never deletes files already cloned on another machine and never revokes GitHub credentials. File access ends only when you also revoke repository access on your Git host.
- Folder rules apply inside Orbit and hold unauthorized Git sync edits on desktop. They cannot stop someone with filesystem or shell access from editing files with another editor or pushing from another Git program.
- An agent never approves a review on a person's behalf (`review.people-decide`), never grants model-sending consent (`model.create-consent` has `agent: "never"`), and never confirms a mass-deletion batch.

## First-day setup checklist

1. **Verify Git topology and ignore rules.** Vault root is a Git repository root with a configured remote and pushed branch. Every computer uses a full clone, not shallow. `Orbit-Ob/` is tracked for shared logs while `/Orbit-Ob/private/` and legacy `/Orbit/private/` are explicitly ignored by specific rules. Obsidian Sync is disconnected from this vault so Git sync is not blocked.
2. **Verify your own device and maintainer standing.** Compare codes under **Identity and devices** with another confirmed maintainer so your device is confirmed on both sides. Confirm the team roster in `guard.maintainers` shows the right people and that only one verified **Super administrator** holds handover authority.
3. **Pin signing trust correctly.** Trusted maintainer keys come from signed team records (`guard.signers`) and are pinned on each device in `guard.signer-pin`; do not paste signing keys from chat messages. If you turn on signed maintainer edits or **Check protection before Git commits**, test SSH commit signing on each maintainer's computer, remembering that phones verify via signed device keys and do not run Git hooks or SSH signing.
4. **Set protection before inviting everyone.** Choose folder owners in **Who can edit…**, decide deliberately between reminder mode and **Enforce folder edit rules**, add **Protected paths** (for example root instruction or tooling files), and decide whether **Restrict top-level folders to maintainers** fits your workflow. Add fallback protections for a vault whose legacy policy files are still unproven: unproven policies restrict edits rather than silently granting everyone write access.
5. **Confirm private-folder policy.** Check **Additional private folder** in **Sync and backup** (maintainer-only, default none). Resetting it to default does not pause uploads, but an unreadable legacy protection file pauses uploads until a maintainer confirms a folder or confirms none. Test with a synthetic secret file that it stays on the machine or lands under the verified private folder — never use a real secret as a test probe.
6. **Set mass-deletion limits on every device.** Review **Mass-deletion limit** (`guard.deletion-limit`, default 100 per 10 minutes, range 0 to 100). In the current settings UI this saves to **On all your devices** (personal layer), not the team layer, so ask each member to set an appropriate limit on their own account and verify the lowest applicable limit behavior in a disposable clone.

## Sharing Obsidian settings and appearance

Maintainers can share scrubbed Obsidian configuration files through `config.share-obsidian` (team maintainer scope, `agent: "asks"`, so an agent must ask before running it). Accepted kinds are `config`, `snippet`, and `theme`; content is capped at 500,000 characters. Orbit removes a defined set of sensitive fields and returns them in `removed` alongside `path`.

Treat that return value as a review checklist, not a formality:

- Open the shared file in the team view and read `removed` to confirm what was stripped. A field outside the built-in scrub list is still in the file.
- Never share raw vault-local plugin data files that contain tokens, local paths, or member-specific accounts unless you have inspected and cleaned the content yourself.
- Members can keep personal appearance adjustments on top of team appearance: Orbit stores device differences in `config.appearance-state` (`overrides`, `base`, `saved`, and `hotkeysBase`), and a member can run **Revert to team appearance** (`config.revert-appearance`) to clear local overrides. Member locks and team suggestions follow the scope labels explained in [Join a team](guide/join.md#what-the-team-sets-and-what-stays-yours).

## Updates and version coordination

Use **Maintenance** → **Version and updates** for any build you ask members to install.

1. Press **Check for updates**. Orbit compares local `main.js`, `manifest.json`, and `styles.css` against official Orbit release metadata, SHA-256 checksums, and minimum Obsidian version. Synced plugin files alone are never treated as trusted, and when the device is offline the check stays offline instead of guessing.
2. Open **Release notes**, **Update guide**, or press **Copy update prompt** under **Notes and guide** so every member reads the same limitations and steps before updating.
3. Once verified new files are in place on a computer, press **Restart when idle**. Orbit restarts only on that person's press, waits for running work and unsent drafts (pausing after a minute with **Keep waiting** and **Cancel restart**), saves open tabs, verifies the files again, and restarts.
4. Before any store or decision-format upgrade, open migration details and read the **device readiness list**: each member's reported build, decision format, store compatibility, tie-breaker, maintainers, and any unreadable files. Decision format 2 requires a compatible device for every member; a store upgrade requires every recently active device to be compatible. Until old active devices update, format upgrades stay blocked and newer records wait for them.
5. Coordinate the team's switch on the same day. Keep the previous plugin archive and a full backup of the vault outside sync until every active device has restarted cleanly and synced.

## Review queues, deletions, and cleanups

- **Incoming commits crossing edit rules.** A maintainer can review incoming Git commits that crossed current edit rules even when the author's GitHub login is unknown. Clearing a reviewed entry records your review without changing files or undoing commits. For files held locally under edit rules, review **Files that aren't in step** on **Sync** and let permissions settle before retrying.
- **Mass deletions and bulk reverts.** Holds apply in either direction when missing files exceed **Mass-deletion limit** in 10 minutes, when a shared record disappears without proof its acts survive compaction, or on bulk returns to earlier versions. Moving one-to-one to another permitted shared path is not a deletion; moving a shared file into a private or Git-ignored folder removes its shared copy while keeping local source. In the sync file list, choose **Restore the files**, **Confirm the deletion**, or (for earlier versions) **Use the server's version** and **Send these changes**. Only a person in the window can confirm, the choice covers only the exact reviewed versions, and any file change or session end requires review again.
- **Items without a current note.** For archived or deleted notes with open items, stopped moves, or expired archived files, Orbit puts one summary entry in the inbox of whoever may decide and sends a new one only when more items appear. Each device computes this on its own without electing a coordinator. Members can use **Open items and files needing attention** under **Archive, trash and attachments** in settings to Archive or Keep an orphaned item, retry a stopped move, or open archived and deleted files to **Restore**.
- **Undo and permanent removal.** Undo checks current rules and leaves newer field values untouched; an agent can undo only its own changes. Records erased permanently cannot be restored, and locally erased-record cleanup also clears follow-up questions, proposals, and change plans on that device for the affected requests. Neither undo nor deletion removes already-pushed text from Git history on a remote server.

## Cleaning up obsolete shared files

After migration has finished, sync is settled, active devices are compatible, and you are on a computer with Git sync:

1. Open **Maintenance**, expand the advanced tools, and press **Review files** beside **Obsolete shared files**.
2. Inspect the listed paths and sizes. Orbit targets retired indexes and silent device markers — never notes or live settings.
3. Press **Remove in one commit** to remove only that unchanged set from the shared branch while sync is held.
4. If files, device activity, permissions, or the branch change before confirmation, or the preview expires, review the set again instead of forcing the old preview. Notes, records, settings, unsynced changes, and local copies stay in place, and Git history keeps a copy of removed markers.

## Offboarding a departing member or lost device

Follow the full sequence in [Keep the team space healthy](guide/lead-care.md#when-somebody-leaves); partial steps leave access paths open:

1. Open **Identity and devices**, choose **Show members**, and mark the person with **Has left the team**. This mark by itself does not stop their devices.
2. Under **Identity and devices**, press **Remove** on each of their devices. Removal stops the device here at once and on every other device that trusts yours after syncing. Under **Removed**, Orbit lists each confirmed device that still lets a removed device in until it syncs; open Orbit on those peers and remove it there too if they do not sync promptly. Everything the member wrote stays, and a device removal cannot be undone even by restoring the person's name.
3. **Revoke GitHub repository access** on GitHub for every removed account so it cannot clone, pull, or push again. Also revoke any shared deploy keys or GitHub personal access tokens that were shared with that machine or person.
4. Reassign their open tasks, review what happens to notes they owned, and transfer maintainer duties before removing their maintainer role. Only the single verified **Super administrator** uses **Hand over maintainers** to remove maintainers or **Transfer authority** to change super administrator.
5. Review remaining devices' trust settings. A removed device that restored from an older backup may show **Paused for other devices** and accept no agent requests until intentionally confirmed again on the genuine machine.

## Diagnostics and security incidents

- **Read local health first.** **Maintenance** shows unreadable-record counts (`system.copy-report` is separate from viewing counts) and offers **Review problem** and **Rebuild caches**. Rebuild caches touches only local indexes, never notes, drafts, settings, or unsynced changes.
- **Export redacted logs safely.** Under **Maintenance** → advanced tools → **Open log** beside **Device log**, review entries with **Search the device log**, then press **Copy for a report**. The clipboard JSON has `version` and up to 500 entries with UTC timestamps, containing only registered step IDs, levels, counts, and durations. Although the log omits note text and paths by construction, read surrounding text you paste with it before posting in a public issue.
- **Suspected private-data push to Git.** Pause Git sync on affected devices (**Pause until I resume**), stop members from pushing, and preserve local evidence without posting private content publicly. Remember that removing a folder from HEAD does not remove it from prior commits, reflogs, forks, or other clones. Coordinate remote history cleanup with repository administrators and affected users in private.
- **Leaked API key or credential.** Have the key owner press **Remove** on the account in Orbit so the key leaves device key storage (if keychain refuses, retry **Try removing again** until the row clears), then revoke or rotate the key on the provider's website. Changing or replacing a key in Orbit automatically invalidates prior model-sending consent.
- **Vulnerability reporting.** Follow private reporting in [.github/SECURITY.md](../.github/SECURITY.md), never public issues. Project targets are acknowledgment within 3 business days, triage and initial plan within 7 days, and private preparation for critical or high fixes targeting 30 days where feasible — best-effort targets, not commercial SLAs.

## Repository engineering, governance, and CI

Repository maintainers and coding agents working on Orbit itself use these pages (all in the source repository):

| Page | What it covers |
| --- | --- |
| [MAINTAINERS.md](../MAINTAINERS.md) and [GOVERNANCE.md](../GOVERNANCE.md) | Active repository roster, zone labels, decision authority, protected changes, and pre-public gates |
| [CONTRIBUTING.md](../CONTRIBUTING.md) and [Checks, hooks, and CI](contributing-checks.md) | Local setup with Git hooks, verification commands, CI jobs, labels, and documentation policy |
| [Architecture](architecture.md) and [Module authoring guide](../Obsidian/orbit/src/kernel/README.md) | Layer boundaries, operation and event contracts, record rules, and build structure |
| [Releases](releases.md) and [Release notes](release-notes/0.1.0-dev.24.md) | Version policy, tag rules, release checks, draft workflow, and honest verification status |
| [SUPPORT.md](../SUPPORT.md) and [AGENTS.md](../AGENTS.md) | Support and security channels, platform status, and coding-agent rules |
| Generated docs commands | Run `npm run docs` to regenerate the guide index between the guide markers on entry pages, and `npm run docs:reference` to regenerate reference pages from declarations; never hand-edit generated blocks |

Key repository rules to enforce in reviews: branch from `next` and merge with merge commits; keep changes focused with tests beside behavior changes; ship English and complete Simplified Chinese pairs in the same commit and record visible changes under Unreleased in both changelogs; require genuine non-skipped CI on the release commit; and require head-specific independent review on protected changes to data, rights, sync, privacy, migration, or spend. Never edit files inside `.gitignore` managed blocks outside Orbit's own update flow without running sync checks afterward.

## Legacy multi-plugin archive

Pages below are retained **only** so migration readers and historical links resolve. They describe retired multi-plugin code, not unified Orbit behavior. The [Archive index](archive/README.md) lists replacements for each topic.

| Legacy page (archived) | Original topic |
| --- | --- |
| [Legacy bridge reference](archive/legacy-dev23/agent-orbit-collab/agent-bridge-reference.md) | Requests to the retired `agent.mjs` bridge |
| [Legacy architecture](archive/legacy-dev23/agent-orbit-collab/architecture.md) | Multi-plugin package layout and bundling |
| [Legacy platform notes](archive/legacy-dev23/agent-orbit-collab/platform-notes.md) | Observed legacy Obsidian, Electron, and Git behaviors |
| [Legacy store contract](archive/legacy-dev23/agent-orbit-collab/contract/store.md) | Old storage locations and retention rules |
| [Legacy team files](archive/legacy-dev23/agent-orbit-collab/contract/team-files.md) | Old shared settings, protected files, and maintainer trust |
| [Legacy member maintainer guide](archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/maintainers.md) | Retired 10-plugin maintainer handbook |

Shared legacy packages kept beside `Obsidian/orbit/` with archived banners on retired packages: [Orbit Collab Core](../Obsidian/orbit-collab-core/README.md), [Orbit Core](../Obsidian/orbit-core/README.md), and [Test kit](../Obsidian/orbit-testkit/README.md). Active unified source lives only in [Obsidian/orbit/](../Obsidian/orbit/).
