# Chapter 2: Devices, history and access

English | [简体中文](02-sync-history-security.zh-CN.md)

After reading this chapter you can choose how devices stay in step, tell which edits merge by themselves, and find an earlier wording again. You can also say which folders stay on this computer and who may edit a note. A change travelling between devices passes through these modules in turn: a carrier carries it, history keeps the past, identity names the writer, and accounts hold keys to outside services. Permissions and protection decide what may leave or take effect.

<!-- markdownlint-disable MD033 -->
<!-- picture: sync -->
<p align="center">
  <img src="../assets/readme/plate-sync-en.png" alt="Top left: the sync page, which says that this device syncs through Git and that one conflict waits for a decision. Below it: the two versions of one sentence in the autumn report, with their differences marked and the choice to keep what is in the file, use the other version or keep both. Right: a version from the history of the report compared with the one before; removed words are red and struck through, added words green and underlined, with a button that restores the version." width="100%"><br>
  <em>If two devices change the same words, Orbit shows both versions and a person decides. Every earlier version can be compared and restored.</em>
</p>
<!-- markdownlint-enable MD033 -->

Start with the question most people have: which way of keeping devices in step fits me? On a computer you set this up in Obsidian's Sync settings and on Orbit's **Sync and backup** page, where **Git sync** and **Live backup with Git** are separate switches.

| Way | Who it suits | What it cannot do |
| --- | --- | --- |
| Only this device (No sync) | A vault used on one computer or phone, or work that stays local for a while. | Sends and fetches nothing. Existing local files and history stay untouched. |
| Obsidian Sync | People writing across a computer, phone and tablet; the carrier for phones and tablets in a personal workspace. | It builds no Git commit history. Private folders must be excluded separately on every device in Obsidian's Sync settings, and Orbit records travel only when other file types are synced. |
| Git (Git sync) | Computers sharing one Git remote repository, team workspaces (which must use Git), and anyone who wants commit history. | Phones and tablets cannot run it. It cannot carry sync together with Obsidian Sync on the same computer. |
| Obsidian Sync with Git as backup | A person on a computer who wants phone sync plus a remote Git copy and Git history. | Git only pushes approved copies to a separate branch and never pulls remote edits into the vault. The backup switch is offered on computers in a personal workspace, and phones run no Git backup. |


## The modules of this chapter

| Module | What it does | Can it be switched off | Read more |
| --- | --- | --- | --- |
| [Sync and backup (`sync`)](#sync-and-backup-sync) | Carries changes with one carrier, merges edits, shows conflicts and tells you what has arrived. | Yes | [Keep your computers in step](../guide/devices.md) |
| [Obsidian Sync (`obsidian-sync`)](#obsidian-sync-obsidian-sync) | Reads Obsidian Sync status and limits and offers its two sync settings with your consent. | Yes; personal workspace | [Keep your computers in step](../guide/devices.md) |
| [Git (`git`)](#git-git) | Runs Git sync or push-only backup on a computer and lists saved states and worktrees. | Yes | [Keep your computers in step](../guide/devices.md) |
| [Edit history (`history`)](#edit-history-history) | Brings versions from Git, Obsidian Sync, File recovery and local kept copies into one timeline and restores text. | Yes | [Get an earlier version back](../guide/versions.md) |
| [Accounts (`auth`)](#accounts-auth) | Connects model providers and GitHub and keeps their keys and tokens in the keychain. | Yes | [Choose models and limit the cost](../guide/models.md) |
| [Identity (`identity`)](#identity-identity) | Says who is acting on this device and manages names, devices, agents, members and groups. | No; always on | [Join a team](../guide/join.md) |
| [Permissions (`access`)](#permissions-access) | Says who may edit a folder or note, locks notes and holds edits that cross the rules. | No; always on | [Write in one vault](../guide/together.md) |
| [Protection (`guard`)](#protection-guard) | Keeps private folders out of transfers, checks mass deletions and verifies who may maintain the team space. | No; always on | [Say who may change what](../guide/lead-rules.md) |

## How they work together

Lin Xiao rides the train home after an autumn survey at the intertidal station, with no network on her laptop. In her personal vault she edits the paragraph on attachment density in her survey note and adds a numbered item to a checklist. At the same time on her phone at home, she shortens the same paragraph and adds a tag in the properties. Both devices sync through Obsidian Sync; on the laptop she also keeps **Live backup with Git** on, so approved versions are copied to a separate Git branch while remote files never overwrite her working copy.

When the laptop comes online in the evening, the two copies meet. What travels is the note text and, because other file types are synced in Obsidian Sync, her shared Orbit records; the private folder with her rough field receipts travels nowhere. Orbit compares each copy with their common starting point. The tag she added on the phone joins the property set, the numbered item is kept and renumbered, and the passages that only one side touched merge line by line. Only the rewritten sentence that both sides changed becomes a conflict record, and her competing version is kept as a record rather than overwriting the file.

```mermaid
sequenceDiagram
  participant L as Laptop
  participant P as Phone
  participant S as Obsidian Sync
  participant G as Git backup
  L->>L: Offline edits to survey note
  P->>S: Send edited paragraph and tag
  L->>S: Reconnect and exchange changes
  S-->>L: Deliver both versions
  L->>G: Back up approved version to separate branch
  L->>L: Merge separate edits; keep clashing passage for choice
  Note over L,P: Private folders never enter any sync carrier
```

She runs **Review sync conflicts** or opens the prompt on the sync page. Because both devices belong to her, the card names the device instead of a member and shows the word-level difference. When one version matches the file now and that match is unique, it stands first with **In the file now** above it. She can press **Keep what is in the file** or **Use the other version**, and she can also choose **Keep both** or **Open side by side** to inspect them.

If she wrote more in the open note meanwhile, **Now in the note** keeps her newest sentences available as a choice. Orbit replaces only the conflicting passage after keeping the previous file on this computer for 30 days. It applies a choice only after checking that the passage has not changed meanwhile and that she may edit it. For the wording from the afternoon before the train, she opens **Show the history of this note** and compares with the note as it stands now, taking back that sentence while today's other edits stay.

## Sync and backup (`sync`)

This module coordinates the carrier, conflicts, holds and status for any sync method, so the rest of Orbit never has to ask which carrier is running. Beyond the sync page and status bar, it publishes the same delivery state, conflict list, hold list and pre- and post-pull events to other modules. On a computer, incoming notes and canvases are written through the editor queue, and the page explains when a file needs another try.

Most edits never reach a card. Suppose one member adds a row to a table while another fixes a paragraph below it: Orbit keeps table rows and paragraph breaks in place and joins independent passages in either order. Numbered lists keep additions and renumber them, and picking one side's choice can restore the number its author wrote. Properties are compared key by key: plain list values are joined and the later timestamp wins, whereas two different quoted values for one key, or duplicate keys, ask for a decision without holding back edits to the body. Canvas and JSON files merge by key and by the stable ID of objects in an array, and Orbit's derived store files merge quietly on their own.

An open canvas can take in incoming changes while keeping your undo history, as long as the canvas is calm. If you are dragging a card, saving the canvas or typing in a card editor, Orbit refuses the write for the moment. It prompts you to close the canvas to bring in the changes, so your undo steps survive. On a task page, older text is merged as text and Orbit's generated section on the shared task page is reused after checking it, so surrounding words merge without touching task records. In a team, two review outcomes arriving together keep a request for changes over a simultaneous approval; that rule never appears in a personal workspace.

When two versions cannot be joined, the conflict record keeps both until someone decides, retries an interrupted comparison, and never asks twice about the same pair. A card follows the note when it is renamed or moved, even if another note later takes the old path. Images, PDFs and whole-file conflicts keep a competing copy beside the original with its name and time, and Orbit also absorbs conflict copies made by Obsidian Sync. A conflict choice touches only the conflicting passage and is checked against current edit rights; if either side's choice differs offline on two devices, both choices are shown so a person settles them.

Unshareable files stay on this device under **Files that aren't in step**, separate from **Files for you to decide**:

| Why a file is held | What happens |
| --- | --- |
| Over 50 MB, executable, symbolic link or name Windows rejects | Kept locally with the reason beside the path |
| Hidden folder, dot file, Git-ignored file or Git filter/LFS rewrite | Held locally; line endings hold a file only if Git changes bytes |
| Old Collaboration record or unverified carrier for private work | Never sent; private work checks the carrier first |
| A note that suddenly becomes empty | Held with its previous version; **Send this version** sends yours, **Use the other version** restores the server's and keeps yours 30 days |

While offline, edits stay on this device and Orbit retries with pauses growing from 10 seconds to 5 minutes, dropping a transfer that stalls for 20 seconds; when the window regains focus, the network returns or the computer wakes, sync runs again at once. For large compound work such as archiving or migration, named holds keep other devices from receiving half a change even across a crash, and a check can require sync to be settled before the work starts. After an interruption the panel names the unfinished operation; repeating it, letting it finish or pressing **Resume sync** releases the rest.

Two safeguards protect bytes before they travel. Orbit sends only content protection has checked after reading incoming records; racing saves are restored and displaced versions stay visible until someone decides. If the device's own sync settings file is damaged, Git stays off: the page lets you review the exact damaged bytes and apply a recovery choice at once. Per-file status tells you whether each file is only local, committed or delivered.

### Alone and on a phone

In a personal workspace the panel hides team rights, maintainer and team settings sections, conflicts name your devices, and presence shows only another device or agent of yours. Editing presence (**Editing now**) appears in the note header and desktop status bar for 3 minutes without locking the note, and in a team it tells members apart from your own second device. Phones and tablets have no Git: they receive and settle conflicts through Obsidian Sync copies and shared records, and the sync page opens from the command palette because a phone has no status bar. Only one window holds the vault lock on a computer; a second window waits and says whether the cause is another window, Git being off, or a volume that cannot be supported.

### What an agent can do

An agent reads status and runs routine transfers, pauses and batch holds directly. Choosing versions or branches and taking held files in bulk produce a sealed preview that a person must confirm before anything is written; ending a held batch and recording recovery choices belong to the person alone.

| Purpose | Operations |
| --- | --- |
| Read status, delivery, conflicts, held files and presence | `sync.status`, `sync.list-conflicts`, `sync.read-conflict`, `sync.held`, `sync.presence` |
| Send and fetch, pause or resume, report editing | `sync.now`, `sync.pause`, `sync.resume`, `sync.mark-editing` |
| Hold a batch, release it or check sync is settled | `sync.hold`, `sync.release`, `sync.settle` |
| Propose conflict or branch choices for confirmation | `sync.resolve-conflict`, `sync.keep-branch`, `sync.follow-again`, `sync.take-held`, `sync.choose` |
| Open sync or conflict pages | `sync.open`, `sync.show-conflicts` |

Input, results and refusals are in the [sync reference](../reference/sync.md). Git's common stop causes and ways out are explained under [Git](#git-git).

## Obsidian Sync (`obsidian-sync`)

This module reads what Obsidian Sync is doing on this device and shows it without polling, so you see its state in **Sync and backup** beside the switches. It checks the record digest against the current server entry and accepts only plain or encrypted lengths. Ordinary activity or an unconfigured Sync shows as a plain status, with no warning banner.

Alerts appear only for real limits, such as an oversized file or a blocked record larger than Orbit's own pages and lists allow. The page names those files so you can shrink, move or exclude them deliberately. For day-to-day progress Orbit points you to Obsidian's own sync icon rather than inventing a second progress bar; on a phone that icon and the sync page are the places to look.

Orbit offers two buttons in your sync settings, and each works only after your own consent: **Turn on “Sync all other types”** and **Save a separate copy on conflict**. With the first on, tasks, comments and shared Orbit records in `Orbit-Ob/log/` travel with Markdown notes. With the second on, Obsidian Sync keeps a separate copy on conflict instead of merging by itself, so both versions go to Orbit's conflict card. Obsidian Sync keeps its own excluded folders list, which Orbit does not manage; exclude private folders there on every device, and open its settings directly when needed.

On a new device, Orbit waits for an active first download rather than guessing from a folder listing. If the download stays idle for a minute, Orbit starts anyway with a message and accepts later arrivals. After an early start it asks about sharing and keeps private work local until ownership is known.

The safer habit on a fresh device is still to let the first download finish before writing, as [Keep your computers in step](../guide/devices.md#set-up-obsidian-sync) recommends. In a personal workspace Orbit treats Obsidian Sync as the vault carrier; in a team workspace Orbit expects Git.

Versions kept by Obsidian Sync also feed note history, including copies saved under an earlier name of the note. They can be listed, read and restored even after the note was renamed.

When Obsidian Sync cannot supply a version, the reader falls back to the other history sources. How to compare and restore them is described in the [Edit history](#edit-history-history) section.

### What an agent can do

An agent can open Obsidian's Sync settings for you. Changing the two sync settings never runs on an agent's word alone: both operations refuse calls from agents and require your own action.

| Purpose | Operations |
| --- | --- |
| Open Obsidian's Sync settings | `obsidian-sync.open-settings` |
| Turn on other file types or save conflict copies (person only) | `obsidian-sync.enable-other-types`, `obsidian-sync.enable-conflict-copies` |

Input, results and refusals are in the [Obsidian Sync reference](../reference/obsidian-sync.md).

## Git (`git`)

On a computer Git does two different jobs, and only one of them may carry sync. **Git sync** commits, pushes and pulls on one branch and writes remote edits back into the vault. **Live backup with Git** only pushes approved versions to a separate branch and never pulls remote changes into your files. Settings sit on **Sync and backup**: **Synced Git branch**, **Remote check interval** and **Git executable path** are the common device settings. The vault folder itself must be the root of a Git repository, connected to a remote with one manual push done, and Git needs your name and email.

Git must be new enough for Orbit, and Orbit checks both the configured path and its resolved executable so neither sits inside the vault. On a Git-synced computer Orbit saves edits after 3 quiet seconds or 15 seconds of typing. Comments, votes, tasks and editing hints push 0.4 seconds after being written, up to 4 times a minute, so team activity lands within seconds. Generated account state waits 10 minutes before committing and diagnostics wait 4 hours. An idle vault starts no Git programs until you edit, a file changes, the computer wakes, the network returns or you press **Sync now**.

If Obsidian Git was running timers on the vault, Orbit switches those timers off and remembers the old settings. It offers **Restore Obsidian Git timers** when handing back or after a startup failure, so two plugins never push the same repository at once. Orbit maintains a managed block in the vault's `.gitignore` file so only intended shared Obsidian files are tracked, and a maintainer can update that block when rules change. Commit titles name the time, file count or changed note titles, so reading history on GitHub stays readable. On a computer you can run **Back up now** or open **Show Git backups** to see saved states.

Backup approval is separate from sync approval. The first branch is created only after checking an empty remote and a clean index, and a lost remote branch is never recreated silently. Each confirmed save on a computer records a signed receipt, so another device can tell whether a save actually reached the remote. The backup list shows each saved state's branch, time and remote confirmation, and also lists files not backed up. If publication races repeat 6 times backup stops instead of contending for the branch again. After a stopped round it rescans, and an interrupted upload recovers by its own commit instead of overwriting another computer's work.

Renames reported by Obsidian travel as a separate commit before the edited text, and a rename that changes only letter case goes through a temporary name so comments, tasks and rules follow the note. A folder replaced by a symbolic link is left untouched locally and in the shared repository. Before replacing a file Orbit checks for open handles, including Windows sharing locks, and retries only the affected paths. An untracked local file blocking an incoming file is moved aside under an exclusive local name and listed on the sync page after a restart. If one commit contains two names that map to the same file on macOS or Windows, pulling stops and reports both paths.

A stale local index lock is offered for removal only when it has not changed for 10 minutes and no Git process is running, and identity and inactivity are checked again at confirmation; a person removes it with **Remove stale Git lock**. Git never treats a partial pull as your local rollback, and interrupted installs are recovered before comparing changes, keeping work staged afterwards.

Many situations make Git stop, and the sync page writes each cause beside the file with a next step; the complete list with remedies stays in [the guide](../guide/devices.md#when-syncing-stops). The first group, and the one people meet most, is simply being offline or a server timing out: edits stay on this computer and Orbit retries by itself. Next come sign-in and permission failures: log in again in your usual Git program, such as GitHub Desktop, or ask the repository owner for write access. A third group is an unfinished rebase, merge, cherry-pick or bisect, or a detached head; finish or cancel that operation in the Git program where you started it, or switch back to your usual branch.

The fourth group is a branch or remote address that changed since first sync, or history on the server that was rewritten. If you meant to change it, press **Follow again**: Orbit saves your local commits on a new branch starting with orbit-kept- and returns the current branch to the server's line without touching working files. If you want your commits to stay on this branch, press **Keep my branch** and the next sync tries again.

Setup problems also stop Git cleanly, including a vault inside a larger Git repository, an unknown SSH host key, or Obsidian Sync still active on the same repository. On a computer that uses GitHub you can turn on **Check GitHub before fetching** to ask whether the branch tip moved before fetching. It trades one API request per check for fewer unnecessary transfers.

### Alone and on a phone

In a personal workspace on a computer the owner chooses the backup repository, and backup commit titles name changed notes. In a team workspace **Live backup with Git** is not shown; instead maintainers set an **Approved Git destination**, and only its fingerprint is published. Shallow clones show only partial note history, and worktree lists tell your checkout apart from other worktrees and their branches without switching yours. Phones and tablets cannot start Git. They use Obsidian Sync or a shared folder to reach the computer, can open **Show Git backups** to check backup state and receipts, and open edit history for versions kept on the device.

### What an agent can do

An agent reads backup state and worktrees freely. Starting a backup asks the person first, and Git settings such as **Git sync** and **Live backup with Git** also ask the person before changing. Confirming a backup destination, clearing locks, restoring timers and rewriting ignore rules are reserved for the person.

| Purpose | Operations |
| --- | --- |
| Read backup state, holds and open backup views | `git.backup-status`, `git.list-backup-holds`, `git.open-backups` |
| List saved states and worktrees | `git.list-saved-states`, `git.list-worktrees` |
| Review Git setup and record a confirmed receipt | `git.review`, `git.record-receipt` |
| Back up now, with a person's confirmation | `git.backup-now` |
| Confirm destination, clear lock, restore timers or update ignore rules (person only) | `git.confirm-backup`, `git.clear-lock`, `git.restore-timers`, `git.update-ignore` |

Input, results and refusals are in the [git reference](../reference/git.md). Working with GitHub issues and pull requests after connecting belongs to [the GitHub module](03-tasks-board-workflow.md#github-forge).

## Edit history (`history`)

History answers a plain question: what did this note look like, and can I have that paragraph back without losing today? Open it with the command **Show the history of this note**, from the margin button or from the file menu. The page lists versions by local day and keeps comparisons inside the page width, with the note title beside its folder. You can filter by time or person, press **Clear filters** to bring back filtered-out versions, or press **Load more versions** when only recent ones show. Property-only edits are kept out of **More**. You can also open a selected version as a separate note with **Open as new note**.

One timeline draws on several sources, and each row names where it came from. On every device it includes Obsidian's File recovery snapshots and Obsidian Sync versions, including versions saved under an earlier name of the note, even when Git is off. It also includes local versions kept on this computer, and on a computer it reads Git commits in read-only mode without touching the repository. How far back you can go depends on what each source still holds, and a status line below the list expands to explain a source that could not be read.

Past paths matter for privacy. Orbit shows you only versions you are allowed to read at the path the note had back then. If a note once sat in a restricted folder and moved to a shared one later, someone who could never read the restricted folder does not get its early versions from Git history. Reading authors from old commits applies the same rule to each past path. A shallow clone carries only part of the commit history, so its Git source shows only the versions it actually has. You can read more about how sync sources are gathered under [Obsidian Sync](#obsidian-sync-obsidian-sync).

Pick a version to compare. **With previous** shows what changed in that version, and on wider screens **Highlight in the note** finds the change in the note as it stands now, or explains why the passage is no longer there. **With note now** compares the chosen version with today's note: on wider screens read changes in one column with **Inline** or side by side with **Split**. To take back one passage, choose the earlier wording right in the comparison; passage restore keeps hidden properties intact and leaves today's other edits alone. Press **Restore this version** only to put the whole note back as it was.

Restoring is guarded on every side. The version you see must belong to this note's own history, resolved across renames, and Orbit checks again that the note has not changed since you looked; if it did, press **Refresh** and compare again. Before replacing anything, the current version is kept on this device, following the kept-copy rule described under [Protection](#protection-guard). Versions larger than 1 MB cannot be shown or restored. In a team workspace you can also filter by member; in a personal workspace the member filter is hidden and diffs draw from whichever local sources are enabled.

Comments and task lines stay tied to the version they were written on. When a version carries comments, expand them and press **Open thread** to read the thread beside the passage it was about; comment threads themselves live in [Comments](05-collaboration-comments-messages.md#comments-comment). Changes to tasks and mentions inside a note, including lines edited by hand, are recorded before and after as material for the task timeline in [Tasks](03-tasks-board-workflow.md#tasks-task).

**Since last look** answers who changed this note since you last read it. Orbit remembers the exact latest version it showed you from each source on this device, rather than a clock time or an open tab. If the history view was open behind other windows you never looked at, it does not count as read. Offline edits from another member that arrive late therefore still appear here. On a phone or tablet you get the same timeline from File recovery, Obsidian Sync and local kept copies, but Git versions can only be read on a computer.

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

Accounts connect Orbit to outside services that charge or identify you: model providers for AlphainO, and GitHub for issues and pull requests. Model accounts live on the Agent settings page under **Model and accounts**, reachable through **Find in settings** in the command palette. Without connecting a model account Orbit still manages notes normally. The page lists ways to connect: API keys, your own model server on a computer, installed programs and subscriptions such as Pi profiles under **Other agent programs**, and blocked sign-ins each with its reason. How you choose models, approve what text is sent and set spending limits belongs to [Models](06-alphaino-agent-search-memory.md).

To add a model account, press **Connect an account**, choose **Provider**, enter **Account name**, paste **API key** and press **Connect**. On this device only the member who added the account can select or use it. The key goes into Obsidian's keychain and is sent only to its own provider, never into settings, notes, shared records, logs or Git. Saving immediately checks the key by asking the provider for its model list, or checking the current key record on OpenRouter. This check requests no answer and sends no note text; on a phone or tablet only Anthropic also receives its required direct-browser header.

An account is not called ready until the provider has said yes. Beside its name the row shows **Not checked yet**, **No key in the keychain** or that the provider refused the key, with the reason. You can press **Recheck**, use **Rename**, or press **Enter another key** and then **Save and check**. Entering a different key ends every yes given for the old one, so Orbit asks before sending content under the new key. On a computer using Pi subscriptions, each profile keeps its own isolated Pi directory outside the vault. AlphainO can answer your own questions through a connected profile; the sign-in stays with Pi, and no token is handed over.

Removing an account is done by you on the account row: press **Remove** and confirm with the button that names the account. The account stops at once, running requests stop, and the key is deleted from this device's keychain; no other account steps in automatically. If the keychain refuses to let the key go, the row keeps the removal open until the key is gone, and an agent may finish removal only after that happens. The key itself stays valid at the provider, so revoke it on the provider's website if you no longer need it there.

GitHub sign-in is separate from model keys and separate from Git's own login. Git sync pushes and pulls with your computer's Git credentials or SSH keys, which you set up in a terminal or a Git client. Orbit's GitHub connection serves the GitHub tab and its features with an access token, opened with the command **Open GitHub**. Paste a token for github.com into **GitHub personal access token** and press **Connect to GitHub**. On a computer you can also let Orbit use GitHub CLI or Git credentials when you choose that sign-in way; a saved token is used automatically when the GitHub view opens. On a phone you paste a token instead.

A pasted GitHub token is stored only in the keychain under the account name, or kept only for the current session where you choose that. It never enters settings, notes, logs, messages or Git, and tokens taken from CLI or Git are sent only to github.com. Other plugins in the same vault can read Obsidian's keychain, so never paste a token into a note or a chat with an agent. Pressing **Disconnect** ends the session, deletes the saved pasted token and stops auto-connecting until you connect again. It does not revoke the token on GitHub; do that in your GitHub settings if needed.

In a managed or team vault, GitHub connection and publication can wait for the expected vault identity to be verified, showing the identity status screen while waiting. Orbit also compares the connected GitHub account with the expected vault login and refuses a different account until you explicitly allow it on this device; outdated connections are invalidated. Enabled GitHub features receive the host, login, numeric id and confirmation time without touching the token or signing in again. On a shared computer each member has separate GitHub connection state, last opened project and cached GitHub data. Transient failures retry from 15 seconds and again when the network returns, with separate guidance for rate limits, rejected tokens and account mismatches.

### Alone and on a phone

In a personal workspace GitHub is optional and you never need an Orbit account to use it. Orbit asks for GitHub only inside a GitHub feature you actually open, and has no team login to compare against or per-member GitHub lists to keep apart. Local GitHub caches stay on the device, never enter the vault or shared logs, and are cleared on disconnect or account switch. GitHub guides and retry help appear inside GitHub features rather than on model account pages.

### What an agent can do

An agent lists ways and accounts, runs a key check and can finish removing an account once its key is gone. Creating, changing or deleting model accounts and keys is for you alone. GitHub connecting and disconnecting have no agent-callable operation here and are done by you in the GitHub view.

| Purpose | Operations |
| --- | --- |
| List ways to connect and connected model accounts | `auth.list-ways`, `auth.list-accounts` |
| Check a model account with its provider | `auth.check-account` |
| Finish removing an account after its key is gone | `auth.finish-removal` |
| Add, change or remove model accounts (person only) | `auth.create-account`, `auth.update-account`, `auth.delete-account` |

Input, results and refusals are in the [auth reference](../reference/auth.md). Step-by-step GitHub connection is in [Work with GitHub](../guide/github.md), and the GitHub tab itself belongs to [GitHub](03-tasks-board-workflow.md#github-forge).

## Identity (`identity`)

Identity says who is acting inside the vault: you, your devices and your agents. It stays on all the time and you never sign in to an Orbit account for it. Open it from the command **Open identity and devices**, from the status bar prompt on a computer, or on a phone from Orbit's settings or a page title menu under **Identity and devices**. The overview shows you, your agents, your devices, setup steps and local diagnostics, and in a team lists members with their roles, usernames and join state. A GitHub no-reply address that already belongs to this vault can suggest a name, but it never grants rights.

Before joining, you pick a display name under **My name** in **Identity and devices**; after joining a team, the roster name stands beside your tasks and comments. Earlier spellings stay searchable locally, and showing them grants neither membership nor trust. Orbit checks current and former names and reserved broadcast names before publishing; if two people rename to the same name while offline, Orbit surfaces the clash for a choice rather than guessing, and an ambiguous mention is never redirected on its own. If your agent renamed you by mistake you can undo it. Each person also has an avatar with an initial and a colour assigned once at entry, identical on every device; the name tells who it is, never colour alone.

Each change carries the person and device behind it as Orbit verified them, never a name typed by the caller. An agent's byline shows its program, model and name together with the person who runs it, naming that operator once. On old records you can claim authorship with **I wrote that**; marking a record as not yours and taking it back likewise change only the displayed byline, with Undo, and never grant or withdraw device trust. The one exception is a device that Orbit started anew in a team and that still remembers its former key: there **Yes, confirm** also makes the rules from before apply again, and **Take it back** withdraws both. Clicking any name opens a member card with role, agents, earlier names and open tasks or mentions; a small line can also explain why that name stands on a record, naming the device that wrote it and who said here whose it is.

In a team, a shared record also has to prove which device wrote it, because anybody who can write into the shared log could put a colleague's name on a line. Each group of changes carries the signature of its device. Orbit checks the signature once and then asks whether you have confirmed that device as the member's. If not, the record stays readable, but a small shield stands beside it and it counts as nobody's own, so it gives no author rights. Point at the shield, or press it, to read the reason; an open thread also says **Unproven**. If the device only waits to be confirmed, the opened record offers **Show the device**, and the shield goes once you have confirmed it. Records from before the team was set up and records brought over from an earlier Orbit carry no shield; when opened, they say where they come from. In a personal space, and on private records, nothing is marked.

Devices prove themselves with keys and a comparison code.

Each device keeps its confirmed and removed lists outside the vault and signs a record inside it. On **My devices** you compare the code shown on both devices, then press **It’s mine** or **Confirm as their device**. Until a device is confirmed you still write normally and your words stay, while requests from other devices to your agents wait. Only the device holding the signing key may change its own record, even through Undo or a conflict choice. A replacement device never inherits trust from looking like an older one. In a team you can also confirm several code-checked devices together and see who else has confirmed each one.

For an agent on this device to answer another device, both devices confirm each other and you press **Allow requests** on its row under **Agents here**. It then appears under **Agents on your other devices** there, and the row names which devices may ask now. **Stop answering** pauses it again. After a restore from backup, every signed version of the agent card must agree before it answers; if this device was removed elsewhere or its records are older, agents show **Paused for other devices** until you press **Confirm this device**. Devices removed before stay removed, and agents you switched off stay off.

Removing a device is permanent: open **More actions** on its row and choose **Remove**, or open **Remove** on a confirmed device. It stops device trust and agent requests at once here and on devices that trust yours after syncing. Orbit lists both names for any of your devices that still let the removed device in until they sync; if a peer has not confirmed this device it will not stop the removed device by itself, so remove it there too. A removal cannot be undone by restoring a name, and earlier writing stays. Each syncing device already holds a local copy of vault files, so to stop a lost or departed device from reading or receiving new files you must also revoke its access on GitHub or in the Obsidian account.

Under **Advanced**, starting this device anew gives it a fresh key and comparison code while keeping what you wrote and your device list. Other devices must confirm it again. If the device lost its key, picking your earlier name after a reset links past bylines only. It restores zero access, private records or drafts, so ask another member to compare the new code first.

If local storage was cleared and Orbit asks who uses this device, you pick your earlier identity or **Somebody new** and press **Continue**. Until you choose it waits before writing, and local drafts may already be gone. In a personal vault choosing your earlier self reopens your private records on this device. On a shared computer each person's local drafts and private records stay under that person, and a first sign-in may claim the present area.

Silent devices are offered for cleanup after 180 days of silence, never for the current device or unreadable records, and permanent account keys are never revoked automatically. Team management adds the member roster and groups. Under **Members** you see who has joined and who has not, and you can add a name, rename it, mark it **Has left the team** or delete it, each with Undo. Somebody who joined under their own device is renamed only by themselves. Marking somebody as having left does not stop their devices by itself; device removal and GitHub revocation do that. Groups let one @ reach several members; two devices creating the same group offline make one group, two people can edit one at once, and members who left are never reached.

Invitations and joining carry names and keys, not rights. An invitation link opens a public key and a name for review; it selects nobody and grants no access. Joining under your own name can reclaim an entry only through one of your own devices, and keeps access to your verified solo work on it. **Note with member roster** can point to a note whose table first column holds expected names. Orbit rereads that note on change, treats its entries as names and never as proof, and stores them nowhere else.

Settings also give each member a page folder and a weekly report folder. A folder holding pages is never taken from somebody without their word. A move cut off by a crash finishes at the next start, while a move that still waits says why.

### What an agent can do

An agent reads identities, devices and cards, can update your display name, and can link or unlink old bylines with Undo. It can never confirm, trust, remove or renew a device, turn an agent's remote answering on or off, or join a team for you. Folder assignment and membership imports that grant authority also require a person.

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
  <img src="../assets/readme/plate-people-access-en.png" alt="Members, groups and folder rules of a team vault. Top left: the three members; Qing Lin is super administrator, Yining Shen maintainer. Bottom left: three groups of two people each. Top right: the dialog Who can edit for the field log with its rules unfolded: Yining Shen and Mu Zhou can edit, Yining Shen is in charge, the folder is unlocked and agents may edit. Bottom right: the same dialog for the methods, which Qing Lin can edit." width="100%"><br>
  <em>The page lists members and groups, and for each folder plain sentences say who can edit it.</em>
</p>
<!-- markdownlint-enable MD033 -->

Permissions say who may edit a folder, a note or a record, and Orbit asks the same rules before a write, an undo or choosing a version in a conflict. Open **Who can edit** from a note menu, status bar or command. It sums the rule up in one sentence, then shows **People in charge**, **Responsibility**, **Selected editors**, which folder rule it inherits from, and whether the team only gives reminders or enforces rules. Maintainers change folder rules in this window or in team settings through the same operations. If you cannot write there, the window offers **Ask to edit**.

A folder rule names people in charge, what they are responsible for and who else may edit. Anyone who can edit may set a note's **Priority**; its owner or a maintainer can set its edit scope to **Every member**, **Whoever is in charge, and chosen people**, **Only whoever is in charge** or **Use the parent rule**. Rules from different writers are read in the order they took effect; if ownership is unclear Orbit keeps the stricter rule, and old member names in an imported rule grant access only after a maintainer confirms the people. Unknown or ambiguous names are rejected and revisions are checked again before signing.

Rules follow identity, not paths, in two specific ways. A note policy carried over from an earlier store attaches to the lasting file key, so moves and restores keep it while a brand-new note at the old path does not inherit it. When somebody allowed to move a folder renames or moves it on this computer, Orbit carries its rules and its subfolders' rules along, even when two folders swap names. A rule that moves into a private folder becomes a private record. Rules damaged on disk are handled carefully too: Orbit retries reading, keeps the last imported restrictions and reports the problem, never overwriting the file or accepting half of it.

Independent of folder rules, any note or folder can be locked. Press **Lock** or run the lock command so nobody can change or delete it until **Unlock**. Choose **Keep agents out** to let only people edit. An agent can lift neither, and in fact an agent cannot even call the lock operation. A lock stays with the note through moves and renames. When rules are enforced or a note is locked, the top bar names who is in charge, and editor, properties and title become read-only while you can still select and copy text and still write comments. Hovering a folder in the file list shows inherited people in charge; on a touch screen open the folder menu instead.

In a team, **Enforce folder edit rules** turns rules from reminders into strict blocks across the editor, split view, sync, board and GitHub. **Protected paths** (under [Protection](#protection-guard)) and locks stay active even when folder rules only remind. When enforced, every create, move, rename, copy, delete, archive and restore checks all subfolders, destinations and attachments; one refused item stops the entire action.

| Case on a Git computer | What Orbit does |
| --- | --- |
| Edit or move that crosses a rule | Held under **Files for you to decide**; chained renames and replacements stay grouped without blocking unrelated edits |
| Author inserts their own standalone vote block | Passes unless locked, protected or mixed with unrelated text (rules in [Decisions](03-tasks-board-workflow.md#decisions-decision)) |
| Authorized review, resend or link from an allowed move | Passes through normally |

Before resolving a conflict Orbit checks current rights on the note or task, on a task's old and new home notes, and on the sync destination. On **Ask to edit** Orbit creates a linked task for the first person in charge (task links live in [Tasks](03-tasks-board-workflow.md#tasks-task)) or opens an existing open request instead of making a duplicate; it never grants a right or shares a private path, and says plainly when nobody is in charge. For a held file you can ask for access or take the other version after Orbit saves your local copy first. Batching with **Keep local copies and confirm** stops at the first file whose version changed and reports how many it handled.

Visibility of a record is separate from edit rights. An owner decides whose lists, links, search, inbox, undo and agent reads show a record. If rules conflict or break, nothing is shown, and live lists recheck when rule inputs change. This filters Orbit's views, and it keeps nothing secret from someone who already has the files on disk. Inbox display itself belongs to [Inbox](05-collaboration-comments-messages.md#inbox-inbox). Maintainers have defined powers with clear edges. They may resolve or move eligible threads under their own names while original words and reactions stay with their authors, and they can change restricted tasks or manage decisions. Yet only a voter casts their ballot, and only the named tie-breaker settles a tie.

Maintainer status resolves from verified signatures when available and from the team file otherwise, keeping the tie-breaker role separate. Importing a team store is maintainer-only and never open to an agent; it waits until old files finish syncing and reports what still needs attention. Shared file cleanup and task-history compaction are maintainer-only, while local cache repair works on every device. Maintainers can also review incoming Git commits that crossed current rules, even when the author's login is unknown, and clear only entries they reviewed; clearing never undoes files.

Use an orbit code block in a note with access: on its first line to show a set of rules. A line starting with under: limits the list to one folder, and the older orbit-access block still works. Private rules are omitted, and a standalone task is judged by its own rights: linking it to a note is a reference and never a request to edit that note.

### Alone and on a phone

In a personal workspace folder rules, owners, access requests and edit-crossing lists are hidden, while locks, keeping agents out, note priority and local path safety stay active. Visibility rules from teams are never consulted, though the kernel still filters private records for each run.

Permissions also opens versions and folder activity from **Edit history**. Edits group by day and writer using recorded sessions or gaps of 30 minutes, and 20 versions load at a time. Permission changes appear in Activity. On phones and tablets Git does not hold unauthorized edits; you receive results through Obsidian Sync, and locked notes still open read-only. Task edits on the board or in details check task, home note and parent first and change neither note on refusal.

### What an agent can do

An agent checks whether a path can be edited and sets note priority directly. Changing or removing edit rules needs your confirmation on the proposal. Locking notes, restricting agents, confirming old rule names and clearing reviewed crossing lists are for a person only.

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
    <img src="../assets/readme/sync-privacy-boundary-en-light.svg" alt="How far six kinds of things travel. Notes, attachments, tasks and comments reach your other devices and team members. Private records reach your other devices only in a personal vault and never the team's Git. The search index, drafts and API keys stay on this device. Passages in a question go to the model service you chose only once you agree." width="100%">
  </picture><br>
  <em>Notes and shared records travel with sync, private records stop before the team's Git, and the index and keys never leave this device.</em>
</p>
<!-- markdownlint-enable MD033 -->

Protection is on all the time and mostly invisible until something must not happen. Without it, private drafts would be pushed to a team server, a crash could wipe out hundreds of files on every computer before anyone looked, and unreviewed plugin code could load at startup. You meet it in **Sync and backup** through **Additional private folder**, **Sort Git-ignored files** and **Mass-deletion limit**, in **Maintenance** under **Local file copies**, in team settings under **Protection rules and signing**, and on the sync page whenever held files or deletions need a person. Its boundary sits between files on disk and the carriers that carry them away.

Any folder named private in English or Chinese at any depth, along with the private record folder under `Orbit-Ob/private` and its legacy path Orbit/private, stays on this device during team Git sync, even if Git tracked it before. Trailing spaces or dots in a folder name do not make it public, because Orbit checks path parts by its own rules rather than trusting filename limits. Personal and device settings can add more private folder names; they can never remove protection set by another layer. Team uploads pause only if an old protection list cannot be read, or team choices conflict, until a maintainer confirms a folder or none; receiving from others continues.

Exclusion is not blocking incoming changes. Excluded, archived, Obsidian-ignored and private folders are left alone by tools unless you or your own private agent ask for a change, and shared requests stay out of private notes. On a Git computer **Sort Git-ignored files** is on by default. Stray ignored files, except open files, key files and environment folders, move under the same relative path into the private folder when that destination is itself ignored. Existing copies stay, and a local source never leaves when the destination is not ignored. For Obsidian Sync, private folders must also be excluded on each device; in a personal workspace Orbit offers to exclude them for you and checks exports and remote agent requests.

Say this plainly: a private folder is separation, not encryption. Its files on disk are ordinary readable files; what Orbit protects is that they do not enter Git commits or shared records. Excluding a folder never erases copies already sent: anything pushed to Git before exclusion stays in the remote repository and its history until someone removes it there. Choose private folders before the first upload, and Orbit warns if an old copy might still be shared. Moving a shared file into a private or ignored folder removes the old shared copy on the server while keeping your local file. Private Orbit records under `Orbit-Ob/private/log/` are excluded from team Git, yet in a personal vault they can sync to your own other devices through your Obsidian Sync.

Mass deletions are held in both directions above the lowest limit that applies to you. Set it with **Mass-deletion limit** between 0 and 100 files in 10 minutes. A shared record disappearing without proof that its acts survive compaction is held too. Bulk returns to earlier versions are counted separately against the same limit. A move matched one-to-one by version to a new permitted path is not a deletion. In the settings screen today **Mass-deletion limit** saves **On all your devices** for your own account, rather than into the team layer. On Obsidian Sync large deletions cannot be held in flight; Orbit detects them and helps you restore.

To decide a held batch, open the list on the sync page. Orbit names the source device when it is known. Press **Restore the files** to bring them back or **Confirm the deletion** to let the deletion through; when earlier versions are involved, choose **Use the server's version** or **Send these changes**. Only a person in the window can confirm, and the decision covers only the exact versions you just reviewed. If files or permissions change, or the review window closes, review again; an agent can never approve a batch.

Kept versions on this device protect you when Orbit replaces or sets aside a file. Before replacing or setting a file aside, Orbit keeps a complete copy here for 30 days, up to 512 MiB or 20,000 versions, separate for each person on a shared computer. Personal typing needs no extra copy, and a clock jump cannot erase copies. These copies never sync. Even after a notice is gone, open **Maintenance** in Orbit settings. Beside **Local file copies**, choose **Browse**, then **Show copies**. Filter a page by path and select a version to preview it as plain text when available. Save and close the note, then choose **Restore** and confirm the path and time. Orbit keeps the current file before restoring the complete copy. If there is no room, it refuses the replacement. When an interrupted note cannot be repaired safely, its full copy is kept and offered by name on this device.

**Protected paths** in team settings keep listed paths off-limits with static or per-login exceptions, even when edit rules only remind, and member versions are saved aside. **Restrict top-level folders to maintainers** limits creating, renaming, moving, copying or deleting top-level folders and vault-root items to verified maintainers in both explorer and sync. Only maintainers' edits to `.gitattributes` are accepted, and binary files such as images or PDFs that attribute rules would rewrite are held. An optional pre-commit hook, **Check protection before Git commits**, stops manual Git commits to protected paths without replacing an existing custom hook.

Maintenance rights come from verified maintainer identity, never from a Git author date or from whoever merged a commit. One verified **Super administrator** appoints multiple maintainers or uses **Transfer authority** to hand that role to one of them. Maintainers manage the roster from Team settings and changes reach every device even when lists change at the same time; a maintainer cannot appoint peers or empty the roster, and a migrated team with several maintainers can appoint its first administrator once explicitly. Checks look at the original author, not the merger, and while the Orbit store roster is authoritative they ignore `Tools/obsidian/sync.json` and require current maintainers for new files and unpinned signer changes.

Maintainers can turn on SSH signature checks on team-file commits, inspect fingerprints and pin trusted keys from Team settings on a Git computer; phones and tablets have no SSH commit signing and verify maintainer acts through signed device keys instead. On a brand-new device that cannot yet verify maintainers, protected files, restricted folders and new top-level folders wait while ordinary notes still sync. Pulled team settings or plugin builds without a verified maintainer author, failing list checks or failing to start leave the previously running version in place. Unapproved files of a team plugin are moved aside before Obsidian loads them, while plugins you installed by hand yourself stay untouched.

### Limits and phone behavior

Rules and locks are enforced inside Orbit. Anyone with direct access to the folder on disk can still edit files in another editor or send them with another Git program, as explained under [what rules cannot prevent](../guide/lead-rules.md#what-rules-cant-prevent). Personal settings and unsafe agent targets stay protected in a personal workspace, and binary filtering works when Git is on. Automatic ignored-file sorting, pre-commit hooks and plugin build checks run on computers with Git. Command-line installers check vault markers and settings before touching a personal vault, and refuse to uninstall a managed team vault even with an override; install on a phone through Obsidian or Obsidian Sync instead.

### What an agent can do

An agent reads protection status and holds, but for private folders it sees only totals grouped by reason and never paths. Confirming deletions, editing protected paths, pinning signers, handing over maintainers or approving builds are person-only and maintainer-only where marked. Reading or restoring kept versions and importing old protection lists likewise exclude agents.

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
