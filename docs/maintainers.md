# Maintaining a team workspace in Orbit

English | [简体中文](maintainers.zh-CN.md)

To set up a shared vault, start with [team setup](guide/lead-start.md). For an existing team, check [who can change what](#maintainer-responsibilities-and-boundaries) before inviting people or changing access. Members can use the [team guide](team.md). If you maintain Orbit's source code on GitHub, see the [repository guides](#repository-engineering-governance-and-ci).

> During the preview, use only a synthetic test vault. Ask members to install only a verified build reviewed at its exact commit. Git sync alone does not establish that plugin files are trustworthy.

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

A workspace maintainer manages team settings, policies, protected paths, folder rules, the team startup list, GitHub repository connections, shared Obsidian configuration, and obsolete files. Check the roster in `guard.maintainers`.

A team has one verified **Super administrator**. Only that person can open **Hand over maintainers** to add or remove maintainers or use **Transfer authority** to name a successor. These powers come from signed team records. Maintaining Orbit's GitHub repository grants no access to a team's vault.

Neither workspace maintainers nor the super administrator can read another person's device-only records, change their personal startup list or saved views, withdraw their review decision, or consent to sending their data to a model. Agents cannot give a final review verdict, grant that consent, or confirm mass deletion.

Folder rules apply inside Orbit. On desktop, Orbit can hold incoming Git changes that violate them. They cannot prevent someone with file or shell access from editing or pushing through another program. Removing a device in Orbit does not revoke GitHub access or erase an existing clone.

## Before inviting the team

1. Use a full clone on every computer. The vault folder must be the Git repository root, with a remote and a pushed branch. Disconnect Obsidian Sync for this vault before enabling Git sync.
2. Track the shared records under `Orbit-Ob/`. Explicitly ignore `/Orbit-Ob/private/` and the older `/Orbit/private/`. Use **Update Orbit .gitignore rules** for Orbit's managed block. If you edited it by hand, run the sync check before committing.
3. In **Identity and devices**, [compare device codes](guide/lead-start.md#confirm-their-devices) with another confirmed maintainer when available. Confirm each other's devices and check the roster. Use the signed team keys in `guard.signers`, pinned per device in `guard.signer-pin`. Never copy signing keys from a chat.
4. In Orbit settings, open **Team**, then **Protection rules and signing**. Set **Protected paths** for files such as root instructions and tool configuration. Decide whether to **Restrict top-level folders to maintainers**. If you require signed edits or enable **Check protection before Git commits**, test SSH commit signing on each maintainer's computer. Phones verify device signatures but do not run Git hooks or sign commits with SSH.
5. Open **Who can edit…** from a folder or note menu. Assign folder owners and choose reminders or **Enforce folder edit rules**. Until Orbit can verify earlier policies, it restricts edits. See [folder rules and exceptions](guide/lead-rules.md).

### Private folders and deletion limits

In **Sync and backup**, only a maintainer can set **Additional private folder**. The default is none. Resetting to that default does not pause uploads. If the choice is unconfirmed, choices conflict, or an older protection file cannot be read, resolve the problem and confirm a folder or explicitly choose none. Uploads wait; incoming changes can still arrive. Test with a dummy file, never a real secret, and verify that it stays private.

Have each member check **Mass-deletion limit** in the same settings. Its scope is **On all your devices**: `guard.deletion-limit` belongs to the person, not the team. The default is 100 files in 10 minutes, adjustable from 0 to 100. Test the lowest applicable limit in a disposable clone.

## Sharing Obsidian settings and appearance

Before sharing, inspect and clean the file yourself. Remove tokens, local paths, and personal accounts from plugin data. Orbit strips only fields on its built-in list.

A maintainer can share `config`, `snippet`, or `theme` content up to 500,000 characters with `config.share-obsidian`. An agent must ask first. Check the returned `path` and `removed` list against the shared file to see what remains.

Members can keep their own appearance adjustments or choose **Revert to team appearance** (`config.revert-appearance`). Orbit stores local differences in `config.appearance-state` (`overrides`, `base`, `saved`, `hotkeysBase`). See [which settings a team can lock](guide/join.md#what-the-team-sets-and-what-stays-yours).

## Updates and version coordination

Schedule the switch for the same day. Keep the previous plugin archive and a full vault backup outside sync until every active device has restarted and synced.

1. In **Maintenance**, open **Version and updates** and follow [the update steps](guide/lead-care.md#bring-a-new-version-to-everybody). Each member must verify the installed files and request their own restart. An offline check cannot establish that an update is available.
2. Before changing formats, review migration details for each device's build, decision format, and store compatibility. Check the tie-breaker, maintainers, and unreadable files.
3. Decision format 2 needs a compatible device for every member. A store upgrade needs every recently active device to be compatible. Wait for older devices to update; newer records and format changes wait too.

## When sync holds a change

- For an incoming commit that crossed an edit rule, a maintainer may record a review even if the GitHub login is unknown. Clearing the entry neither changes files nor undoes the commit. In **Sync**, check **Files that aren't in step**. Resolve the permissions before retrying.
- Git sync pauses deletions or bulk reversions in either direction when they exceed the limit. It also pauses if a shared record disappears without proof that its operations survived compaction. A move to another permitted shared path is not a deletion. A move to a private or ignored folder removes the shared copy but keeps the local file.
- [Review the affected versions](guide/lead-care.md#bring-back-what-was-deleted) before restoring files or confirming a batch. Only a person can confirm in the window. Review again if any file changes or the session ends.

## Cleaning up obsolete shared files

After migration, wait for sync to settle and check that active devices are compatible. Follow [the cleanup steps](guide/lead-care.md#clean-up) on a computer with Git sync. Review paths and sizes before removing retired indexes and inactive device markers in one commit. If the preview expires or files, permissions, device activity, or the branch change, preview again. Notes, records, settings, unsynced changes, and local copies remain. Git history retains the removed markers.

For inbox reminders about items without notes, stopped moves, or expired archives, open **Archive, trash and attachments** in settings and choose **Items and files to decide about**. Archive or keep the item, retry the move, or open the archived or deleted file and choose **Restore**.

Undo checks current permissions and preserves newer field values. Agents can undo only their own changes. Permanent erasure cannot be undone. Local cleanup also removes follow-up questions, proposals, and change plans for the affected requests on that device. Neither undo nor deletion removes text from remote Git history.

## Offboarding a departing member or lost device

1. If someone leaves, [mark their departure and remove each device](guide/lead-care.md#when-somebody-leaves). The mark alone does not stop requests. For a lost device, remove just that device in **Identity and devices**. Everything written on it remains. Restoring a name does not undo removal.
2. Removal stops agent requests here immediately. Other devices that trust yours follow after sync. Check **Removed** for peers that still accept requests and remove the device there too if sync is delayed.
3. Revoke the affected accounts' repository access on GitHub and revoke any shared deploy keys or access tokens. Existing clones remain readable.
4. Reassign open tasks, note ownership, and maintainer duties before removing a maintainer. Arrange the handover with the super administrator.
5. Check which devices remain trusted. After a backup is restored, Orbit may show **Paused for other devices** and refuse agent requests. Use **Confirm this device** only on the restored device after verifying it and its owner.

## Diagnostics and security incidents

- In **Maintenance**, check unreadable records and choose **Review problem**. **Rebuild caches** rebuilds local indexes only, leaving notes, drafts, settings, and unsynced changes intact.
- To inspect the **Device log**, expand the advanced tools, choose **Open log**, and use **Search the device log**. Only a person can choose **Copy for a report** (`system.copy-report`). The clipboard JSON includes `version` and up to 500 UTC-stamped entries with step IDs, levels, counts, and durations. It omits note text and paths. Check any surrounding text before posting.
- If private data reached Git, choose **Pause until I resume** on affected devices. Ask members to stop pushing and preserve evidence locally. Removing the latest copy leaves earlier commits, reflogs, forks, and clones. Coordinate any history cleanup privately with repository administrators and the people affected.
- If a key leaked, have its owner revoke or rotate it with the provider. In Orbit, choose **Remove** on the account. If key storage refuses, use **Try removing again** until the row clears. Changing or replacing the key invalidates earlier consent to send data to the model.
- Report vulnerabilities [privately](../.github/SECURITY.md), never in a public issue. The project aims to acknowledge reports within 3 business days, assess them and propose a plan within 7 days, and prepare critical or high-severity fixes privately within 30 days where feasible. These are targets, not guarantees.

## Repository engineering, governance, and CI

For Orbit's source repository, see the [roster](../MAINTAINERS.md), [governance](../GOVERNANCE.md), [contributor guide](../CONTRIBUTING.md), and [checks and CI](contributing-checks.md). For development and support, see [architecture](architecture.md), [module authoring](../Obsidian/orbit/src/kernel/README.md), [releases](releases.md), [release notes](release-notes/0.1.0-dev.24.md), [support](../SUPPORT.md), and [coding agent instructions](../AGENTS.md).

## Legacy multi-plugin archive

Use the archive index at `docs/archive/README.md` to find current replacements. The following snapshots describe retired plugins, not current behavior.

| Legacy page (archived) | Original topic |
| --- | --- |
| Legacy bridge reference (`docs/archive/legacy-dev23/agent-orbit-collab/agent-bridge-reference.md`) | Requests to the retired `agent.mjs` bridge |
| Legacy architecture (`docs/archive/legacy-dev23/agent-orbit-collab/architecture.md`) | Multi-plugin package layout and bundling |
| Legacy platform notes (`docs/archive/legacy-dev23/agent-orbit-collab/platform-notes.md`) | Observed legacy Obsidian, Electron, and Git behaviors |
| Legacy store contract (`docs/archive/legacy-dev23/agent-orbit-collab/contract/store.md`) | Old storage locations and retention rules |
| Legacy team files (`docs/archive/legacy-dev23/agent-orbit-collab/contract/team-files.md`) | Old shared settings, protected files, and maintainer trust |
| Legacy member maintainer guide (`docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/maintainers.md`) | Retired 10-plugin maintainer handbook |

Legacy packages kept for migration and tests: [Orbit Collab Core](../Obsidian/orbit-collab-core/README.md), [Orbit Core](../Obsidian/orbit-core/README.md), and [Test kit](../Obsidian/orbit-testkit/README.md). The [current plugin](../Obsidian/orbit/) is separate.
