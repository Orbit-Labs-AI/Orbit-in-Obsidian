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

## Choose how your devices stay in step

Obsidian Sync is set up in Obsidian itself. For Git, Orbit's **Sync and backup** page on a computer has two separate switches, **Git sync** and **Live backup with Git**. The table shows which combination suits which need.

| What you need | Setup | Limit |
| --- | --- | --- |
| Work locally | Leave sync and backup off. | No transfers. Existing files and history stay in place. |
| Write on a phone, tablet and computer | Use Obsidian Sync in a personal workspace. | No Git history. Check [file types](#obsidian-sync-obsidian-sync) and [private folders](#protection-guard). |
| Share a Git repository across computers | Use Git sync. This is the team setup. | No mobile Git. Do not use Obsidian Sync as a second sync method. |
| Sync to mobile and keep a Git copy | Use Obsidian Sync plus Git backup on a computer in a personal workspace. | Backup pushes to a separate branch and never pulls edits into the vault. |

## The modules of this chapter

| Module | What it does | Can you turn it off? | Guide |
| --- | --- | --- | --- |
| [Sync and backup (`sync`)](#sync-and-backup-sync) | Merges changes and reports conflicts and delivery status. | Yes | [Keep your computers in step](../guide/devices.md) |
| [Obsidian Sync (`obsidian-sync`)](#obsidian-sync-obsidian-sync) | Reports sync limits and can change two settings with your permission. | Yes, personal only | [Keep your computers in step](../guide/devices.md) |
| [Git (`git`)](#git-git) | Syncs or backs up files and lists saved states and worktrees. | Yes | [Keep your computers in step](../guide/devices.md) |
| [Edit history (`history`)](#edit-history-history) | Compares and restores versions across sources. | Yes | [Get an earlier version back](../guide/versions.md) |
| [Accounts (`auth`)](#accounts-auth) | Connects model providers and GitHub. | Yes | [Choose models and limit the cost](../guide/models.md) |
| [Identity (`identity`)](#identity-identity) | Identifies people, devices and agents and manages groups. | No | [Join a team](../guide/join.md) |
| [Permissions (`access`)](#permissions-access) | Checks edit rights and enforces locks. | No | [Write in one vault](../guide/together.md) |
| [Protection (`guard`)](#protection-guard) | Checks private paths, mass deletions and maintainer authority. | No | [Say who may change what](../guide/lead-rules.md) |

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

Lin opens **Review sync conflicts** or the prompt on the sync page. The card names each device it knows and marks the words that differ. If exactly one version matches the file, it comes first, under **In the file now**. If she has kept writing, **Now in the note** shows the newest text. She can **Open side by side**, then choose **Keep what is in the file**, **Use the other version** or **Keep both**.

Orbit rechecks the passage and her edit rights, saves a [local copy](#protection-guard) and replaces only the disputed text. Her laptop backs up approved changes to Git. To recover a sentence from before either edit, she opens **Show the history of this note** and compares a saved version with the current note.

## Sync and backup (`sync`)

The sync page and the status bar show whether your changes are still only on this device, committed or delivered. On computers, notes and canvases that arrive are written through the editor, one after another, so that they don't collide with what you are typing. If a file needs another attempt, the page explains why. Other modules can read the same status and conflicts, and learn when a pull starts and ends.

### What merges automatically

In a note, Orbit combines edits to separate passages and preserves table rows and paragraph breaks. If items were added to a numbered list, it renumbers the list; choosing one version can restore the original numbering. Properties are merged one by one: simple lists are combined, and of two timestamps the later one counts. A property that appears twice, or has different quoted values on the two devices, needs your choice, but the text of the note is merged all the same.

In canvas and JSON files, Orbit merges value by value and recognizes cards and other objects by their IDs. An open canvas keeps its undo history. While you are dragging a card, editing it or saving, Orbit waits with the merge and may ask you to close the canvas.

Files that Orbit generates from its records need no decision. On a shared task page, the generated part is checked and kept, and the text around it is merged like any other, without changing the tasks. If one reviewer approves while another requests changes, the request for changes counts.

### What needs a decision

When two versions of the same passage differ, Orbit keeps both and asks you once. The question follows the note when it is moved or renamed, even if another note takes the old path. If two devices settle it differently while offline, you see both choices. For images, PDFs and whole-file conflicts, the competing copy sits beside the original with its name and time. Orbit also recognizes conflict copies from Obsidian Sync.

**Files that aren't in step** lists files that cannot be shared. **Files for you to decide** lists versions that need a decision. Orbit no longer reads or writes the old folders `Collaboration/` and `Agent/collaboration/`; they stay as they are.

| Why a file is held | What happens |
| --- | --- |
| Over 50 MB, executable, symbolic link or name Windows rejects | Kept locally with the reason beside the path |
| Hidden folder, file starting with a dot, file ignored by Git, or file that a Git filter such as LFS would rewrite | Kept on this device; different line endings hold a file only if Git would change its contents |
| Private work with an unverified sync method | Orbit checks the method before saving and does not send the file. |
| A note suddenly becomes empty | **Send this version** sends your copy. **Use the other version** restores the server copy and keeps [a local copy](#protection-guard) of yours. |

### Pauses and retries

While you are offline, changes stay on this device. Orbit tries again at growing intervals, and at once when you return to the window, the network comes back or the computer wakes. A transfer that stalls is broken off and repeated. If you pause sync without an end time, the panel and the status bar remind you after 24 hours.

An archive or a migration can wait for sync to finish and then hold back its own changes until all of them are ready, so that an interruption never sends half of them. The panel names the unfinished operation. Let it finish, retry it or select **Resume sync**.

Before sending, Orbit reads incoming records and checks what it is about to send against the protection rules. If two saves of a file collide, both versions are kept for you to compare. If this device's sync settings are damaged, Git stays off. Look at the preserved original on the sync page before you choose how to recover.

### Alone and on a phone

When somebody writes in a note, **Editing now** appears in the note header and the desktop status bar for 3 minutes. It does not lock the note. A personal workspace shows only your other devices and agents and no team controls. A team workspace distinguishes other members from your own devices.

Phones have no status bar, so open sync from the command palette. Phones and tablets settle conflicts through the copies of Obsidian Sync and through shared records. On a computer, only one window at a time syncs a vault. A window that has to wait says whether another window is syncing, Git is off or the disk is not supported.

### What an agent can do

An agent can send and fetch changes, hold a batch back and release it. When it proposes how to settle a conflict, which branch to follow, which files to take or how this device should sync, you confirm the plan first. Only you can close a held batch after checking it, or record a sync choice on this device.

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

Obsidian Sync carries the files; this module checks whether Orbit's records travel with them. In **Sync and backup** it compares the records on this device with what the server holds. To follow a transfer, use Obsidian's own sync icon, also on a phone. Orbit shows no warning during normal syncing or when Obsidian Sync is not set up. If a file exceeds a sync limit, or a record is too large to display, the page names it so that you can reduce, move or exclude it.

Orbit offers two changes, each requiring your consent:

- **Turn on “Sync all other types”** lets shared Orbit records in `Orbit-Ob/log/` sync alongside Markdown notes.
- **Save a separate copy on conflict** lets Obsidian Sync keep both versions for Orbit to compare instead of merging them itself.

Obsidian manages its own excluded folders. Before syncing, check [which folders to exclude](#protection-guard) on each device.

On a new device, [let the first download finish](../guide/devices.md#set-up-obsidian-sync) before writing. Orbit waits while the download is active. If nothing arrives for 1 minute, it starts with a notice, asks about sharing and still accepts what arrives later. Private work stays on this device until Orbit knows whose it is.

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

Orbit commits a few seconds after you stop typing, and also from time to time while you keep typing. Comments, votes, tasks and editing indicators go first; account state and diagnostics that Orbit writes by itself can wait longer. An idle vault starts no Git process until you edit something, a file changes, the computer wakes or reconnects, or you select **Sync now**.

If the Obsidian Git plugin is installed, Orbit turns off its timers so that the two do not push at the same time, and remembers their settings. **Restore Obsidian Git timers** brings them back when you return to that plugin or when Orbit cannot start. Maintainers can update Orbit's block in `.gitignore` to select which Obsidian files are shared. Commit titles can include the time, the number of files or the titles of changed notes.

### Backup without pulling changes

On a computer in a personal workspace, **Live backup with Git** pushes versions that passed the checks to a separate branch in a repository you choose. It never writes remote edits into the vault, and it needs an approval of its own. A team workspace hides this switch. There, maintainers set an **Approved Git destination**, of which only a fingerprint is published.

Before it creates the first backup branch, Orbit checks that the remote is empty and that no other changes are staged. If the remote branch disappears later, Orbit does not recreate it silently. If other devices keep getting ahead of it, backup stops after several attempts. After a stop, Orbit scans the files again. It continues an interrupted upload from its own commit, without overwriting another computer's work.

Use **Back up now** for an immediate backup. **Show Git backups** lists the branch, time, remote confirmation and files omitted. Signed receipts let other devices verify delivery. Phones and tablets can receive data through Obsidian Sync or a shared folder and inspect backup status and receipts, but cannot run Git. A computer's worktree list shows other checkouts and branches without switching yours.

### Renames and files in use

Orbit commits a rename separately, before the edits to the text, so that comments, tasks and rules follow the note. This also works when only upper and lower case change. A folder replaced by a symbolic link stays untouched locally and remotely. If two incoming paths refer to the same file on macOS or Windows, Orbit stops the pull and reports both.

If a file is in use, for example locked by another Windows program, Orbit tries only that file again. A file that Git does not know yet and that stands in the way of an incoming one gets a new name on this device; the sync page keeps listing it, even after a restart. After an interruption, Orbit first completes the replacement of files and only then compares changes. Edits you staged in the meantime are kept, and a half-finished pull is not mistaken for a rollback of yours.

**Remove stale Git lock** is available only if the index lock has not changed for 10 minutes and no Git process is running. Orbit checks the lock's identity and inactivity again when you confirm.

### When sync stops

The sync page names the cause and the next step. These are the most frequent ones; the [troubleshooting guide](../guide/devices.md#when-syncing-stops) has the full list.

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
| Check the Git setup and record a confirmed receipt | `git.review`, `git.record-receipt` |
| Back up now, with a person's confirmation | `git.backup-now` |
| Confirm destination, clear lock, restore timers or update ignore rules (person only) | `git.confirm-backup`, `git.clear-lock`, `git.restore-timers`, `git.update-ignore` |

Input, results and refusals are in the [git reference](../reference/git.md). Working with GitHub issues and pull requests after connecting belongs to [the GitHub module](03-tasks-board-workflow.md#github-forge).

## Edit history (`history`)

To recover a paragraph without replacing today's edits, use **Show the history of this note**, the margin button or the file menu. Versions are grouped by local date beside the note title and folder. Compare them within the page or use **Open as new note** to keep a separate copy.

Filter by time or, in a team, by member. Under **More**, use **All sources** to choose a source. **Clear filters** brings back what was filtered out, and **Load more versions** fetches older ones.

The list also contains versions in which only properties changed. If you turn on **Hide property-only** under **More**, comparisons leave properties out. Such a version stays in the list and shows a notice instead of a comparison.

### Which versions are available

Each entry names its source. All devices can use File recovery snapshots, Obsidian Sync versions (including earlier note names) and local kept copies. Computers can also read Git commits without changing the repository. A shallow clone has only part of the history. If one source is unavailable, the others remain usable. Expand the status below the list to see why.

History checks read access at each earlier path, including for line authors. Moving a note from a restricted folder to a shared one does not give new readers access to its restricted versions. See [Obsidian Sync](#obsidian-sync-obsidian-sync) for sync limits.

**Since last look** marks versions received since the last version you actually saw from each source on this device. A background tab does not count. Late arrivals from someone who edited offline still appear.

### Compare and restore

Select **vs previous** to see what changed in the selected version. On wide screens, **Highlight in the note** locates the passage in today's note or explains why it cannot. Select **vs current** to compare the version with the current note. Wide screens offer **Inline** and **Split** views.

Choose the earlier wording in the comparison to restore just that passage. Other edits and hidden properties stay intact. **Restore this version** replaces the entire note. Versions over 1 MB cannot be displayed or restored.

Orbit checks that the version belongs to this note across any renames and saves a [local copy](#protection-guard) before replacing text. If someone has edited the note since you compared it, select **Refresh** and compare again.

For a version with comments, expand them and select **Open thread** to read [the discussion](05-collaboration-comments-messages.md#comments-comment) beside the original passage. Orbit records the before and after text of task and mention edits, including handwritten changes, for the [task timeline](03-tasks-board-workflow.md#tasks-task).

### What an agent can do

An agent can read versions, differences and line authors, and can open the history view. A person must confirm before a version is restored. Which version you have already seen is recorded only by you, on this device.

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

When you save, Orbit checks the key by asking the provider for its list of models or, for OpenRouter, for the record of the key. It sends no note text and requests no answer from a model.

The provider must accept the key before the account is ready. The row shows **Not checked yet**, **No key in the keychain** or the reason for rejection. You can **Recheck**, **Rename**, or choose **Enter another key** and **Save and check**. Changing the key cancels earlier approvals. Orbit asks again before sending content.

Each Pi subscription profile has a separate directory outside the vault on the computer. AlphainO can answer your questions through that profile. Sign-in and tokens stay with Pi.

Select **Remove** and confirm the account name. Orbit stops its requests and deletes the local key without switching accounts. If deletion fails, removal remains pending until the key is gone. This does not revoke the provider's key. Revoke it on the provider's website if needed.

### GitHub and Git use separate sign-ins

Git sync uses the Git login or SSH keys configured on your computer. For the GitHub tab, use **Open GitHub**, paste a github.com token into **GitHub personal access token** and select **Connect to GitHub**. Computers also support GitHub CLI or an existing Git login if you choose it. On a phone, use a token.

Keep a pasted token for this session only or save it under the account name for automatic connection when the GitHub view opens. Other plugins in the vault can read Obsidian's secret storage. Never paste a token into notes or agent chats. Orbit keeps tokens out of settings, notes, logs, messages and Git and sends CLI or Git tokens only to github.com.

**Disconnect** ends the session, removes the saved pasted token and stops automatic reconnection. To revoke the token itself, use GitHub settings.

In managed or team vaults, connection and publication may wait for identity verification. Orbit shows the status, invalidates stale connections and blocks an unexpected GitHub login unless you allow it on this device. Other GitHub features learn only the host, your login, its numeric ID and when it was confirmed. They never see the token, and you do not sign in twice. In a personal workspace, Orbit asks for GitHub only when you open a GitHub feature.

On shared computers, each member has separate connections, recent projects and caches. GitHub caches stay outside the vault and clear on disconnect or account change. GitHub features explain rate limits, rejected tokens and account mismatches. After a temporary error, Orbit tries again by itself, and at once when the connection returns.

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

Set a display name under **My name**. After you join a team, tasks and comments show your name from the member list. A GitHub no-reply address already in use can suggest a name, and earlier names can still be searched on this device. Neither of them grants trust or membership.

A new name is compared with current names, earlier names and names reserved for mentioning everyone. If two people choose the same name while offline, Orbit asks for a decision and never redirects a mention on its own. You can undo an agent's mistaken rename. A person's avatar uses an initial and a consistent color across devices. Use the name to distinguish people.

Changes identify the verified person and device, not a name supplied by the caller. An agent's byline also names the program, model and operator. Select a name to see the member's role, agents, earlier names, open tasks and mentions. The attribution details identify the device and who associated it with that person.

For earlier records, or records written before this device got a new code, you can answer **I wrote that** or **Not me** and later choose **Take it back**. Normally this changes only the name that is displayed. It grants no rights and brings back neither permissions nor private records nor drafts.

There is one exception, in a team. If another copy of the vault used this device's key, or the key was lost, Orbit starts this device anew. If the device still remembers its former key, the question at the top of **Identity and devices** offers **Yes, confirm** instead. Confirming makes those earlier records count as yours again, restores the rules you set on this device and lists the comments of your notes again. **Take it back** reverses this and withdraws the trust.

In a team, Orbit checks the device signature on each batch of shared changes and whether you confirmed the device as the author's. A record without proof remains readable but grants no author rights. Hover over or select the shield for the reason. An open thread shows **Unproven**. If only device confirmation is missing, select **Show the device**. Confirming it clears the shield.

Records from before team setup or imported from an earlier Orbit explain their origin when opened and have no shield. Personal workspaces and private records have no such markings.

### Confirming devices and agent requests

Each device signs its own record in the vault and keeps its lists of confirmed and removed devices outside the vault. Only the device that holds the signing key can change this record, even by undoing or by settling a conflict. A new device does not inherit the trust of the one it replaces.

```mermaid
flowchart LR
    A[New device] --> B[Waiting for confirmation]
    B -->|Codes match, confirmed| C[Confirmed]
    B -->|Removed| D[Removed for good]
    C -->|Removed| D
    C -->|Started anew with a new key| B
```

Under **My devices**, compare the code on both screens before selecting **It’s mine** or **Confirm as their device**. Until then you can keep writing, but requests from other devices to your agents wait. Teams can confirm several devices after checking each code and see who else confirmed them.

For an agent to answer another device, both devices must first confirm each other. Then select **Allow requests** under **Agents here**. The other device lists the agent under **Agents on your other devices**. The agent's row shows which devices can ask, and **Stop answering** pauses replies.

After you restore a backup, an agent answers only if every signed version of its card allows it. If this device was removed elsewhere or its records are older, **Paused for other devices** remains until you select **Confirm this device**. This clears the pause for the device you are using, not its former key. Removed devices stay removed and disabled agents stay off.

### Removing or resetting a device

Which action a device offers depends on whose it is. If the device is still waiting to be confirmed, open **More** on its row to find the action; for a confirmed device it stands on the row itself.

| Device | Action | Effect |
| --- | --- | --- |
| Your own | **Remove** | This device stops trusting it and accepting its agent requests at once. Your other devices that trust this one follow after syncing. |
| Another member's | **Stop trusting on this device** | Only this device is affected. |
| Another member's, if you are super administrator | **Revoke across team** | After syncing, every device in the team rejects it. |

None of these can be undone. Orbit names the devices that still accept the removed one; remove it there too.

Earlier writing and existing file copies remain. For a lost device or departing member, also revoke vault access on GitHub or in the Obsidian account to stop future transfers. Restoring a name cannot undo removal.

Starting this device anew under **Advanced** gives it a new key and comparison code. Your writing and device list remain. Other devices must confirm it again; ask another member to compare the new code. In a team, if this device remembers its former key, the page separately offers to confirm it, as described under [Names and authorship](#names-and-authorship).

After local storage is cleared, choose your earlier identity or **Somebody new**, then **Continue**. Orbit waits for your choice before writing. In a personal workspace, choosing your earlier identity reopens your private records on this device. Local drafts may already be lost. On shared computers, each person's drafts and private records stay separate. The first sign-in can claim the existing area.

Orbit suggests cleanup after 180 days of inactivity, except for the current device or unreadable records. It never automatically revokes permanent account keys.

### Members and groups

Under **Members**, you can add, rename, mark **Has left the team** or delete an entry, with undo. Members who joined on their own device can only rename themselves. Marking a departure does not [remove a device](#removing-or-resetting-a-device).

Mention a group to reach current members. Identical groups created offline merge into one. Two people can edit a group at once. Members who left receive no mentions.

An invitation link opens a name and a public key for checking. It selects nobody and grants no access. You can claim an existing entry only from a device of your own, which keeps access to your verified personal work. With **Note with member roster**, Orbit reads the expected names from the first column of a table each time the note changes. It neither copies them elsewhere nor treats them as proof of identity.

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

Permissions decide who may edit a folder, a note or a record. The same rules hold for people and for their agents.

<!-- markdownlint-disable MD033 -->
<!-- picture: people-access -->
<p align="center">
  <img src="../assets/readme/plate-people-access-en.png" alt="The roster identifies Qing Lin as super administrator and Yining Shen as maintainer. The Field log rule allows Yining Shen and Mu Zhou to edit, with Yining Shen in charge. Qing Lin can edit Methods." width="100%"><br>
  <em>The same team can give different people edit rights in each folder.</em>
</p>
<!-- markdownlint-enable MD033 -->

Open **Who can edit** from the note menu, status bar or command palette. It shows who **Can edit** and, for a selection, the **Members**. **More rules** lists **People in charge**, **Responsibility** and the folder or note the rule comes from. A reason appears when you can’t edit or the team only reminds. On a computer, hover over a folder to see inherited responsibilities. On a touch screen, open the folder menu.

Maintainers can change folder rules here or in team settings. Anyone who can edit a note may set its **Priority**. Its owner or a maintainer chooses the scope: **Every member**, **Whoever is in charge, and chosen people**, **Only whoever is in charge** or **Use the parent rule**.

Rules apply in the order in which they took effect. If it is unclear who owns something, the stricter rule applies. Names in imported rules grant access only after a maintainer has confirmed them; unknown or ambiguous names are rejected. If a rule file is damaged, Orbit reports it and keeps the restrictions it last imported. It neither overwrites the file nor imports only a part of it.

Imported rules for a note stay with that note when it is moved or restored; a new note at the old path does not inherit them. When somebody with the right to do so moves or renames a folder on a computer, its rules and those of its subfolders go along, even if two folders exchange names. Rules moved into a private folder become private records.

### Locks and edit restrictions

**Lock** prevents editing and deletion of a note or folder until **Unlock**, even after a move or rename. **Keep agents out** limits editing to people. An agent cannot set or lift either restriction. When editing is blocked, the header names the person in charge. Text, properties and title are read-only, but you can still select, copy and comment.

Without enforcement, a folder rule is only a reminder. **Enforce folder edit rules** makes it a restriction in the editor, split views, sync, the board and GitHub. Locks and [protected paths](#protection-guard) always apply.

```mermaid
flowchart TD
    A[Somebody edits a note] --> B{Locked or protected?}
    B -->|Yes| C[Edit refused]
    B -->|No| D{Allowed by the folder rule?}
    D -->|Yes| E[Edit saved]
    D -->|No| F{Rules enforced?}
    F -->|Yes| C
    F -->|No| G[Reminder, edit saved]
```

When rules are enforced, creating, moving, renaming, copying, deleting, archiving and restoring are also checked for subfolders, destinations and attachments. If one of them is not allowed, the whole action stops.

On a computer that syncs with Git, sync treats such changes like this:

| Change | What Orbit does |
| --- | --- |
| Edit or move that breaks a rule | Held under **Files for you to decide**. Renames that depend on each other stay together; unrelated edits go through. |
| Vote block that its author inserts on its own | Goes through unless the note is locked or protected, or other text changed as well (see [Decisions](03-tasks-board-workflow.md#decisions-decision)) |
| Permitted review, repeated upload, or link updated by a permitted move | Goes through |

Orbit checks the same rights for writing, undoing and resolving conflicts. Checks include the sync destination and, for tasks, the task, parent and old and new home notes. A refusal leaves both notes intact. A standalone task link is only a reference, not permission to edit the linked note.

### Requesting access

**Ask to edit** creates a [linked task](03-tasks-board-workflow.md#tasks-task) for the first person in charge or opens the existing request. It never grants access or shares a private path. If nobody is in charge, Orbit tells you.

For a held file, ask for access, or save a copy of your version on this device and take the other one. To do this for several files, use **Keep local copies and confirm**. It stops at the first file whose version has changed and reports how many it has processed.

### Visibility and maintainer rights

A record's owner controls who sees it in lists, links, search, the [inbox](05-collaboration-comments-messages.md#inbox-inbox), undo and agent results. Live views recheck when rules change. Conflicting or broken rules hide that record. This controls Orbit views, not access to files on disk.

Maintainers can resolve or move eligible threads under their own names, change restricted tasks and manage decisions. Original comments and reactions keep their authors. Only voters can cast their own ballots and only the designated tie-breaker can settle a tie.

Orbit recognizes maintainers by verified signatures or, where there are none, by the team file. Only maintainers may import a team store once the older files have synced, clean up shared files or compact the task history. An unfinished import lists what is still open. Any device can repair its own caches.

Maintainers can look at incoming Git commits that broke a current rule, even when the author's login is unknown. Clearing an entry they have checked removes it from the list and does not undo the change to the file.

To show rules in a note, start an `orbit` code block with `access:`. A line starting with `under:` limits it to a folder. The older `orbit-access` block still works. Both omit private rules.

### Who changed something

From the permissions window, **Edit history** opens the versions of a note or the activity in a folder. Edits are grouped by day, author and editing session. If no session was recorded, edits at most 30 minutes apart form a group. Changes to permissions appear in Activity.

### Alone and on a phone

A personal workspace has no team rules, owners, edit requests or lists of rule violations. Locks, agent restrictions, note priority, path checks and the filtering of private records still apply. On phones and tablets, locked notes are read-only too. These devices run no Git, so they cannot hold back Git edits that break a rule.

### What an agent can do

Agents can check edit rights and set priority. Changing or removing rules needs your confirmation. Only a person can manage locks and agent restrictions, confirm names from old rules or clear checked entries.

| Purpose | Operations |
| --- | --- |
| Check edit rights and list current rules | `access.check`, `access.list-places` |
| Set note priority, ask to edit or open permissions | `access.set-priority`, `access.ask`, `access.open` |
| Carry folder rules along with a move | `access.carry-rules` |
| Update or delete edit rules with confirmation | `access.update`, `access.delete-rule` |
| Lock, confirm people or clear checked rule violations (person only) | `access.protect`, `access.confirm-people`, `access.clear-crossings` |

Input, results and refusals are in the [access reference](../reference/access.md). Maintainers setting rules for a team should read [Say who may change what](../guide/lead-rules.md).

## Protection (`guard`)

Protection keeps private files out of the team's repository, holds unexpected mass deletions and lets only maintainers change protected files.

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

Choose private folders before the first upload. They keep files apart but do not encrypt them, so anyone with access to the disk can still read them. In a personal workspace, Obsidian Sync can copy private records to your other devices. Orbit can offer to help with exclusions, but it cannot block Obsidian Sync uploads. Set exclusions in Obsidian Sync itself.

Team Git excludes folders named private (case-insensitive), 私有 or 私人 at any depth, including `Orbit-Ob/private/` and the old `Orbit/private/`. Trailing spaces or dots do not change the rule. **Additional private folder** under **Sync and backup** can extend protection for you or this device without weakening existing rules.

If the team's choice is missing, conflicting or unreadable, uploads pause until a maintainer confirms an extra folder or confirms there is none. Incoming changes can still arrive.

Tools leave out private, archived and excluded folders and folders ignored by Obsidian, unless you or your own private agent explicitly ask for a change there. A shared request never reaches private notes. Exports and requests from remote agents are checked as well.

On computers with Git, **Sort Git-ignored files** is on by default. Orbit moves files that Git ignores into the private folder, under the same relative path, provided that Git ignores the destination too. Otherwise the file stays where it is. Open files, key files and environment folders are skipped, and existing copies are preserved.

Excluding a folder cannot recall earlier uploads. Orbit warns if old copies may still be shared. Moving a shared file to a private or ignored folder removes the current shared copy from the server and keeps the local file, but earlier Git commits still contain it. Before sharing, check the copy and its history. Remove any exposed copies from the remote and its history separately.

### Mass deletions and kept copies

If more files disappear at once than you allow, Git sync holds the batch, whether it is going out or coming in. Set **Mass-deletion limit** in **Sync and backup** to 0 to 100 files per 10 minutes. The value is saved for your account under **On all your devices**, and the lowest applicable limit counts. Files that a batch would turn back to an older version are counted separately, against the same limit.

Moving a file unchanged to a permitted path does not count as a deletion. If a shared log disappears, Orbit holds the deletion unless it can verify that the changes live on in a compacted log. Deletions carried by Obsidian Sync cannot be stopped on the way. Orbit notices them afterward and helps you recover the files.

The sync page lists the files and, if known, the source device. Choose **Restore the files** or **Confirm the deletion**. For rollbacks, choose **Use the server's version** or **Send these changes**. Only a person can confirm the exact versions shown. If files or permissions change or the window closes, check again.

Before Orbit replaces a file or sets it aside, it keeps a complete copy on this device for 30 days, up to 512 MiB or 20,000 versions in all. If there is no room for the copy, Orbit does not replace the file. Copies are kept separately for each person, are never synced and are not lost when the clock changes. Ordinary typing creates no extra copy.

Even after a notice is gone, open **Maintenance** in Orbit settings. Beside **Local file copies**, choose **Browse**, then **Show copies**. Filter a page by path and select a version to preview it as plain text when available. Save and close the note, then choose **Restore** and confirm the path and time. Orbit keeps the current file before restoring the complete copy. If a note cannot be repaired safely after an interruption, Orbit offers its full copy by name.

### Team files and maintainers

Under **Protection rules and signing**, **Protected paths** blocks edits except for fixed or login-specific exceptions. Member versions are saved separately. **Restrict top-level folders to maintainers** reserves creating, renaming, moving, copying and deleting root items and top-level folders for verified maintainers, both in the file list and during sync.

Only maintainers' edits to `.gitattributes` are accepted. Orbit holds images, PDFs and other binary files that Git attributes would rewrite. The optional **Check protection before Git commits** hook prevents manual commits to protected paths without replacing an existing custom hook.

One verified **Super administrator** can appoint multiple maintainers or use **Transfer authority** to give that role to one of them. A migrated team with several maintainers can explicitly appoint its first administrator once. Maintainers manage the roster in team settings but cannot appoint peers or empty the list. Concurrent edits to the list sync across devices.

What counts is whether the writer has the right at that moment; the author or date of a Git commit proves nothing. Once Orbit's own records hold the list of maintainers, the older file `Tools/obsidian/sync.json` is ignored. New protected files and changes to signing keys that are not pinned then need a current maintainer.

On a computer with Git, maintainers can enable SSH signature checks for team files, inspect fingerprints and pin trusted keys. Phones and tablets verify maintainer actions through device signatures, not SSH commits. Until a new device can verify maintainers, protected files, restricted folders and new top-level folders wait. Ordinary notes still sync.

On a computer using Git, a verified maintainer can [approve a plugin version for the team](../guide/lead-settings.md#approve-plugin-versions-for-the-team) in Team settings. The confirmation shows the plugin ID and a checksum for each file before an approval is recorded or removed.

If incoming team settings or plugin builds were not written by a verified maintainer, fail the check of their file list or fail to start, the previous version stays in place. Orbit sets unapproved team plugin files aside before Obsidian loads them. Plugins you installed manually stay untouched.

### Where protection stops

Orbit [cannot control other editors or Git clients](../guide/lead-rules.md#what-rules-cant-prevent) used by someone with disk access. A personal workspace still protects local settings and keeps agents from writing to unsafe places. With Git enabled, the check of binary files still applies.

Sorting ignored files, pre-commit hooks and plugin build checks require a computer with Git. The command-line installers check that the target is a vault, and which settings it has, before they change a personal vault. They refuse to uninstall Orbit from a managed team vault, even when forced. On a phone, install through Obsidian or Obsidian Sync.

### What an agent can do

An agent sees how many private files are affected and why, never their paths. Only a person can confirm deletions, change protected paths, pin signing keys, transfer authority, approve builds, open kept versions or import old protection lists. Some actions also require maintainer rights.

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
