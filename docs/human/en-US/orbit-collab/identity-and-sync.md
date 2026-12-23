---
added: 2026-11-15
updated: 2026-12-23
origin: agent
status: review
---

# Identity & Sync Guide

English | [简体中文](../../zh-CN/orbit-collab/identity-and-sync.md) · [Architecture](../../../agent/orbit-collab/architecture.md) · [Agent bridge reference](../../../agent/orbit-collab/agent-bridge-reference.md)

> [!CAUTION]
> This guide was drafted by an agent from the verified Orbit in Obsidian Team 0.1.0-dev.20 source code and is open for team review.

**Orbit Identity** and **Orbit Sync** form the foundation of an Orbit in Obsidian Team vault. Together they answer two questions every team faces on day one: *who is making this change, and how do everyone's edits converge safely in Git without interrupting active writing?*

## How Orbit Identity Recognizes Team Members

### Zero-Login Detection Through Git Config

Orbit Identity requires no separate account server, password prompt, or browser OAuth redirect to recognize you inside the vault. On startup, it inspects the vault repository's Git identity (`git config user.email` and `user.name`):

- **GitHub noreply recognition**: Standard GitHub noreply addresses (`<id>+<login>@users.noreply.github.com` or `<login>@users.noreply.github.com`) resolve immediately to your exact GitHub handle.
- **Roster matching**: Email addresses or usernames registered in `Collaboration/team.json` map cleanly to your member profile even on custom corporate email domains.
- **Consistent attribution across humans and agents**: Local AI agents query the same active identity before working on your behalf and record `Assisted-by` commit trailers so human writing and agent assistance stay clearly distinguished in team statistics and audit logs.

When the Git account changes while a dialog is open. The dialog hides what was typed and says which account started it. The text is there again when that account is back, unless the dialog was closed meanwhile. This holds for tasks, notices, new decisions, your member card, new notes, page permissions and project bindings.

### Team Roster, Roles, and Authorship Attribution

**Identity and members** (the status bar's person, or the command **Open identity and collaboration status**) lists the team as rows with each member's avatar, name, login and badges; choose a row to open the member's profile. When notes could not be read for tasks, it explains each one: why in plain words, on which line, and three ways out: **Open at the line** to repair it, **Edit history** to bring back what was lost, and **Check again** once it is fixed. Orbit keeps the tasks it read from such a note last and never changes the note itself.

Maintainers manage the active roster through **Orbit Identity** settings or the command palette:

- **Maintainers** can update workspace governance rules, folder access policies, team roster entries, and repository bindings. When a member's folder is moved outside Obsidian, a maintainer's device updates that member's folder record at its next start, so the member's own device does not have to start first.
- **Members** have full read/write access across shared domain folders, personal memory files, tasks, comments, reviews, and votes.
- **Guests** or inactive accounts retain historical attribution on past notes, comments, and ballots without holding write permissions on restricted paths.

For every Markdown note, **Orbit Identity** tracks both the original creator and subsequent contributors, normalizing YAML metadata cleanly when asked while telling pages that people wrote from pages that an agent wrote for people (`agent` in `Author`; before the 0.1.0-dev.17 migration, `origin: agent`).

From development build 0.1.0-dev.17, a page shows seven properties only: `added`, `updated`, `Author` (everyone who created or edited it; `agent` marks a page an agent wrote for people), `Owner` (the one person in charge, handed on by the owner or a maintainer), `Agent` (the harness and model, such as `Pi · Opus 5.5`), `Reviewer` (people) and `Types` (`State`, `Changelog`, `Log`, `Research`, `Summary`). Review progress shows as the color of the callout at the top of the page (red waiting, orange changes requested, blue revised, green approved); the plugins keep the rest of their state to themselves. Existing pages switch to this form when a maintainer runs the one-time migration.

The people properties (`Author`, `Owner`, `Reviewer`) show members by name. Choose people with the mouse, or press Enter or Tab on the property's name to reach its people control by keyboard; after a choice the focus returns there, and the field changes in place without flashing, also while a sync brings someone else's change. To remove a person, point at their avatar and choose the small × on its top-right corner, or Tab to it and press Enter; it shows on hover, on keyboard focus and always on touch screens, and nothing moves when it appears. Click an avatar to open the member picker and choose again; the round dashed + opens it too (0.1.0-dev.19). Each member has the same colour in the picker as in the field, an avatar shows the member's full name when you point at it, and pointing inside the picker shows no tooltip.

### First Start: the Getting Started Guide and the Tour

On a member's first start, **Orbit Identity** opens **Getting started** in the main window: what Orbit in Obsidian Team is, the plugins that arrived, and a short list of first steps that tick themselves. A member who joins an existing team gets a short path (identity, sync, notifications, the tour, a first task); the person who sets up a vault without maintainers gets the setup path, where **Work alone for now** is a real choice and sharing the vault can wait. **Show me around** starts a tour that points at the real controls (the panes of Split View, the Board, notifications, comments and decisions); Enter goes on, Escape ends it, and the tour resumes where it stopped on this device.

Closing the guide is remembered for your account, so it never comes back unasked; a guide that was never closed opens again at the next start. Open it again from the command palette (**Open the getting started guide**, **Show me around: a tour of the interface**) or from **Settings → Orbit Identity → New members**. While the guide is open, a waiting plugin update waits too; the guide says so, and the update installs once you close it.

## Folder Ownership and Access Rules

### Path-Prefix Ownership Policies

Large team vaults stay orderly when critical folders have clear stewards. Through `Tools/obsidian/access.json`, maintainers and folder owners can assign path-prefix rules:

- **Built-in governance protection**: Workspace entry guides, shared templates, tooling scripts, plugin configuration, and another member's personal memory file are automatically protected from non-maintainer edits.
- **Delegated folder owners**: A product or design lead can be designated owner of a specific folder subtree, allowing them to manage sub-rules and review edits inside their area without needing full vault maintainer privileges.
- A damaged rules file opens nothing: When `access.json` or `protection.json` cannot be read, for example after a slip in a hand edit, every device keeps the rules it knew and its status names the file. Nobody loses work meanwhile. Once a maintainer has repaired the file, the new rules count from the next sync on; until then **Owners and permissions** changes no rule, so that none gets lost.

Orbit Identity uses the maintainers verified by Orbit Sync even if each device keeps its own Identity settings. If Identity cannot read the maintainer list in `sync.json`, the status names the file. Identity keeps the last known list and tries again. Without a previous list, enforced rules keep notes with uncertain permissions read-only. A missing list alone never locks the text when rules are advisory.

**Changing a page’s priority or permissions.** Choose **Set priority and permission** from the note’s menu. If someone else changes the settings before you save, review the updated fields and save again. If you both edited the list of editors, the dialog shows both sets of additions and removals. If you switch Git accounts during the check, review the account and save again. A pending rename keeps the name of the member who made it.

If you commit with Git yourself, a protected folder name also covers a file with that name. An exception does not let you create a new top-level entry. The optional hook checks mixed case and accented spellings. At a level with a non-ASCII protected name, it can refuse a spelling it cannot compare safely. Check the path in the message with a maintainer.

When a page gets a new owner, its restriction stays. If a maintainer hands the page over, everybody keeps the rights they had. If the owner hands it over, the stricter of the owner's and the maintainers' settings holds, so nobody gains a right; the new owner can name editors again. What a maintainer had restricted, opened or handed over also stays as it was when they hand the role on.

**When a new page takes the name of a deleted one.** If a maintainer had restricted the deleted page, the new page may start with that restriction and priority: Orbit cannot be sure that it is another page. Its owner can change both at once under **Set priority and permission**. If somebody renames a page while a colleague deletes it under its old name, the page stays under its new name and keeps its permission and priority.

### Commit-Time Access Holds Instead of Data Loss

What happens if you accidentally edit a read-only guide in Obsidian—or an external script modifies a protected file on disk? Orbit in Obsidian Team never silently deletes your local work, nor does it let an unauthorized commit break the shared remote push.

With edit rules enforced, **Orbit Sync** checks the team’s saved page settings, whatever else stands among the page's properties. Only if it cannot tell who owns a restricted page, for example because `Owner` appears twice with different names, does every edit stay on this device, the owner's too, until a maintainer corrects the property. If recent renames cannot be checked, page edits wait for the next check while other files sync. After a store move, a leftover copy of a page record in the old folder no longer sets its permissions.

**Orbit Sync** shows these changes as held:

1. Permitted edits in your vault continue syncing to teammates normally without being blocked by the held file.
2. The status bar says how many changes are not synced for lack of permission, and the sync status lists each held note with the people in charge of it.
3. For each held change you can **Ask to edit**, or **Discard my change**, which saves your version in `.git/orbit-sync/kept/` first and brings the team's version back (**Discard all** does this for every held change after one confirmation). Once someone in charge gives you the right, or the team turns the rules off, the held change syncs by itself.

The original hold time survives a restart. If a save arrives after the copy, **Discard my change** stops rather than overwriting the save. Check the note before trying again. If **Ask to edit** fails, check the error before retrying: the owner is asked only when a task is created.

## How Orbit Sync Merges Work Without Friction

**Which repository syncs?** Orbit Sync uses the vault’s own Git repository even if you opened Obsidian from a terminal set up for another one. A repository inside the vault appears under **Not synced**; sync that folder separately.

**Starting an empty repository.** Let one member push the first note before anyone else clones the repository. If two people make independent first commits, Sync leaves the second person’s notes on their device. Clone the team repository into a new folder, then copy your edits across. Compare notes with the same name before replacing anything.

**Missing upstream branch.** If the branch disappears, Sync does not recreate it with your next edit, even after a restart. Your changes stay on this device. Ask a maintainer to check the branch, then use **Sync now** once it is restored. A first push can create a branch only if the remote has no branches or tags and this device has no record of the branch.

### Three-Way Word, Frontmatter, and JSON Merging

Raw Git merges line-by-line, turning two harmless typo fixes in the same paragraph or two YAML tag updates into conflict markers. **Orbit Sync** replaces raw line conflicts with domain-aware three-way merging between the common Git ancestor, your local file, and incoming remote commits:

- **Word-level prose merge**: Orbit Sync matches lines first, then combines edits to separate phrases on the same line. A new list item never borrows words from its neighbour. If inserting a heading above it would move it to another group, compare the two passages on the conflict card. New note properties stay above a first line added by someone else. If both people add the same item at the same place and continue the list differently, the shared item appears once. Two people can add, delete and reword different items of one numbered list; the list is numbered again afterwards. Code inside fences merges by whole lines, even in a quote or list.
- **Structured YAML frontmatter merge**: Independent property updates (such as one teammate updating `status` while another adds a tag) reconcile key-by-key while preserving valid frontmatter formatting.
- **Deterministic JSON & JSONL merge**: Collaboration records and monotonic member state files merge structurally so background status updates never collide.

When both people change the same words, one deletes a line the other rewrites, or there is more than one possible match, **Orbit Sync** keeps your text and shows the other version on a conflict card. It saves a snapshot in the recovery journal before merging and never inserts `<<<<<<<` markers in the note. An old conflict never takes away newer work: when the file changed after the conflict, the choice is refused and you decide by hand.

If Git cannot verify a conflict copy, Orbit Sync leaves both files in place. If your choice was saved but the card could not close, choose the same option again. Orbit Sync checks for newer edits before finishing and does not repeat the edit. You can settle a batch of conflicts or undo individual deletions without approving an unrelated loss.

**Two names for one file.** If you and a teammate rename a file differently, each version keeps its own name and edits. The conflict card shows both names. Compare the files and decide which name to use. **Got it** closes the card without deleting either file. If another note was created under the new name, look for it in a separate conflict copy.

**Two reviewers at once.** Orbit Sync merges the generated review line for the same request without asking you to choose a version. A request for changes takes precedence over approval. Text you add to the line or the rest of the page still goes through the normal merge.

### Undo-Safe Live Editor Patching

Traditional Git sync plugins reload the entire file on disk when remote changes arrive—jumping your cursor, resetting scroll position, and wiping out your `Cmd+Z` / `Ctrl+Z` undo history.

When a note you currently have open receives remote updates during a background pull, **Orbit Sync** computes a minimal CodeMirror 6 transaction patch and applies it directly into the live editor buffer. Your cursor stays anchored to the sentence you are typing, your scroll viewport remains steady, and pressing Undo still reverses only *your* own typing. When a colleague renames, moves or archives that note, its tab goes along and you go on typing in the same place.

## Safety Guards, Recovery Journal, and Private Files

### Cryptographic Commit and Plugin Verification

- **Who may change the team settings**: **Orbit Sync** judges each change to the team's Obsidian settings and plugin files by the maintainers in force at the commit that wrote it, never by a merge commit, so a member's commit of `Tools/obsidian/sync.json` never makes that member a maintainer: to take somebody on or off, a maintainer commits the list. When the vault's history is replaced or another vault is merged in, the maintainers your device knows stay in charge. When you hand the team over while another of your devices changes the same file, the person you named is in charge, and someone who was taken off does not come back with a late change. If two versions of the list contradict each other, for example because two maintainers took each other off, everybody they name stays in charge, and the sync status asks one of them to save the file with the right list. Once the team keeps `Tools/obsidian/allowed_signers`, a maintainer's commit must also carry a valid SSH signature made with that maintainer's own key: each line of the file names its maintainer by GitHub login, commit e-mail address or GitHub noreply address, and a signature with another person's key does not count.
- **Names that differ only in letter case**: Mac and Windows keep `Notes/Plan.md` and `Notes/plan.md`, or `.obsidian` and `.OBSIDIAN`, as one file. When a pulled change would add such a second spelling, **Orbit Sync** pulls nothing and stops with a message that names both paths; a maintainer removes one of them with Git, and the sync continues by itself.
- **Pictures and other binary files**: when the repository's `.gitattributes` would change a picture, PDF or archive as if it were text, **Orbit Sync** keeps that file on your device instead of committing a damaged copy, and the sync status says so; it goes out as it is once a maintainer fixes `.gitattributes` (for example with `*.png binary`).
- **Nothing is deleted or turned off because a check failed**: When **Orbit Sync** cannot check who changed a pulled settings or plugin file, this device keeps the version it ran before the pull, holds the file from commits and lists it in the sync status with the reason. That also holds after a restart, and it ends by itself: as soon as the check succeeds, or the team's plugin list names the update, the device takes the new version. A new file stays on the device. If a member adds a plugin file that no maintainer has approved, Orbit Sync moves it to `.git/orbit-sync/kept/` so Obsidian cannot load it. If the move fails, contact a maintainer before restarting. A plugin that was already on your device stays, also one that you installed by hand or build yourself, and a member's newer build of it waits until a maintainer commits one. Only plugins missing from the maintainers' list of enabled plugins are turned off.
- **Safe plugin hot-reload**: When shared plugin files update on pull, **Orbit Sync** validates bundle SHA-256 hashes before reloading plugins in place, keeping your workspace current without requiring an Obsidian restart. Reloads wait while you write a comment or a popover or temporary notice is open. A plugin with unsaved work waits too. If a notice offers to reopen or copy an unsent comment, Orbit Comments waits until you act on it or dismiss it. Other plugins can update in the meantime. If an update fails to start, the previous version runs, even after a restart, until the next update arrives or you update Obsidian. If a newer build arrives during a reload, it gets its own attempt. If a file is busy while **Orbit Sync** updates itself, it keeps the running version and tries again. If Orbit Sync cannot read or save its record of local versions, changes to settings and plugins stay here while notes continue to sync.
- **If a plugin does not update**: Finish any draft, including in a pop-out window, then pause for five seconds. Orbit Sync tries a reload up to three times. **Apply team settings now** retries a failed start. If a plugin stops responding, Orbit Sync names it after 30 seconds and continues with the others. The restart warning clears when the plugin finishes loading or accepts a settings update.
- **If a teammate saves first**: If a pull updates the folder rules, shared plugin settings or `.gitignore` during a save, Orbit keeps the new file. If you see a warning, review the latest version and try again.
- **Sharing plugin settings**: Changes to different fields in the same group merge. A removed entry stays removed, even if its name contains a dot, such as `notes/plan.md`. If a plugin repeatedly writes its own value, Orbit Sync names the setting and keeps that value on this device. A maintainer can list device-specific keys under `local` in `Tools/obsidian/sync.json`. Waiting for a reload does not count as a failed update.
- **After a manual or interrupted pull**: Orbit Sync also checks themes and snippets on startup and at the next full sync. If a shallow clone lacks the history needed to verify team settings, run `git fetch --unshallow` in the vault and restart Obsidian. Separate edits do not stop Orbit Sync from restoring a team file. Only three undos of the same change in ten minutes pause that undo.
- **Local settings**: A team update keeps local changes you just saved, such as excluded folders. After reinstalling a plugin, a maintainer's device restores missing settings from the team instead of sharing the defaults.
- **If the vault history changes**: A device that knows the maintainers keeps its list if the new history starts with a list from someone it does not recognize. The protected folders, the edit rules and the private folder it knew stay in force meanwhile. Ask a maintainer to check the history before applying updates.
- **If a new device cannot tell who maintains the team**, for example after a shallow clone: It follows the team's rules as they stand in the vault. Protected files, restricted folders and new top-level folders stay on the device and are not lost, and every other note syncs. The sync status says once what to do.

### Signed maintainer commits

From Orbit in Obsidian Team 0.1.0, once the team keeps `Tools/obsidian/allowed_signers`, every device counts a maintainer's commit of team settings, plugin builds, the plugin manifests, `sync.json` or the signers file itself only when it carries an SSH signature made with that maintainer's own key. **Orbit Sync** on a maintainer's device signs its own commits; members need no key. A change in a maintainer's name that is unsigned, or signed with someone else's key, is ignored on every device, and the notice says that the signature is missing; make such a change again on the maintainer's device. A forged change of the signers file changes nothing.

Each device also remembers which signers file it trusts: the first one it sees, the maintainer's own on the maintainer's device, or the one whose key fingerprint its member entered. From then on it follows only changes that a key of that file signs. A second signers file that someone commits on a side branch, or at the same moment as the maintainer, takes over nothing; a device that sees two before it has chosen asks its member instead of guessing.

**Turning it on (the maintainer, once):**

1. Update every device to a build that pins (0.1.0-dev.18 or later) and check in the device records that all of them run it: older builds treat a forged change of the signers file as fatal and choose between two signers files by themselves.
2. On each maintainer device create a key used only for signing: `ssh-keygen -t ed25519 -C "orbit-signing <login> <device>" -f ~/.ssh/orbit_signing_ed25519`. Keep the key in ssh-agent if it has a passphrase: Orbit Sync cannot type one, and then holds the change. Read its fingerprint: `ssh-keygen -lf ~/.ssh/orbit_signing_ed25519.pub` shows `SHA256:…`.
3. Configure Git for the vault only (run in the vault folder): `git config gpg.format ssh`, `git config user.signingkey ~/.ssh/orbit_signing_ed25519.pub`, `git config commit.gpgsign true`.
4. Announce the fingerprints with the update notice, in a way the members know comes from you (in person, or a channel outside the vault). Each member pins it in advance: **Settings → Orbit Sync → Maintainer key → Pin a fingerprint in advance**; an agent calls `sync.signers` with `action: "pin"` and `fingerprint`. A device that pinned the fingerprint never has to ask later.
5. Write `Tools/obsidian/allowed_signers` with one line per maintainer key: `<id>+<login>@users.noreply.github.com namespaces="git" ssh-ed25519 AAAA… orbit-signing <login> <device>`. The first field must name that maintainer: the GitHub noreply address of the commits, the login or the commit address. List maintainers' keys only.
6. Let **Orbit Sync** commit and push the file. It shares the signers file only in a signed commit, also before the team requires signatures, and your device pins that commit at once. From that commit on, unsigned maintainer changes no longer count.
7. Check at once: `git -c gpg.ssh.allowedSignersFile=Tools/obsidian/allowed_signers log --format='%h %an %G? %s' -- Tools/obsidian/allowed_signers` must show this commit as the file's first version, by the maintainer, with `G`. Then read back every device's pin: **Settings → Orbit Sync → Maintainer key** shows the fingerprints and how they were pinned, `sync.signers` answers the same for agents, and each device's diagnostics carry `sync.signers-pin` with the fingerprints. Every device must show the fingerprints you announced. Finally change one team setting and check that a member's device applies it.

**When a device asks:** a device that has pinned nothing and sees two or more unrelated signers files, or whose pinned fingerprint no signers file lists, trusts no maintainer change and says so in the sync status. Its member compares the fingerprints under **Maintainer key** with the ones the maintainer announced and chooses **Trust this key** on the right one, or pins the announced fingerprint. Never trust a key you did not get from the maintainer. Notes keep syncing meanwhile.

**Later changes:** a second device or a second maintainer gets a line in a commit signed by a key that is already listed (a second maintainer is also added to `sync.json`). To rotate a key, add the new line (signed with the old key), switch the device's `user.signingkey`, then remove the old line (signed with the new key); every device's pin moves along with these signed changes, and a removed key signs nothing afterwards, also on a branch made before its removal. A lost or exposed key is removed in a signed commit from another listed device. Keep two listed devices or an offline copy of a key: when no listed key is left, no change of the signers file can count by itself. Then the maintainer commits a new signers file with a new key, announces its fingerprint, every device pins it again by hand (**Trust this key** or the fingerprint), and the maintainer commits the team files again so that the new key signs them, because commits signed only by the lost key no longer count.

**When signing does not work:** if Git on a maintainer device cannot sign (no key configured, key missing, agent locked), changes to the team settings and plugins stay on that device with "signing is unavailable", the sync status says what to fix, notes keep syncing, and the held change goes out signed a minute after signing works again. The same holds when Orbit Sync cannot tell whether the team requires signatures, and the status names the error. Without a team requirement, a device with `commit.gpgsign` alone holds only the signers file when signing fails.

If Git’s signing settings cannot be read, protected changes stay on this device and ordinary notes still sync. If Orbit Sync cannot run the protection check itself, it waits and retries before committing.

**Agents and plain Git:** the configuration in step 3 belongs to the vault, so commits that agents make with plain Git in it are signed too, as long as the key is usable from the agent's shell. An unsigned commit of team settings, plugin builds, manifests, `sync.json` or the signers file is ignored by every device; notes and records are not judged by signature. Agents read and set the device's pin with `sync.signers`.

### Mass-Deletion Holds and the Recovery Journal

Accidental folder drags or misfired external scripts can delete dozens of files in a split second. **Orbit Sync** protects the team with two independent safety nets:

- **Mass-deletion guard**: If more than 100 ordinary files disappear in one sync cycle, Orbit Sync holds those deletions. The guard also covers a single missing journal event or pack and batches of more than 20 shared records, even when someone dragged the folder elsewhere. A missing team setting, the layout marker or an entire device folder also needs confirmation. **Restore the files** brings back what the team still has without overwriting new saves. The copies at the new location can sync separately and stay there. Choose **Confirm deletion** only for an intentional cleanup.
- **Restoring a page**: When you bring a page back from the trash or archive, its discussions and votes return for the team too. You do not need to confirm a batch of deletions, even for a page with many discussions.
- **Bounded recovery journal**: Before applying merges, normalizations, or overwrites, **Orbit Identity** and **Orbit Sync** record content-addressed recovery receipts under `Collaboration/journal/` (automatically compacting older snapshots into cold archives so vault size stays lean). Any receipt can be inspected and restored cleanly.

### Interrupted Syncs and Files in Use

If Obsidian quits or the disk fills up during a pull, the next sync finishes the pull by itself. No page is ever half written, and nothing of the pull goes out as your own edit.

A file that another program keeps open, such as a Word document, does not hold up the sync. The sync status lists it under **Not synced**, and it takes the team's version once you close it. If you saved it in the meantime, a text file is merged, and for any other file both versions stay. A file that Orbit Sync cannot read, for example because a program is still recording into it, waits by itself in the same list.

If you move a synced folder to another disk and put a link in its place, the team keeps the folder and all its files. Your device lists them under **Not synced** and syncs everything else. Put the folder back to take part in it again.

Orbit Sync sends exactly what it has checked. What you save, or stage with Git, at the same moment waits for the next sync and the same checks.

### Automatic Private Folder Isolation

Every member can keep personal scratch notes, rough drafts, and private references inside the top-level `私有/` folder right inside the same vault:

- **Orbit Sync** automatically excludes `私有/` from Git staging and commits so private files stay strictly on your local machine.
- Orbit Sync leaves `*.tmp` files in the collaboration store on this device, even if you stage them in Git. If a save fails, the temporary copy stays out of the team’s history. This rule does not apply to your own files outside the store.
- **Orbit Identity**, **Orbit Notify**, and the agent bridge refuse automated reads, searches, and link indexing inside `私有/`, ensuring personal notes never leak into shared summaries or team statistics.

## Everyday Controls and Pause Workflows

If Orbit Sync cannot read this device's settings (`device.json`) when Obsidian starts, sync is off for the moment and your notes stay on this device. It tries again by itself and starts to sync as soon as it can read them. If the file is damaged, for example after a power cut, open Orbit Sync's settings and choose: turn on **Sync this vault with Git**, or click **Keep sync off**. The damaged file is kept beside the new one. Do not delete `device.json` yourself: without it, Orbit Sync takes the device for a new installation and turns sync on.

Most days you never need to touch **Orbit Sync**. The status bar item shows the time of the last sync and turns only while changes are committed, pulled or pushed, not at every background check; while Orbit Sync starts it says **Sync starting**, and it also shows when you are offline with unpushed commits, paused, or holding a file for review. When you need manual control:

- **Sync Now**: Click the status bar item and choose **Sync now**, or run **Orbit Sync: Sync now** from the command palette, to commit, pull and push immediately.
- **Pause Before Manual Git Work**: Whenever you or a local coding agent plan to run manual `git commit`, `git merge`, or branch operations in a terminal, pause automatic background sync first (via the status bar menu or `sync.pause` on the CLI bridge, defaulting to 60 minutes, up to 7 days) and resume (`sync.resume`) once your terminal work finishes.
- **While Orbit Changes Many Files**: Archiving, deleting and restoring documents, moving the shared records, cleaning up shared files and similar work waits until **Orbit Sync** has stopped, so your teammates receive the whole change at once. Meanwhile the status bar shows **Sync paused**, its tooltip says what sync is waiting for, and sync goes on by itself afterwards. If sync cannot stop within half a minute, Orbit changes nothing and asks you to try again. Such work never ends a pause you set yourself, and **Resume** never interrupts it.
- **If Something Stops Half Way**: When Obsidian quits, a plugin reloads or a file is locked in the middle of an archive, a deletion or a restore, Orbit finishes it by itself, at the next start or within minutes. Sync waits until then, so your teammates never receive half of it. If Orbit cannot tell what became of a page, for example one that was just on its way to the system trash, it says so and sync goes on; **Try again ({count})** in **Rebuild caches and clean up** then finishes the deletion. A move of the shared records or a compaction of the task history that stopped half way has to be done again. The sync status says what was not finished, and **Resume** shares the files as they are now. Orbit then goes on trying to finish it, but sync no longer waits for it.
- **Two Obsidians on One Vault Folder**: They sync one after the other, and the one that waits says so in its sync status.
- Switching sync off: When you switch **Orbit Sync** off on a device, or let Obsidian Git sync it, nothing you type afterwards is sent by **Orbit Sync**, also when a sync was still running. Your text stays in your notes and syncs once you switch it on again.

### How Quickly Changes Reach Teammates

- **Records travel first**: Comments, votes, tasks and other records are committed about 0.4 seconds after they are written and pushed at once; in the isolated test environment, whose remote is a local repository, a comment reached the remote 0.6 seconds after it was written. Diagnostics wait for other changes (at most 4 hours), and account state goes out within 10 minutes.
- **Busy moments check more often**: While a teammate has just pushed or someone is editing, a device in use checks for the team's changes every 5 seconds.
- **What a teammate waits**: Measured in the isolated test environment, three trials each: while your teammate uses Obsidian, your comment shows on their device after about 3.5 seconds (5.1 at worst) and your task on their Board after about 4.7 seconds (6.9 at worst). While their window is untouched or in the background, their device checks once a minute, so a change takes 20 to 40 seconds at the median and up to a minute; 5 seconds after a check that brought in a change it checks again, so several changes in a row do not wait a minute each. Real times add the round trips to GitHub.
- **Offline and sleep**: Offline, sync retries at least once a minute, and an edit made offline tries again after 15 seconds. When the network comes back or the computer wakes from sleep, **Orbit Sync** syncs at once, and a Git command's time limit counts only the time the computer was awake. A slow upload or download can run longer than two minutes while Git still reports progress.
- **The team layout**: The team's sidebars are in place when Obsidian opens. On a new device they apply at its second start, or at once with **Apply now** in the sync status; the middle pane of **Orbit Split View** appears as soon as the team's settings arrive. A maintainer collapsing or resizing a sidebar or switching tabs does not change the team layout, and every member keeps their own sidebar widths and collapse state. If you maintain the team layout and quit right after rearranging the sidebars, the new order survives a restart unless the team layout has changed in the meantime.
- Obsidian starts with this device's tabs. If another computer on your account has newer tabs, choose **Open those tabs** in the sync status panel to switch to them. Notes missing on this device are skipped. Switching clears the undo history of open editors.
- **Asking GitHub first**: The maintainers can turn on the team setting **Ask GitHub before each check** (off by default). With **Orbit Projects** connected to GitHub, **Orbit Sync** then asks GitHub every 2 seconds while you work and every 15 seconds otherwise whether the branch moved, and fetches as soon as it did; the regular checks go on.
