# Chapter 2: Devices, history and access

English | [简体中文](02-sync-history-security.zh-CN.md)

A personal workspace can stay on one device or sync through Obsidian Sync or Git. A team workspace requires Git. If two devices edit the same sentence, you can compare the versions before deciding what to keep. If the change has already synced, [edit history](#edit-history-history) can help you recover the original wording.

<!-- markdownlint-disable MD033 -->
<!-- picture: sync -->
<p align="center">
  <img src="../assets/readme/plate-sync-en.png" alt="Git sync reports one conflict in the autumn report. The conflict card offers the current text, the alternative or both. Edit history compares a saved version with its predecessor and offers to restore it." width="100%"><br>
  <em>Resolve a conflict on the left, or compare saved versions on the right.</em>
</p>
<!-- markdownlint-enable MD033 -->

Set up Obsidian Sync in Obsidian. On a computer, Orbit's **Sync and backup** page has separate **Git sync** and **Live backup with Git** switches. These are common combinations of those settings.

| What you need | Setup | Limit |
| --- | --- | --- |
| Work locally | Leave sync and backup off. | No transfers. Existing files and history stay in place. |
| Write on a phone, tablet and computer | Use Obsidian Sync in a personal workspace. | No Git history. Check [file types](#obsidian-sync-obsidian-sync) and [private folders](#protection-guard). |
| Share a Git repository across computers | Use Git sync. This is the team setup. | No mobile Git. Do not use Obsidian Sync as a second sync method. |
| Sync to mobile and keep a Git copy | Use Obsidian Sync plus Git backup on a computer in a personal workspace. | Backup pushes to a separate branch and never pulls edits into the vault. |


## The modules of this chapter

| Module | What it does | Can you turn it off? | Guide |
| --- | --- | --- | --- |
| [Sync and backup (`sync`)](#sync-and-backup-sync) | Merges changes and reports conflicts and delivery status. | Yes | [Sync devices](../guide/devices.md) |
| [Obsidian Sync (`obsidian-sync`)](#obsidian-sync-obsidian-sync) | Reports sync limits and can change two settings with your permission. | Yes, personal only | [Sync devices](../guide/devices.md) |
| [Git (`git`)](#git-git) | Syncs or backs up files and lists saved states and worktrees. | Yes | [Sync devices](../guide/devices.md) |
| [Edit history (`history`)](#edit-history-history) | Compares and restores versions across sources. | Yes | [Recover text](../guide/versions.md) |
| [Accounts (`auth`)](#accounts-auth) | Connects model providers and GitHub. | Yes | [Models and costs](../guide/models.md) |
| [Identity (`identity`)](#identity-identity) | Identifies people, devices and agents and manages groups. | No | [Join a team](../guide/join.md) |
| [Permissions (`access`)](#permissions-access) | Checks edit rights and enforces locks. | No | [Write together](../guide/together.md) |
| [Protection (`guard`)](#protection-guard) | Checks private paths, mass deletions and maintainer authority. | No | [Set team rules](../guide/lead-rules.md) |

## How they work together

On the train, Lin Xiao edits a sentence in her autumn survey report and adds an item to a numbered list on her offline laptop. Before reconnecting the laptop, she shortens the same sentence on her phone and adds a tag. She uses Obsidian Sync with other file types and conflict copies enabled, plus Git backup on the laptop. She has excluded her private receipts folder on both devices.

When the laptop reconnects, the note and shared Orbit records sync. Orbit compares both versions with the original. The new tag and list item survive, the list is renumbered and the two versions of the sentence remain available for comparison.

```mermaid
sequenceDiagram
  participant L as Laptop
  participant P as Phone
  participant S as Obsidian Sync
  participant G as Git backup
  Note over L,P: Receipts excluded in Obsidian Sync on both devices
  L->>L: Edit sentence and list offline
  P->>S: Send shorter sentence and tag
  L->>S: Reconnect and sync
  S-->>L: Supply the conflict copy
  L->>L: Keep the tag and list item, compare the sentence
  L->>G: Back up approved changes on a separate branch
```

Lin opens **Review sync conflicts** or the prompt on the sync page. The card names her devices and marks word-level differences. A unique match appears first under **In the file now**. If she has kept writing, **Now in the note** includes the newest text. She can **Open side by side**, then choose **Keep what is in the file**, **Use the other version** or **Keep both**.

Orbit rechecks the passage and her edit rights, saves a [local copy](#protection-guard) and replaces only the disputed text. Her laptop backs up approved changes to Git. To recover a sentence from before either edit, she opens **Show the history of this note** and compares a saved version with the current note.

## Sync and backup (`sync`)

The sync page and status bar show what is still local, committed or delivered. Other modules receive the same status, conflicts, holds and notifications before and after a pull. On computers, incoming notes and canvases go through the editor's write queue. If a file needs another attempt, the page explains why.

### What merges automatically

Orbit combines edits to separate passages, preserving table rows and paragraph breaks. It renumbers list additions; choosing one version can restore its original numbering. Properties merge by key. Simple lists combine and the later timestamp wins. Duplicate keys or different quoted values for one key require a choice but do not block body edits.

Canvas and JSON files merge by key and by stable object IDs in arrays. An open canvas keeps its undo history. If you are dragging, saving or editing a card, Orbit defers the write and may ask you to close the canvas.

Orbit merges derived store files automatically. On shared task pages it verifies and reuses the generated section while merging surrounding or older text without changing task records. In team reviews, a request for changes takes precedence over a simultaneous approval.

### What needs a decision

A conflict follows its note across moves and renames, even if another note takes the old path. Orbit keeps both versions, retries interrupted comparisons and asks once per pair. If devices make different choices offline, you see both choices. For images, PDFs and whole-file conflicts, the competing copy sits beside the original with its name and time. Orbit also recognizes conflict copies from Obsidian Sync.

**Files that aren't in step** lists files that cannot be shared. **Files for you to decide** lists versions that need a decision. Orbit leaves the old `Collaboration/` and `Agent/collaboration/` folders untouched; it does not scan or write them.

| Why a file is held | What happens |
| --- | --- |
| Over 50 MB, executable, symbolic link or name Windows rejects | Kept locally with the reason beside the path |
| Hidden folder, dot file, Git-ignored file or Git filter/LFS rewrite | Held locally; line endings hold a file only if Git changes bytes |
| Private work with an unverified sync method | Orbit checks the method before saving and does not send the file. |
| A note suddenly becomes empty | **Send this version** sends your copy. **Use the other version** restores the server copy and keeps [a local copy](#protection-guard) of yours. |

### Pauses and retries

While offline, changes stay local. Orbit retries at intervals from 10 seconds to 5 minutes and interrupts a transfer stalled for 20 seconds. It retries immediately when the window regains focus, the network returns or the computer wakes. If you pause indefinitely, the panel and status bar warn you after 24 hours.

An archive or migration can wait for sync to finish, then hold a batch so that an interruption does not send a partial change. The panel names the unfinished operation. Let it finish, retry it or select **Resume sync**.

Before sending, Orbit reads incoming records and checks the exact content against protection rules. It recovers concurrent saves and keeps displaced versions for you to compare. If this device's sync settings are damaged, Git stays off. Inspect the original bytes on the sync page before choosing how to recover.

### Alone and on a phone

**Editing now** appears in the note header and desktop status bar for 3 minutes without locking the note. A personal workspace shows only your other devices and agents and hides team controls. A team workspace distinguishes other members from your own devices.

Phones lack a status bar, so open sync from the command palette. Phones and tablets handle conflicts through Obsidian Sync copies and shared records. On a computer, only one window can hold the vault lock. A waiting window distinguishes a lock from disabled Git or an unsupported volume.

### What an agent can do

Agents can run routine transfers and place or release holds. Conflict, branch, bulk file and device recovery choices require confirmation of the proposed changes. Only you can close a held batch after checking it or record a sync choice on this device.

| Purpose | Operations |
| --- | --- |
| Read status, delivery, conflicts, held files and presence | `sync.status`, `sync.list-conflicts`, `sync.read-conflict`, `sync.held`, `sync.presence` |
| Send and fetch, pause or resume, report editing | `sync.now`, `sync.pause`, `sync.resume`, `sync.mark-editing` |
| Hold a batch, release it or check sync is settled | `sync.hold`, `sync.release`, `sync.settle` |
| Propose conflict, branch or file choices for confirmation | `sync.resolve-conflict`, `sync.keep-branch`, `sync.follow-again`, `sync.take-held`, `sync.choose` |
| Choose sync again on a computer, with confirmation | `sync.choose-device` |
| Close a checked batch or record the choice (person only) | `sync.end-hold`, `sync.record-choice` |
| Open sync or conflict pages | `sync.open`, `sync.show-conflicts` |

Input, results and refusals are in the [sync reference](../reference/sync.md). Git's common stop causes and ways out are explained under [Git](#git-git).

## Obsidian Sync (`obsidian-sync`)

In **Sync and backup**, Orbit reports Obsidian Sync status without polling. It checks record digests against current server entries and recognizes both plain and encrypted file lengths. For progress, use Obsidian's sync icon, including on a phone. Normal activity or an unconfigured service needs no warning. If a file exceeds a sync limit or a record is too large for Orbit to display, the page names it so you can reduce, move or exclude it.

Orbit offers two changes, each requiring your consent:

- **Turn on “Sync all other types”** lets shared Orbit records in `Orbit-Ob/log/` sync alongside Markdown notes.
- **Save a separate copy on conflict** lets Obsidian Sync keep both versions for Orbit to compare instead of merging them itself.

Obsidian manages its own excluded folders. Before syncing, check [which folders to exclude](#protection-guard) on each device.

On a new device, [let the first download finish](../guide/devices.md#set-up-obsidian-sync) before writing. Orbit waits while the download is active. After 1 minute of inactivity it starts with a notice, accepts later arrivals and asks about sharing. Private work stays local until Orbit knows who owns it.

[Edit history](#edit-history-history) can use versions from Obsidian Sync alongside other sources.

### What an agent can do

Agents can open Obsidian's Sync settings but cannot change either option.

| Purpose | Operations |
| --- | --- |
| Open Obsidian's Sync settings | `obsidian-sync.open-settings` |
| Turn on other file types or save conflict copies (person only) | `obsidian-sync.enable-other-types`, `obsidian-sync.enable-conflict-copies` |

Input, results and refusals are in the [Obsidian Sync reference](../reference/obsidian-sync.md).

## Git (`git`)

### Sync between computers

**Git sync** commits, pushes and pulls on one branch. The vault must be the root of a Git repository. Configure a remote, your Git name and email, and push once manually. Under **Sync and backup**, check **Synced Git branch**, **Remote check interval** and **Git executable path**. Orbit requires a supported Git version. Both the configured path and the resolved executable must be outside the vault.

Orbit commits after 3 seconds without typing or 15 seconds of continuous input. Comments, votes, tasks and editing indicators get priority after 0.4 seconds, at most 4 pushes per minute. Generated account state waits 10 minutes and diagnostics 4 hours. An idle vault starts no Git processes until an edit, file change, wake, reconnection or **Sync now**.

Orbit disables and remembers Obsidian Git timers to avoid competing pushes. **Restore Obsidian Git timers** returns control when switching back or after a startup failure. Maintainers can update Orbit's block in `.gitignore` to select which Obsidian files to share. Commit titles can include the time, file count or changed note titles.

### Backup without pulling changes

On a personal computer, **Live backup with Git** pushes approved versions to a separate branch in a repository you choose. It never writes remote edits into the vault. Backup needs separate approval. In a team workspace this switch is hidden. Maintainers set an **Approved Git destination** and publish only its fingerprint.

Orbit checks for an empty remote and clean index before creating the first backup branch. It never silently recreates a missing remote branch. After 6 competing attempts to publish, backup stops. Orbit rescans after a stop and uses its own commit to recover an interrupted upload without overwriting another computer's work.

Use **Back up now** for an immediate backup. **Show Git backups** lists the branch, time, remote confirmation and files omitted. Signed receipts let other devices verify delivery. Phones and tablets can receive data through Obsidian Sync or a shared folder and inspect backup status and receipts, but cannot run Git. A computer's worktree list shows other checkouts and branches without switching yours.

### When a file cannot be replaced

Orbit commits renames reported by Obsidian before the text edits. Case-only renames use a temporary name so comments, tasks and rules follow the note. A folder replaced by a symbolic link stays untouched locally and remotely. If two incoming paths refer to the same file on macOS or Windows, Orbit stops the pull and reports both.

Open files, including those with Windows sharing locks, are retried individually. An untracked file blocking an incoming one moves to a unique local name and stays listed after restart. Orbit recovers interrupted file replacements before comparing changes. It preserves later staged edits and does not mistake a partial pull for your rollback.

**Remove stale Git lock** is available only if the index lock has not changed for 10 minutes and no Git process is running. Orbit checks the lock's identity and inactivity again when you confirm.

### When sync stops

The sync page lists the cause and the next step. See the [troubleshooting guide](../guide/devices.md#when-syncing-stops) for the full list.

- Orbit retries network failures. For a sign-in or permission error, sign in again in your Git client or ask the repository owner for write access.
- Finish or cancel a rebase, merge, cherry-pick or bisect in the program where you started it. For a detached HEAD, return to your usual branch.
- Check for an enclosing Git repository, an unknown SSH host key or Obsidian Sync still running on this vault.
- If you intentionally changed branches or remotes, or the server history changed, **Follow again** saves local commits on a new branch starting with `orbit-kept-` and realigns the current branch with the server without changing working files. **Keep my branch** retries with your commits on the current branch.

On GitHub, **Check GitHub before fetching** makes one API request per check to avoid fetching when the branch tip has not moved.

### What an agent can do

Agents can read backup status and worktrees. Starting a backup or changing Git sync or backup settings needs your confirmation. Only a person can confirm destinations, clear locks, restore timers or rewrite ignore rules.

| Purpose | Operations |
| --- | --- |
| Read backup state, holds and open backup views | `git.backup-status`, `git.list-backup-holds`, `git.open-backups` |
| List saved states and worktrees | `git.list-saved-states`, `git.list-worktrees` |
| Review Git setup and record a confirmed receipt | `git.review`, `git.record-receipt` |
| Back up now, with a person's confirmation | `git.backup-now` |
| Confirm destination, clear lock, restore timers or update ignore rules (person only) | `git.confirm-backup`, `git.clear-lock`, `git.restore-timers`, `git.update-ignore` |

Input, results and refusals are in the [git reference](../reference/git.md). Working with GitHub issues and pull requests after connecting belongs to [the GitHub module](03-tasks-board-workflow.md#github-forge).

## Edit history (`history`)

To recover a paragraph without replacing today's edits, use **Show the history of this note**, the margin button or the file menu. Versions are grouped by local date beside the note title and folder. Compare them within the page or use **Open as new note** to keep a separate copy.

Filter by time or, in a team, by member. Under **More**, use **All sources** to choose a source. **Clear filters** restores filtered entries; **Load more versions** retrieves older ones. Versions that change only properties appear by default. Turning on **Hide property-only**, also under **More**, leaves them in the list, hides properties from comparisons, and shows a notice that only properties changed instead of a diff for such a version.

### Which versions are available

Each entry names its source. All devices can use File recovery snapshots, Obsidian Sync versions (including earlier note names) and local kept copies. Computers can also read Git commits without changing the repository. A shallow clone has only part of the history. If one source is unavailable, the others remain usable. Expand the status below the list to see why.

History checks read access at each earlier path, including for line authors. Moving a note from a restricted folder to a shared one does not give new readers access to its restricted versions. See [Obsidian Sync](#obsidian-sync-obsidian-sync) for sync limits.

**Since last look** marks versions received since the last version you actually saw from each source on this device. A background tab does not count. Late arrivals from someone who edited offline still appear.

### Compare and restore

**With previous** shows what changed in the selected version. On wide screens, **Highlight in the note** locates the passage in today's note or explains why it cannot. **With note now** compares the version with today's text. Wide screens offer **Inline** and **Split** views.

Choose the earlier wording in the comparison to restore just that passage. Other edits and hidden properties stay intact. **Restore this version** replaces the entire note. Versions over 1 MB cannot be displayed or restored.

Orbit checks that the version belongs to this note across any renames and saves a [local copy](#protection-guard) before replacing text. If someone has edited the note since you compared it, select **Refresh** and compare again.

For a version with comments, expand them and select **Open thread** to read [the discussion](05-collaboration-comments-messages.md#comments-comment) beside the original passage. Orbit records the before and after text of task and mention edits, including handwritten changes, for the [task timeline](03-tasks-board-workflow.md#tasks-task).

### What an agent can do

An agent reads versions, diffs and line authors directly, and can open the history view. Restoring a version is an action a person must confirm; recording what a person has already read belongs to the device and the person alone.

| Purpose | Operations |
| --- | --- |
| List versions and read one or two versions | `history.list-versions`, `history.get-version`, `history.get-versions` |
| See line authors and open the history view | `history.get-authors`, `history.open` |
| Restore an earlier version for confirmation | `history.restore` |
| Remember what a person read (person only) | `history.keep-look` |

Input, results and refusals are in the [history reference](../reference/history.md).

## Accounts (`auth`)

Model accounts connect AlphainO to a provider. GitHub accounts give Orbit access to issues and pull requests. Neither is required to manage notes. See [Models](06-alphaino-agent-search-memory.md) for model choice, consent to send text and spending limits.

### Model accounts

Use **Find in settings** to open **Model and accounts** on the Agent page. It lists API keys, local model servers on computers, installed programs and subscriptions such as Pi profiles under **Other agent programs**. Unavailable sign-in methods include a reason.

Select **Connect an account**, choose **Provider**, fill in **Account name** and **API key**, then select **Connect**. Only the person who added the account can use it on this device. Orbit saves the key in Obsidian's secret storage and sends it only to that provider. Keys stay out of settings, notes, shared records, logs and Git.

When you save, Orbit checks the key by requesting the model list or, for OpenRouter, the current key record. It sends no note text and requests no generated answer. On mobile, only Anthropic receives its required direct-browser header.

The provider must accept the key before the account is ready. The row shows **Not checked yet**, **No key in the keychain** or the reason for rejection. You can **Recheck**, **Rename**, or choose **Enter another key** and **Save and check**. Changing the key cancels earlier approvals. Orbit asks again before sending content.

Each Pi subscription profile has a separate directory outside the vault on the computer. AlphainO can answer your questions through that profile. Sign-in and tokens stay with Pi.

Select **Remove** and confirm the account name. Orbit stops its requests and deletes the local key without switching accounts. If deletion fails, removal remains pending until the key is gone. This does not revoke the provider's key. Revoke it on the provider's website if needed.

### GitHub and Git use separate sign-ins

Git sync uses the Git login or SSH keys configured on your computer. For the GitHub tab, use **Open GitHub**, paste a github.com token into **GitHub personal access token** and select **Connect to GitHub**. Computers also support GitHub CLI or an existing Git login if you choose it. On a phone, use a token.

Keep a pasted token for this session only or save it under the account name for automatic connection when the GitHub view opens. Other plugins in the vault can read Obsidian's secret storage. Never paste a token into notes or agent chats. Orbit keeps tokens out of settings, notes, logs, messages and Git and sends CLI or Git tokens only to github.com.

**Disconnect** ends the session, removes the saved pasted token and stops automatic reconnection. To revoke the token itself, use GitHub settings.

In managed or team vaults, connection and publication may wait for identity verification. Orbit shows the status, invalidates stale connections and blocks an unexpected GitHub login unless you allow it on this device. GitHub features receive the host, login, numeric ID and confirmation time without the token or a second sign-in. In a personal workspace, Orbit asks for GitHub only when you open a GitHub feature.

On shared computers, each member has separate connections, recent projects and caches. GitHub caches stay outside the vault and clear on disconnect or account change. GitHub features explain rate limits, rejected tokens and account mismatches. Temporary errors trigger retries starting after 15 seconds and when connectivity returns.

### What an agent can do

Only you can add, change or remove model accounts and keys, or connect and disconnect GitHub. An agent can finish a pending removal only after the key has been deleted.

| Purpose | Operations |
| --- | --- |
| List ways to connect and connected model accounts | `auth.list-ways`, `auth.list-accounts` |
| Check a model account with its provider | `auth.check-account` |
| Finish removing an account after its key is gone | `auth.finish-removal` |
| Add, change or remove model accounts (person only) | `auth.create-account`, `auth.update-account`, `auth.delete-account` |

Input, results and refusals are in the [auth reference](../reference/auth.md). Step-by-step GitHub connection is in [Work with GitHub](../guide/github.md), and the GitHub tab itself belongs to [GitHub](03-tasks-board-workflow.md#github-forge).

## Identity (`identity`)

You do not need an Orbit account. Use **Open identity and devices** or the desktop status bar prompt. On a phone, choose **Identity and devices** in settings or the page title menu. The overview shows your agents, devices, remaining setup steps and local diagnostics. In a team, you can browse members by keyboard to see roles, usernames and who has joined.

### Names and authorship

Set a display name under **My name**. After joining a team, your roster name appears on tasks and comments. An existing GitHub no-reply address can suggest a name. Earlier names remain searchable locally. Neither grants trust or membership.

Orbit checks current, previous and reserved broadcast names. If two people choose the same name offline, it asks for a decision and never redirects an ambiguous mention. You can undo an agent's mistaken rename. A person's avatar uses an initial and a consistent color across devices. Use the name to distinguish people.

Changes identify the verified person and device, not a name supplied by the caller. An agent's byline also names the program, model and operator. Select a name to see the member's role, agents, earlier names, open tasks and mentions. The attribution details identify the device and who associated it with that person.

Normally, for earlier records or records written before this device got a new code, **I wrote that**, **Not me** and **Take it back** change only the displayed name and grant no rights. In a team, when Orbit started this device anew because another copy of the vault used its key, or because the key was lost, and this device still remembers its former key, the question at the top of **Identity and devices** offers **Yes, confirm** instead. Confirming counts those earlier records as yours again, restores the rules you set on this device and lists the comments of your notes again. **Take it back** reverses this and withdraws the trust again. Without that confirmation, choosing an old name links bylines only and restores neither permissions, private records nor drafts.

In a team, Orbit checks the device signature on each batch of shared changes and whether you confirmed the device as the author's. A record without proof remains readable but grants no author rights. Hover over or select the shield for the reason. An open thread shows **Unproven**. If only device confirmation is missing, select **Show the device**. Confirming it clears the shield.

Records from before team setup or imported from an earlier Orbit explain their origin when opened and have no shield. Personal workspaces and private records have no such markings.

### Confirming devices and agent requests

Each device signs its own record in the vault and keeps confirmed and removed device lists outside it. Only the device with the signing key can change its record, even through undo or conflict resolution. A replacement does not inherit trust.

Under **My devices**, compare the code on both screens before selecting **It’s mine** or **Confirm as their device**. Until confirmation, you can keep writing but requests from other devices to your agents wait. Teams can confirm several devices after checking each code and see who else confirmed them.

For remote answers, both devices must confirm each other. Under **Agents here**, select **Allow requests**. The other device lists the agent under **Agents on your other devices**. Its row shows which devices can ask. **Stop answering** pauses replies.

After a backup restore, all signed versions of the agent card must permit replies. If this device was removed elsewhere or its records are older, **Paused for other devices** remains until you select **Confirm this device**. This clears the pause for the device you are using, not its former key. Removed devices stay removed and disabled agents stay off.

### Removing or resetting a device

To remove a waiting device, open **More** on its row. The menu offers **Remove** for your own device, and **Stop trusting on this device** or **Revoke across team** for a colleague's. A confirmed device of your own has a direct **Remove** action on its row; a colleague's confirmed device offers **Stop trusting on this device**, or **Revoke across team** for a super administrator.

Removal cannot be undone. **Stop trusting on this device** affects only this device; **Revoke across team** makes every team device reject the removed device after syncing. Removing your own device stops trust and agent requests here immediately and, after syncing, on your other devices that trust this one. Orbit names devices still accepting the removed one; remove it there too.

Earlier writing and existing file copies remain. For a lost device or departing member, also revoke vault access on GitHub or in the Obsidian account to stop future transfers. Restoring a name cannot undo removal.

Starting this device anew under **Advanced** gives it a new key and comparison code. Your writing and device list remain. Other devices must confirm it again; ask another member to compare the new code. In a team, if this device remembers its former key, the page separately offers to confirm it, as described under [Names and authorship](#names-and-authorship).

After local storage is cleared, choose your earlier identity or **Somebody new**, then **Continue**. Orbit waits for your choice before writing. In a personal workspace, choosing your earlier identity reopens your private records on this device. Local drafts may already be lost. On shared computers, each person's drafts and private records stay separate. The first sign-in can claim the existing area.

Orbit suggests cleanup after 180 days of inactivity, except for the current device or unreadable records. It never automatically revokes permanent account keys.

### Members and groups

Under **Members**, you can add, rename, mark **Has left the team** or delete an entry, with undo. Members who joined on their own device can only rename themselves. Marking a departure does not [remove a device](#removing-or-resetting-a-device).

Mention a group to reach current members. Identical groups created offline merge into one. Two people can edit a group at once. Members who left receive no mentions.

An invitation opens a name and public key for checking. It selects nobody and grants no access. You can reclaim an entry only through your own device, which retains access to your verified personal work. **Note with member roster** reads expected names from a table's first column whenever the note changes. Orbit neither copies them elsewhere nor treats them as proof.

Each member can have folders for pages and weekly reports. Reassigning a populated folder requires consent. Interrupted moves resume at startup and pending moves show the reason.

### What an agent can do

Agents can read identity information, update a display name and change old bylines with undo. Only a person can join a team, manage device trust, enable remote answers, assign folders or confirm names in imported rules.

| Purpose | Operations |
| --- | --- |
| Read identity, devices, member cards and remote agents | `identity.get`, `identity.list-devices`, `identity.get-card`, `identity.list-agents` |
| Update a name or this device's record | `identity.update`, `identity.set-device`, `identity.update-known` |
| Link old bylines and open identity views | `identity.link-records`, `identity.unlink-records`, `identity.open`, `identity.open-card` |
| Maintain team member list and groups | `identity.create-member`, `identity.update-member`, `identity.create-group`, `identity.update-group` |
| Get an invitation link and open member or group lists | `identity.invite`, `identity.open-members` |
| Confirm, remove or renew devices, set agent answering (person only) | `identity.confirm-device`, `identity.remove-device`, `identity.renew-device`, `identity.update-agent` |

Input, results and refusals are in the [identity reference](../reference/identity.md). Device confirmation steps are in [Join a team](../guide/join.md#have-your-device-confirmed).

## Permissions (`access`)

<!-- markdownlint-disable MD033 -->
<!-- picture: people-access -->
<p align="center">
  <img src="../assets/readme/plate-people-access-en.png" alt="The roster identifies Qing Lin as super administrator and Yining Shen as maintainer. The Field log rule allows Yining Shen and Mu Zhou to edit, with Yining Shen in charge. Qing Lin can edit Methods." width="100%"><br>
  <em>The same team can give different people edit rights in each folder.</em>
</p>
<!-- markdownlint-enable MD033 -->

Open **Who can edit** from the note menu, status bar or command palette. It shows who **Can edit** and, for a selection, the **Members**. **More rules** lists **People in charge**, **Responsibility** and the folder or note the rule comes from. A reason appears when you can’t edit or the team only reminds. On a computer, hover over a folder to see inherited responsibilities. On a touch screen, open the folder menu.

Maintainers can change folder rules here or in team settings. Anyone who can edit a note may set its **Priority**. Its owner or a maintainer chooses the scope: **Every member**, **Whoever is in charge, and chosen people**, **Only whoever is in charge** or **Use the parent rule**.

Rules apply in the order they took effect. If ownership is unclear, the stricter rule applies. A maintainer must confirm names in imported rules before they grant access. Orbit rejects unknown or ambiguous names and rechecks revisions before signing. For a damaged rule file, it retries, keeps the last imported restrictions and reports the fault without overwriting or partially importing the file.

Imported note rules follow the file ID through moves and restores. A new note at the old path does not inherit them. On a computer, an authorized folder move or rename carries its rules and subfolder rules, even if two folders exchange names. Rules moved into a private folder become private records.

### Locks and edit restrictions

**Lock** prevents editing and deletion of a note or folder until **Unlock**, even after a move or rename. **Keep agents out** limits editing to people. An agent cannot set or lift either restriction. When editing is blocked, the header names the person in charge. Text, properties and title are read-only, but you can still select, copy and comment.

**Enforce folder edit rules** turns reminders into restrictions across the editor, split views, sync, the board and GitHub. Locks and [protected paths](#protection-guard) apply even in reminder mode. Under enforcement, creating, moving, renaming, copying, deleting, archiving and restoring check subfolders, destinations and attachments. A single permission refusal stops the action.

| Case on a Git computer | What Orbit does |
| --- | --- |
| Edit or move that crosses a rule | Held under **Files for you to decide**; chained renames and replacements stay grouped without blocking unrelated edits |
| Author inserts their own standalone vote block | Passes unless locked, protected or mixed with unrelated text (rules in [Decisions](03-tasks-board-workflow.md#decisions-decision)) |
| Authorized review, resend or link from an allowed move | Passes through normally |

Orbit checks the same rights for writing, undoing and resolving conflicts. Checks include the sync destination and, for tasks, the task, parent and old and new home notes. A refusal leaves both notes intact. A standalone task link is only a reference, not permission to edit the linked note.

### Requesting access

**Ask to edit** creates a [linked task](03-tasks-board-workflow.md#tasks-task) for the first person in charge or opens the existing request. It never grants access or shares a private path. If nobody is in charge, Orbit tells you.

For a held file, request access or take the other version after saving your local copy. **Keep local copies and confirm** stops at the first changed version and reports how many files it processed.

### Visibility and maintainer rights

A record's owner controls who sees it in lists, links, search, the [inbox](05-collaboration-comments-messages.md#inbox-inbox), undo and agent results. Live views recheck when rules change. Conflicting or broken rules hide that record. This controls Orbit views, not access to files on disk.

Maintainers can resolve or move eligible threads under their own names, change restricted tasks and manage decisions. Original comments and reactions keep their authors. Only voters can cast their own ballots and only the designated tie-breaker can settle a tie.

Orbit uses verified signatures to identify maintainers when available, otherwise the team file. Only maintainers may import a team store after older files finish syncing, clean up shared files or compact task history. Pending imports list outstanding issues. Any device can repair local caches.

Maintainers can inspect incoming Git commits that crossed current rules even when the author's login is unknown. Clearing checked entries removes them from the list without undoing file changes.

To show rules in a note, start an `orbit` code block with `access:`. A line starting with `under:` limits it to a folder. The older `orbit-access` block still works. Both omit private rules.

### History and personal workspaces

**Edit history** opens note versions or folder activity. Edits group by day, author and recorded session, or by gaps of up to 30 minutes when no session is recorded. Orbit loads 20 versions at a time. Activity records permission changes.

Personal workspaces hide team rules, owners, edit requests and lists of rule violations. Locks, agent restrictions, note priority, path checks and private record filtering still apply. On phones and tablets, locked notes remain read-only. Without Git, the device cannot hold unauthorized Git edits.

### What an agent can do

Agents can check edit rights and set priority. Changing or removing rules needs your confirmation. Only a person can manage locks and agent restrictions, confirm names from old rules or clear checked entries.

| Purpose | Operations |
| --- | --- |
| Check edit rights and list current rules | `access.check`, `access.list-places` |
| Set note priority, ask to edit or open permissions | `access.set-priority`, `access.ask`, `access.open` |
| Carry folder rules along with a move | `access.carry-rules` |
| Update or delete edit rules with confirmation | `access.update`, `access.delete-rule` |
| Lock, confirm people or clear crossings (person only) | `access.protect`, `access.confirm-people`, `access.clear-crossings` |

Input, results and refusals are in the [access reference](../reference/access.md). Maintainers setting rules for a team should read [Say who may change what](../guide/lead-rules.md).

## Protection (`guard`)

<!-- markdownlint-disable MD033 -->
<!-- picture: sync-privacy-boundary -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/sync-privacy-boundary-en-dark.svg">
    <img src="../assets/readme/sync-privacy-boundary-en-light.svg" alt="Shared files and records can reach team members. Private records can sync between your personal devices but stay out of team Git. Search indexes, drafts and stored keys do not sync. Sending passages to a model requires consent." width="100%">
  </picture><br>
  <em>Team Git excludes private records. In a personal workspace, check your Obsidian Sync exclusions on every device.</em>
</p>
<!-- markdownlint-enable MD033 -->

### Private folders

Choose private folders before the first upload. They separate files without encrypting them. Anyone with disk access can still read them. In a personal workspace, Obsidian Sync can copy private records to your other devices. Orbit can offer to help with exclusions, but it cannot block Obsidian Sync uploads. Set exclusions in Obsidian Sync itself.

Team Git excludes folders named private (case-insensitive), 私有 or 私人 at any depth, including `Orbit-Ob/private/` and the old `Orbit/private/`. Trailing spaces or dots do not change the rule. **Additional private folder** under **Sync and backup** can extend protection for you or this device without weakening existing rules.

If the team's choice is missing, conflicting or unreadable, uploads pause until a maintainer confirms an extra folder or confirms there is none. Incoming changes can still arrive.

Tools skip private, archived, excluded and Obsidian-ignored folders unless you or your own private agent explicitly request a change. Shared requests cannot access private notes. Orbit also checks exports and remote agent requests.

On computers with Git, **Sort Git-ignored files** is on by default. Orbit moves eligible files to the same relative path in the private folder only if Git ignores the destination too. It skips open files, key files and environment folders. Existing copies are preserved. If the destination is not ignored, the source stays in place.

Excluding a folder cannot recall earlier uploads. Orbit warns if old copies may still be shared. Moving a shared file to a private or ignored folder removes the current shared copy from the server and keeps the local file, but earlier Git commits still contain it. Before sharing, check the copy and its history. Remove any exposed copies from the remote and its history separately.

### Mass deletions and kept copies

In **Sync and backup**, **Mass-deletion limit** accepts 0 to 100 files per 10 minutes. It saves the value for your account under **On all your devices**. The lowest applicable limit wins. Git holds incoming and outgoing batches over that limit. Bulk rollbacks count separately against the same limit.

A one-to-one move of the same version to a permitted path does not count as a deletion. If a shared log disappears, Orbit needs proof that compaction preserved its changes. Otherwise it holds the deletion. Orbit cannot intercept Obsidian Sync deletions in transit. It detects them afterward and helps you recover.

The sync page lists the files and, if known, the source device. Choose **Restore the files** or **Confirm the deletion**. For rollbacks, choose **Use the server's version** or **Send these changes**. Only a person can confirm the exact versions shown. If files or permissions change or the window closes, check again.

Before replacing or setting aside a file, Orbit keeps a complete local copy for 30 days, up to 512 MiB or 20,000 versions. Copies are separate per person, never sync and survive clock changes. Ordinary typing creates no extra copy. If a copy cannot fit, Orbit refuses the replacement.

Even after a notice is gone, open **Maintenance** in Orbit settings. Beside **Local file copies**, choose **Browse**, then **Show copies**. Filter a page by path and select a version to preview it as plain text when available. Save and close the note, then choose **Restore** and confirm the path and time. Orbit keeps the current file before restoring the complete copy. If a note cannot be repaired safely after an interruption, Orbit offers its full copy by name.

### Team files and maintainers

Under **Protection rules and signing**, **Protected paths** blocks edits except for fixed or login-specific exceptions. Member versions are saved separately. **Restrict top-level folders to maintainers** reserves creating, renaming, moving, copying and deleting root items and top-level folders for verified maintainers, both in the file list and during sync.

Only maintainers' edits to `.gitattributes` are accepted. Orbit holds images, PDFs and other binary files that Git attributes would rewrite. The optional **Check protection before Git commits** hook prevents manual commits to protected paths without replacing an existing custom hook.

One verified **Super administrator** can appoint multiple maintainers or use **Transfer authority** to give that role to one of them. A migrated team with several maintainers can explicitly appoint its first administrator once. Maintainers manage the roster in team settings but cannot appoint peers or empty the list. Concurrent edits to the list sync across devices.

Orbit checks the writer's authority. A Git author date grants no rights. When the Orbit store roster is authoritative, Orbit ignores `Tools/obsidian/sync.json` and requires a current maintainer for new protected files and changes to unpinned signing keys.

On a computer with Git, maintainers can enable SSH signature checks for team files, inspect fingerprints and pin trusted keys. Phones and tablets verify maintainer actions through device signatures, not SSH commits. Until a new device can verify maintainers, protected files, restricted folders and new top-level folders wait. Ordinary notes still sync.

On a computer using Git, a verified maintainer can [review a team plugin build](../guide/lead-settings.md#share-the-look-the-plugins-and-obsidians-settings) in Team settings. The confirmation shows the plugin ID and each file digest before an approval is recorded or removed.

If team settings or plugin builds lack a verified maintainer author, fail list checks or fail to start, the previous version stays in place. Orbit sets unapproved team plugin files aside before Obsidian loads them. Plugins you installed manually stay untouched.

### Where protection stops

Orbit [cannot control other editors or Git clients](../guide/lead-rules.md#what-rules-cant-prevent) used by someone with disk access. Personal workspaces still protect local settings and restrict unsafe agent targets. With Git enabled, binary filtering still applies.

Sorting ignored files, pre-commit hooks and plugin build checks require a computer with Git. Command-line installers check vault markers and settings before changing a personal vault and refuse to uninstall a managed team vault even with an override. On a phone, install through Obsidian or Obsidian Sync.

### What an agent can do

Agents see private file counts by reason, never private paths. Only people can confirm deletions, change protected paths, pin signers, transfer authority, approve builds, access kept versions or import old protection lists. Some actions also require maintainer rights.

| Purpose | Operations |
| --- | --- |
| Read sync protection, holds and team status | `guard.status`, `guard.team-status` |
| Run install preflight or sort ignored files | `guard.install-preflight`, `guard.sort-private` |
| Inspect maintainer signing key status | `guard.signer-status` |
| Confirm deletions, update rules or pin keys (person only) | `guard.deletions`, `guard.update-protection`, `guard.pin-signers` |
| Hand over maintainers or approve builds (person only, a maintainer) | `guard.hand-over-maintainers`, `guard.approve-build` |
| Read or restore kept local versions (person only) | `guard.list-versions`, `guard.show-version`, `guard.restore-version` |

Input, results and refusals, including one-time migration imports for maintainers, rules, signers and approved builds, are in the [guard reference](../reference/guard.md). Step-by-step update checks are in [Keep the team space healthy](../guide/lead-care.md).

## Related pages

- [Keep your computers in step](../guide/devices.md): step-by-step setup for Obsidian Sync and Git, plus what to click when sync pauses.
- [When two devices changed the same thing](../guide/two-versions.md): walk through merging, conflict cards, held files and mass deletions.
- [Get an earlier version back](../guide/versions.md): compare and restore earlier versions step by step.
- [Privacy and data in Orbit in Obsidian](../privacy.md): where every kind of record and key lives on disk and what leaves.
- [Say who may change what](../guide/lead-rules.md): set folder rules, protected paths and private folders before sharing a team vault.
