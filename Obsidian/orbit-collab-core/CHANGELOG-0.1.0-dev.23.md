# Every repaired defect of 0.1.0-dev.23

[简体中文](CHANGELOG-0.1.0-dev.23.zh-CN.md) · [Changelog](CHANGELOG.md#development-build-010-dev23-2026-12-23)

The deep review before development build 0.1.0-dev.23 (2026-12-22 to 2026-12-23) repaired 1,020 defects. The changelog sums them up in 500 entries; here each one has a line of its own, by plugin and by kind. **Each line says what went wrong before the repair.** The ID in brackets is the number of the finding.

- 739 were in 0.1.0-dev.22 or earlier, so members could meet them.
- 223 came in with a repair of the same review and were repaired before the release. Nobody ever had them.
- 58 concern only documents, tests, the build or the structure of the code.

| Severity | What it means | Count |
| --- | --- | ---: |
| S1 | Loses, reverts or corrupts content or records, opens a permission, or leaves sync or the store stuck | 140 |
| S2 | A wrong result or a broken function in ordinary use, or after an ordinary failure such as offline, sleep, quit or two devices | 288 |
| S3 | Wrong in a rare but real case, or a leak or slowness that people notice after hours | 463 |
| S4 | Cosmetic, wording, documentation or structure | 129 |

## In 0.1.0-dev.22 or earlier (739)

### Orbit Sync (157)

#### Lost or changed content (17)

- **S1** After a crash while Orbit Sync saves its device settings, a device on which the member had switched sync off starts to sync again and publishes notes that were kept back. (sync-access-06)
- **S1** When one member adds a list item right above an item that another member rewrites, the merge mixes the words of the two: the list then holds lines that nobody wrote, often without a conflict card. (sync-engine-25)
- **S1** When a page was deleted, or moved and extended, another device's edit of it lands in an unrelated page made from the same template or with the same name, and can replace that page's own text. (sync-engine-52)
- **S1** A page whose new name cannot be synced disappears from the team as soon as another page takes its old name; its text is then only on the member's device. (sync-engine-109)
- **S1** A member who renames a protected page and gives its old name to a page of their own loses that page: it is deleted for the team and on the device, and only a hidden folder still has its text. (sync-engine-110)
- **S1** When two members each finish a different task in the same task note at the same time, the merge doubles or mixes up task blocks, and the note is locked on every device. (workspace-07)
- **S2** When a plugin's `data.json` is lost on a maintainer's device, for example because the plugin is installed again, the plugin's defaults replace the team's settings. (sync-config-13)
- **S2** When Orbit Sync cannot read its note of the last known team version once, it merges history that the team has deliberately removed back in and sends it to everyone. (sync-config-46)
- **S2** On Obsidian 1.16.2, a maintainer who installs a plugin again and turns it on within two seconds replaces the team's settings of that plugin with its defaults. (sync-config-74)
- **S2** When a plugin on a maintainer's device adds a path of this computer to a list in its shared settings, the path is deleted from the device's own `data.json` within seconds. (sync-config-77)
- **S2** When a maintainer sets a shared plugin setting to an ordinary value and another maintainer's device holds a path of its own there, the value disappears from the team and from his own device. (sync-config-78)
- **S2** A new page under the name of a deleted one is taken for the old page: a merge moves it over the archived old page, or puts into it a line that a colleague wrote in the old one, without a conflict card. (sync-engine-67)
- **S2** A sentence or block that both members kept leaves the note when one of them moves it past an unchanged line into a passage that both changed; it is then only on the conflict card. (sync-engine-90)
- **S2** When a page waits because its move is not allowed, and the member then moves it to a permitted place, its conflict card disappears, and with it the sentence that a colleague changed at the same time. (sync-engine-107)
- **S3** Up to 20 records of the task history can be deleted for the whole team without a question, even when no pack holds a copy of them. (journal-33)
- **S3** On a device with a shallow clone, choosing the other version of an older conflict can delete or overwrite what a colleague wrote in the file after the conflict. (sync-engine-41)
- **S4** A shared plugin setting whose top-level key contains a dot is neither shared nor applied, without a message. (sync-config-28)

#### Race conditions (26)

- **S1** Two settings changes during a running sync, or "Sync now" while a change waits, leave two sync engines running, and one goes on after Orbit Sync is unloaded. (sync-access-05)
- **S1** When a member discards several held changes at once, text that is written to one of the files after its backup copy was made is lost. (sync-access-08)
- **S1** When a pull lands while a member's save of an open note is still being written, the merge loses one side: the typed text or the team's change. (sync-access-17)
- **S1** A note that a member opens at the moment a pull changes it is emptied for the whole team if Obsidian has not read its text yet. (sync-engine-04)
- **S1** When Orbit Sync puts a protected file or `.gitattributes` back, a save that another program makes after the safety copy and just before the replacement is lost. (sync-engine-38)
- **S1** Renaming any file while a pull lands pastes old link text over unrelated text in the pulled pages, and the damage is synced to everyone. (workspace-01)
- **S1** When a note is open in Reading view and in an editor pane, the unchanged editor pane can write the old text over the version that was just pulled, and the old text goes to the team. (x-concurrency-01)
- **S1** When a member switches to another note in the same pane during a pull, the text of the first note can be saved over the second, unrelated one. (x-concurrency-02)
- **S1** When a terminal or another Git program stages a private file just before Orbit Sync commits, the file goes out to the team although Orbit Sync had skipped it. (x-concurrency-07)
- **S2** While a note edited inside a canvas card or an embed has unsaved text, its save writes over what a pull or another plugin has just changed in that note. (sync-access-19)
- **S2** When two people work on one canvas, what a member has just drawn or written there and not yet saved vanishes without a word as soon as the colleague's change arrives. (sync-access-47)
- **S2** A plugin that must reload to take new settings never gets them on a maintainer's other device, and that device then sends the old value back to the team. (sync-config-07)
- **S2** When a pull arrives while the plugins are being checked, the check judges a new version by the old history and writes the previous version over it. (sync-config-10)
- **S2** After a maintainer has installed updates together with a change of `sync.json`, the next installation in the same session sends only the plugin list and not the plugin files, so every device refuses them. (sync-config-11)
- **S2** Right after the start on a maintainer's computer, Obsidian saves its old list of plugins over the one just pulled, and Orbit Sync sends it out: a new plugin goes off for the whole team. (sync-config-64)
- **S2** An edit saved within two seconds after a pull changed the same note is taken for part of the pull: it is not committed for up to two minutes, and the status says Synced. (sync-engine-07)
- **S2** When a colleague renames or deletes a page in which a member is typing and the pull fails at its last step or removes the old file late, the words just typed vanish together with the tab. (sync-engine-64)
- **S2** While two people work in one note, a member's last words can stay on the computer for minutes although the status says Synced, because the frequent checks for news put the commit off again and again. (sync-engine-96)
- **S2** When a member renames a page while Orbit Sync is fetching and that pull brings a colleague's edit of it, the team has two pages: the old name with the colleague's words and the new one without them. (sync-engine-102)
- **S2** When somebody changes the Git branch during a sync, Orbit Sync commits to or updates the wrong branch and still reports that everything is synced. (x-concurrency-08)
- **S2** In a vault whose ignore rules do not cover temporary files, the text of a task edit that could not be saved is sent to the team and stays in the history. (x-concurrency-12)
- **S2** When a team setting is applied at the moment a member saves her own list of excluded folders, the list goes back to its old state without a word. (x-concurrency-13)
- **S3** Switching sync off while Orbit Sync is still taking over from Obsidian Git leaves a device that nothing syncs, and Obsidian Git's own intervals are lost. (sync-access-11)
- **S3** When two maintainers change different plugin settings under the same top-level key within seconds, the later device drops the other one's change. (sync-config-16)
- **S3** A renamed page or folder that is renamed again just as Orbit Sync prepares its commit goes out as a deletion first and as a new page later; if a colleague edits it too, the team is left with two pages. (sync-engine-92)
- **S3** When a pull brings a new edit rule, ignore rule or shared plugin setting while this device rewrites the same file, the new entry is lost for the whole team. (x-concurrency-18)

#### Locks and waits without an end (5)

- **S1** Sync hangs until Obsidian restarts when the program that supplies the Git sign-in waits for a window, for example because the keychain is locked: the time limit stops Git, but the sync never ends. (sync-engine-05)
- **S1** An upload or download that needs more than two minutes is stopped every time and starts again from zero, so one larger attachment on a slow line blocks a member's sync for good. (sync-engine-37)
- **S2** When a second process asks for a pause, it is told that sync is paused while the first process is still changing notes in the vault. (x-concurrency-09)
- **S3** A plugin that never finishes taking over new settings blocks every later team setting and plugin update until a restart, without a message. (sync-config-24)
- **S3** When a task note is moved while a colleague still edits a task in the old one, the same task ends up in two notes, and the moved note is locked on every device. (workspace-35)

#### Undo, interruption and recovery (15)

- **S1** When a step fails after a pull has written its files, an open note that nobody touched keeps its old text, and the next sync pushes it over the team's new version. (sync-access-01)
- **S1** After a restart, a maintainer's second device sends out an old version that it had kept only for itself, and so takes back a plugin update or a team setting for everyone. (sync-config-02)
- **S1** On the day of an update, a maintainer's second computer that still runs the old Orbit Sync can refuse the new plugins, put the old ones back and, after a restart, send them to the whole team. (sync-config-54)
- **S1** When a pull is cut off or one of its files is locked, the files already written go out as the member's own edits, and a half-written one replaces the team's version. (sync-engine-17)
- **S1** If Obsidian ends while Orbit Sync writes a merged note, the next start takes the half-written note for the member's edit, and the team's page loses its end. (sync-engine-23)
- **S1** Keep mine on a conflict card moves the copy with the other version to the trash without a word, although somebody has edited it since, when Git cannot say whether it changed. (sync-engine-29)
- **S1** After a power cut or crash while Obsidian itself saves a note, the next start sends the emptied or zero-filled note out as the member's edit, and the page's text is gone on every device. (sync-engine-53)
- **S1** When a member moves a page into a protected folder and putting it back fails once, for example because the disk is full, the next sync deletes the page for the whole team. (sync-engine-59)
- **S1** Restore the files can delete pages for the whole team: when one file cannot be written or Obsidian quits halfway, the next sync sends out the deletions that are left. (sync-engine-61)
- **S1** Resolving an old conflict about a deleted, JSON or binary file does not check whether the file has changed since, and so overwrites or permanently deletes newer work without a word. (x-authority-02)
- **S2** A new plugin version that does not load on a device loses its fallback at the restart: after two starts the plugin is off, although the previous version was promised. (sync-config-05)
- **S2** When Obsidian quits after a broken version of Orbit Sync has arrived but before it is loaded, the device no longer syncs after the next start, because no working version was kept. (sync-config-30)
- **S2** When an update fails while it starts, the promised previous version does not run, because Obsidian keeps the failed one; if it is Orbit Sync itself, sync stays off until a restart. (sync-config-36)
- **S2** When a conflict choice is written but its card cannot be removed, a second try inserts the colleague's paragraph twice with Keep both, or refuses a binary file that the first try already replaced. (sync-engine-30)
- **S4** A pause with a time limit becomes endless when Obsidian ends or the disk is full at the moment the pause is saved. (sync-engine-16)

#### Permissions (30)

- **S1** After a member pulls new protection or edit rules with Git in a terminal, Orbit Sync goes on by the old rules and publishes changes to protected and restricted files. (sync-access-04)
- **S1** The optional commit hook lets through two kinds of protected path that Orbit Sync itself holds: a file named like a protected folder, and files in a protected folder with an accented capital in its name. (sync-access-15)
- **S1** After a restart, a member's device puts a forged CSS snippet or theme that it had already rejected back on the disk, and it stays active. (sync-config-03)
- **S1** Orbit Sync does not check who wrote `projects.json`, `registries.json`, `allowed_signers` and the plugin lists, so a member can send forged ones to the team, and other plugins follow them. (sync-config-35)
- **S1** A forged CSS snippet or theme that arrives without Orbit Sync, for example by `git pull` in a terminal, is never checked and stays active. (sync-config-38)
- **S1** A member who writes herself into the list of maintainers in `sync.json` becomes a maintainer on every device as soon as a maintainer's device merges her commit by itself. (sync-config-41)
- **S1** When a maintainer and a member change the same team file, such as `access.json`, the automatic merge on the maintainer's device makes the member's change count as approved. (sync-config-43)
- **S1** When the vault is handed over to a new maintainer while another device of the old one changes `sync.json`, the automatic merge leaves the team without any maintainer, for good. (sync-config-47)
- **S1** A maintainer who was taken off the list is back on it, and can bring somebody along, when a late change of `sync.json` from one of his devices is merged. (sync-config-52)
- **S1** A device that has never had anything to send does not know the edit rules; when the history is then replaced by one without `access.json`, it sends a change that the rules forbid. (sync-config-71)
- **S1** Resolving a sync conflict checks neither edit rules nor protected paths, so any member can delete the conflict record of a protected file, or overwrite or delete a restricted one. (x-authority-01)
- **S2** When `protection.json` has a syntax error, notes in the private folder that no ignore rule covers are committed and pushed to the team. (sync-access-07)
- **S2** A new device that cannot verify the maintainers, for example after a shallow clone, applies none of the team's rules and publishes protected, restricted and private notes. (sync-access-21)
- **S2** A new device that cannot verify the maintainers publishes a member's private notes when the team's private folder is not named `私有` and the vault already has a file in it. (sync-access-30)
- **S2** With enforced edit rules, a member who may not edit a page can still replace it for the whole team by renaming it and giving its name to another page; its restriction is lost and comments change pages. (sync-access-51)
- **S2** In a team that signs its settings, one failed signature check makes a device ignore the maintainers' newest edit rules for good, also after restarts. (sync-config-12)
- **S2** A new maintainer who replaces another one loses his rights when a late change of `sync.json` by the replaced one arrives, until the maintainer who named him is online again. (sync-config-56)
- **S2** When a member has a page of the private folder open in a tab, Orbit Sync sends the path and name of that page to the whole team. (sync-config-72)
- **S2** A conflict record written by hand can name any file as the other version, even a protected page: when a maintainer clicks Keep mine, that file is deleted for the whole team. (sync-engine-21)
- **S3** Under folder rules, when a page has lost its review line and a reviewer asks for the review again, Orbit Sync holds the change because the decision belongs to the member who asked first. (lifecycle-53)
- **S3** With enforced edit rules, two allowed review steps are held for ever: the requester's report that an agent's page was revised, and the first request on a page without a review line. (sync-access-18)
- **S3** With enforced edit rules, a reviewer's verdict on a page of the Agent section is held for ever when the reviewer may not edit the page and it has an empty list property. (sync-access-20)
- **S3** When the check of the maintainers is overtaken twice during one slow read of the edit rules, the device believes that there are no rules and sends edits that it should hold back. (sync-config-21)
- **S3** A style sheet that a member adds to the folder of a team plugin stays where Obsidian loads it, while the message says that it is not applied. (sync-config-25)
- **S3** After the whole history has been replaced, a device accepts a stranger's first `sync.json` as the list of maintainers without a word, although it knew the team's maintainers. (sync-config-31)
- **S3** In a team that signs, a maintainer's device that joins two versions of `allowed_signers` by itself signs the result, and so also approves a key that somebody else wrote into the file. (sync-config-44)
- **S3** When the history holds two separate first versions of `sync.json`, for example after two vaults were merged, a new device finds no maintainer, or devices disagree about who is one. (sync-config-50)
- **S3** In a team that signs, a key that a member adds to `allowed_signers` is ignored at first, but comes into force with the maintainer's next change of the file, and nobody is warned of it. (sync-config-53)
- **S3** When the owner renames a restricted page while a colleague's refused edit of it waits on the colleague's computer, that edit later goes out as a new page under the old name, and the team has the page twice. (sync-engine-93)
- **S3** A conflict inside a task does not record which task it concerns: a member without the right can discard the other version, and a choice can change another task with the same words. (workspace-34)

#### Wrong logic (44)

- **S1** When a colleague's change shortens the properties of a page that is open in Live Preview, the pull is undone: the device sends the old page back to the whole team, although its member typed nothing. (sync-engine-01)
- **S1** When a pull changes a note that is open in Reading view and the member then switches to editing, the version from before the pull comes back and goes out to everyone. (sync-engine-02)
- **S1** Choosing the other version or both on a conflict card while the note is open in Reading view changes nothing in the note but deletes the card, so the colleague's text is only in Git's history. (sync-engine-09)
- **S1** When the folder with Orbit's records, such as comments, tasks and decisions, disappears on one device, Orbit Sync deletes all of them for the whole team without asking. (sync-engine-10)
- **S1** When Obsidian is started from a terminal in which `GIT_DIR` points to another repository, Orbit Sync works in that repository instead of the vault's own. (sync-engine-12)
- **S1** A vault cloned from an empty repository never syncs: the first commit stays on the device, and the status says Sync failed. (sync-engine-24)
- **S1** When a member moves a page and its new place has to wait, for example in a protected folder while the account is still unknown, the deletion of the old place goes out all the same, and the team loses the page. (sync-engine-58)
- **S1** A page moved to a place that cannot be synced vanishes for the team after a restart of Obsidian, or at once when it was renamed and edited outside Obsidian. (sync-engine-63)
- **S1** A page that a member moves into a maintainers' folder under another name and also edits vanishes for the whole team: the new file is put aside, but the deletion of the old one still goes out. (sync-engine-70)
- **S1** On Windows, when a synced folder is a junction to a disk that is not connected, Orbit Sync deletes everything in it for the whole team. (sync-engine-78)
- **S2** Changing only capital letters in a page or folder name on a Mac never reaches the team; after a restart its comments are gone on that computer, and on all others its tasks point to no page. (lifecycle-106)
- **S2** After a member leaves Reading view, one undo takes back what arrived in the note meanwhile, for the whole team: a pulled paragraph, a task's tick, or the member's own name and date. (sync-access-31)
- **S2** When a colleague changes only capital letters in a page's name, the page's tab closes on other macOS and Windows devices, and whoever is typing in it loses the rest of the sentence. (sync-access-32)
- **S2** A device that receives a change of `sync.json` together with new plugin versions refuses these trusted versions, for days and also after restarts. (sync-config-01)
- **S2** A plugin on the team's list whose files on this device are outdated or damaged is frozen at the next start instead of being repaired from the trusted version in the repository. (sync-config-04)
- **S2** When a maintainer updates a plugin with Obsidian's own updater, the new version goes out while the team's list still names the old one; every device refuses it and nobody tells the maintainer. (sync-config-06)
- **S2** A pulled change to an ordered list is renumbered on every device that has the page open, and goes back to the team as an edit of a member who did nothing. (sync-engine-03)
- **S2** After a commit that failed once, for example because another Git program was busy, the status says Synced for two minutes or longer while the member's edits are only on this device. (sync-engine-06)
- **S2** A paragraph that a pull brings into an open note can appear twice when the editor already has it and the member types elsewhere in the note, and it goes out to the team that way. (sync-engine-20)
- **S2** Use theirs on the conflict card of a JSON file whose outermost value is in conflict, such as a plain list, does not write the other version, but removes the card. (sync-engine-28)
- **S2** When one member adds properties to a note that has none while another adds a line at its top, the properties can end up below that line and stop working. (sync-engine-33)
- **S2** Dragging away or deleting the folder with the team's settings on one device removes them for everyone without a question; the same holds for every small part of Orbit's shared folder. (sync-engine-34)
- **S2** A page that a member on a Mac renames to a name with ? or " vanishes for the whole team: the deletion of the old name goes out, but the new name stays on the device. (sync-engine-54)
- **S2** A page that waits because its name cannot be synced vanishes for the team when it was rewritten and, after a restart of Obsidian, gets another name that cannot be synced either. (sync-engine-71)
- **S2** While a colleague works in the same note, a file that another program blocked during the commit is not tried again: a member's last words stay on the computer, although the panel promises a new try. (sync-engine-103)
- **S2** When only the letter case of a page's name changes outside Obsidian, what this member then adds to it is lost to the others: comments are detached, task links lead nowhere and the owner-only restriction does not apply. (sync-engine-105)
- **S3** When a task that a member ticked in the editor is set back elsewhere, one undo turns its box into `[ ]`, and it is no longer a task for the whole team. (sync-access-34)
- **S3** A top-level plugin setting that a maintainer removes is put back by the second maintainer device and never leaves the members' devices. (sync-config-15)
- **S3** When a shared plugin writes a value of its own on each device, two maintainer devices overwrite each other's commits without end and without a message. (sync-config-17)
- **S3** After a member has changed the same shared settings file three times in one session, Orbit Sync no longer undoes the next change and asks for a restart. (sync-config-19)
- **S3** When a plugin saves its data four times while the member is typing, a waiting team setting is dropped and the panel wrongly says that the plugin keeps changing it back. (sync-config-20)
- **S3** A maintainer who rearranges the sidebar and quits Obsidian within seconds finds the old team layout again at the next start. (sync-config-27)
- **S3** When two maintainers change the same place of a team file, the merged file holds one version while every device uses the other, newer one, and the status blames a maintainer. (sync-config-61)
- **S3** Notes inside a repository that was cloned into a folder of the vault never sync; the status says Synced and does not name them. (sync-engine-13)
- **S3** When two people rename the same note differently before their devices sync, the team gets two copies of it, and nothing says so. (sync-engine-14)
- **S3** Two reviewers who decide on a page at the same time always leave a conflict card, although both only changed the review line that Orbit itself writes. (sync-engine-19)
- **S3** Orbit Sync keeps using the old account after a member changes the e-mail address in a file that Git's settings include. (sync-engine-32)
- **S3** When one member renames a note while another edits the same passage and creates a note with the new name, Git's conflict markers land in the text, without a conflict card. (sync-engine-36)
- **S3** A new list item can end up under another team's heading when a colleague inserts that heading a few unchanged lines above it, and no conflict card appears. (sync-engine-39)
- **S3** Comments, votes and other records wait 3 seconds before Orbit Sync commits them instead of 0.4, because it takes a temporary file for an ordinary edit. (sync-engine-40)
- **S3** After a note is renamed, its conflict card still points to the old name: nobody can choose the other version any more, and closing the card does not check who may change the task. (sync-engine-44)
- **S3** A page in Orbit's shared folder that is renamed in Obsidian and comes out empty before the next commit goes to the team empty, without a question. (sync-engine-91)
- **S3** When a computer saved its tabs while its clock was days ahead, these old tabs replace the ones of the member's other computer at every start until that date has passed. (x-concurrency-17)
- **S4** When an agent takes back a held change with `sync.access`, the answer still lists that change as held. (sync-access-29)

#### Error handling (13)

- **S1** One failed read switches a protection off: Orbit Sync runs during a pause when it cannot read the pause, and sends a maintainer's protected file unsigned when it cannot read Git's signing settings. (sync-engine-18)
- **S1** One new or changed file that Git cannot read, because a program locks it or the permission is missing, stops the whole sync of a device: nothing goes out and nothing comes in. (sync-engine-45)
- **S2** When an agent asks for edit access through `sync.access`, the answer says that the owner was asked even if no request could be created. (sync-access-03)
- **S2** A plugin whose reload fails once stays off: the two further tries do nothing, and the panel only says that it could not reload. (sync-config-08)
- **S2** Files that are held back because Git could not read the history once are not checked again until a restart, although the panel promises it. (sync-config-09)
- **S2** An error with a local file, such as a full disk or a missing permission, is reported as Offline or as a busy Git when the file's name contains words like TLS, timed out or index.lock. (sync-engine-15)
- **S2** While Git's signing key is missing, because the SSH agent has not loaded it or its private file is gone, nothing goes out any more, not even notes that need no signature. (sync-engine-101)
- **S3** After one failed read of the Git history, the maintainers count as unknown until the next commit or pull, so team settings, plugin updates and edit rules wait without need. (sync-config-14)
- **S3** A plugin that could not be turned on once is not tried again until a restart, not even with “Apply team settings now”. (sync-config-18)
- **S3** When a file vanishes just as Orbit Sync moves it out of the way of a pull, the status says that Git is unavailable, and sync stops for five minutes. (sync-engine-08)
- **S3** When a single Git command fails while a pull is being finished, a change that waits on the device loses the team's new version, or an open note gets a false conflict card. (sync-engine-22)
- **S3** Restore the files fails for all deletions that wait for a decision when a pull has meanwhile packed or removed even one of the files. (sync-engine-27)
- **S3** When two members change the same passage of more than about 100,000 characters, sync fails on that device every time with “Maximum call stack size exceeded”. (sync-engine-43)

#### Compatibility (1)

- **S1** A vault cloned with Git's newer reference format, `reftable`, never syncs: Orbit Sync stops with the message that the branch has no upstream branch. (sync-engine-11)

#### Interface (6)

- **S3** The panel blames a maintainer for a change that was made on this very device, or for a plugin version that the team's list does not name yet, and says that he does not maintain the team settings. (sync-config-22)
- **S3** A warning about a refused change stays in the panel after the cause is repaired, and the status shows a problem until Obsidian restarts. (sync-config-23)
- **S3** Plugins reload while a member is writing in a pop-out window, because only the main window counts as activity. (sync-config-26)
- **S4** After every restart the Orbit Sync status shows a change that has been held for days as newly held, and announces it again. (sync-access-10)
- **S4** In a clone without the full history, Orbit Sync says that `sync.json` has no version from the maintainers instead of saying that the history is missing. (sync-config-32)
- **S4** In a team that signs, a maintainer's own unsigned change of the team settings, for example on github.com, is refused with the message that only this same maintainer may change them; the missing signature is not named. (sync-config-42)

### Orbit Identity (109)

#### Lost or changed content (10)

- **S1** The shared clean-up deletes members' notes in the retired index folder without listing them when the folder cannot be read, and always deletes a handwritten README there. (identity-38)
- **S1** The automatic clean-up of the old store discards a newer account record after one read error, and deletes handwritten notes in the old index folder as if they were snapshots. (identity-42)
- **S1** When a crash cuts off the last saved page setting, the next one is lost with it, and unreadable lines are skipped without any notice. (journal-03)
- **S1** When Git ignores the folders of packed records, compacting the history deletes the team's only shared copies, because the check for this always fails. (journal-25)
- **S1** When `access.json` cannot be read for a moment, has a newer format or a syntax error, changing one rule wipes all owner and edit rules of the team and turns enforcement off. (sync-access-02)
- **S2** When a device's recent files cannot be listed because of a read error, the shared clean-up removes its older records as if it had been silent for 180 days. (identity-40)
- **S2** After 180 days without a change, the shared clean-up deletes account entries that are meant to last, such as the point from which a member's first device counts messages as unread. (identity-43)
- **S3** An agent's `document.reviewers` request that forgets the list `set` silently removes every reviewer of the page. (identity-05)
- **S3** When somebody types in a page whose closing `---` has a blank behind it, Orbit writes a second property block above the old one, and the page's author and owner are replaced. (identity-55)
- **S4** When Orbit next writes a page's properties, a comment that stands right after a property's colon becomes the property's value. (workspace-19)

#### Race conditions (13)

- **S1** A change of the tie-breaker during a store move is confirmed but written to the old folder, so the previous tie-breaker stays in charge. (identity-23)
- **S1** When several page settings are saved at once as the first of a month on a device, they overwrite each other, although each is reported as saved. (journal-01)
- **S1** The automatic repair of the attachment registry overwrites rows that another writer added while the repair was planning for the second time. (lifecycle-12)
- **S1** When a pull brings another member's new page to the same path while a deletion waits for sync to pause, the deletion removes that new page, also for the team. (x-concurrency-03)
- **S2** After one Orbit plugin has saved a page's setting, it no longer sees what another plugin or a pull had written to the same file just before, until a restart. (journal-02)
- **S2** When Orbit Identity reloads for an update while a task edit is being saved, the old instance still writes the edit after the new one has started. (x-concurrency-11)
- **S2** When Orbit Identity reloads for an update while the collaboration data moves to its new layout, the old and the new instance write to different places, and new entries are invisible for a time. (x-concurrency-14)
- **S3** The shared clean-up deletes files that it judged before the last pull, such as a README that somebody has just rewritten or the state of a device that has just come back. (identity-08)
- **S3** A note created in the first seconds after the start never gets its author, owner and dates, and nobody is told. (identity-09)
- **S3** Choosing reviewers or authors removes a person whom somebody else added while the picker was open. (identity-12)
- **S3** When two readings of the archive records overlap, the older one drops operations that the newer one had loaded: archived items are live again until the next file change. (lifecycle-13)
- **S3** The repair of the attachment registry can run before Obsidian has indexed a pull and then removes just-pulled pages from the registry. (lifecycle-36)
- **S3** While Obsidian is still building its link index, deleting a page also deletes a picture that another note shows. (lifecycle-94)

#### Locks and waits without an end (3)

- **S1** When a sync takes longer than 30 seconds, a page is archived or deleted before sync has really paused, and sync then stays paused indefinitely. (x-concurrency-04)
- **S1** Moving the collaboration data to its new layout ends a pause that a member set by hand and sends unrelated drafts; background tasks can also end each other's pauses. (x-concurrency-05)
- **S1** When Obsidian crashes in the middle of archiving or deleting a page, the operation is finished after the restart, but sync stays paused. (x-concurrency-06)

#### Undo, interruption and recovery (14)

- **S1** “Try again” on a partly failed deletion deletes the page a second time after it was restored, or deletes a new page that took its path. (lifecycle-01)
- **S1** After a quit in the middle of a deletion, the next start deletes whatever page is at that path now, with whichever account the device has now. (lifecycle-05)
- **S1** Restoring a deleted page also brings back a decision that somebody deleted separately while the page was being deleted. (lifecycle-43)
- **S2** When a maintainer cleans up shared files or normalizes all document properties while a slow sync cycle runs, the action gives up and Orbit Sync stays paused for good. (identity-03)
- **S2** When a colleague restores an archived page, its decision stays archived for good and nobody is told. (lifecycle-04)
- **S2** When one of several pages deleted together comes back, the threads and decisions deleted with it stay deleted, and Orbit considers the case closed. (lifecycle-34)
- **S2** Restoring a page more than a week after it was archived leaves its closed decisions archived, although the restore reports success. (lifecycle-35)
- **S2** A page dragged back out of an archived folder stays without its decision and attachments, and the rest of the folder can then not be restored. (lifecycle-42)
- **S2** A page that comes back from the trash and is renamed or moved before Orbit has finished stays without its decision or loses its owner-only permission, and nobody is told. (lifecycle-59)
- **S2** A restore that is cut off halfway is never finished, and a page from a colleague's archive then reaches the team without a restore record, so its decisions stay archived for now. (lifecycle-64)
- **S3** A restore reports an attachment as brought back although another file has its path: the page shows the wrong file and the original stays in the archive. (lifecycle-06)
- **S3** When the page cannot be written after a verdict, the reviewer reads an error, the verdict counts anyway and the page says “waiting for review” for ever. (lifecycle-23)
- **S3** A page archived on one device and deleted on another comes back without its decision, which stays archived for good. (lifecycle-24)
- **S3** When a second try of a partly failed deletion is cut off or its record is locked, the team receives the deletion while the record still says that it failed. (lifecycle-65)

#### Permissions (15)

- **S1** A page that its owner restricts in the dialog for priority and permission stays open to everyone: the setting is gone after a restart and never applies on other devices or when Orbit Sync commits. (identity-02)
- **S1** A late read of the local file at startup can replace the admin list that Orbit Sync has verified and give a former maintainer the rights back. (identity-22)
- **S1** Archiving or deleting a folder, or a page with attachments, moves and deletes files that the member may not touch. (lifecycle-03)
- **S2** When the team does not share the settings of Orbit Identity, a member who edits the local copy of `sync.json` is an administrator on their own device. (identity-26)
- **S2** When the Git account changes while **My member card** is open, the alias that the former account typed is saved as the next account's alias. (identity-54)
- **S2** When the Git account changes while a review step is waiting, the step is recorded as the verdict of the next member, who never pressed anything. (lifecycle-62)
- **S2** Archiving or deleting a page also archives tasks of other members that only their owner may change, because Orbit never asks for the permission of the task itself. (lifecycle-91)
- **S2** A forged archive record that names a protected file as its attachment makes a maintainer's device move that file without a click and sync the move in the maintainer's name. (lifecycle-93)
- **S2** `access.check` tells an agent that it may write a restricted or protected file when the path is spelled with `./`, a leading slash, `..` or a backslash. (sync-access-14)
- **S3** Through an agent, a page's owner can hand over a protected or restricted page, although the interface and every other operation refuse to change it. (identity-06)
- **S3** In a vault whose team file names no maintainers, any member can become an admin by naming themselves tie-breaker. (identity-07)
- **S3** One typing error in `sync.json` takes the maintainers' rights in the interface away on every device until the file is repaired, even though Orbit Sync still knows the maintainers. (identity-28)
- **S3** An agent can “archive” a page to a place outside the archive, and can delete Orbit's own store. (lifecycle-09)
- **S3** While the folder rules are only a notice, archiving and deleting are refused anyway. (lifecycle-15)
- **S3** When two pages with the same text were deleted one after the other at one place, restoring one brings back the decisions of both and takes the less strict permission. (lifecycle-61)

#### Wrong logic (42)

- **S1** On a device whose clock is behind a colleague's, a changed page permission has no effect: it is reported as saved, but the older value stays. (journal-04)
- **S1** One new page in a deleted folder brings back every comment thread, decision and task that was deleted with the folder. (lifecycle-10)
- **S2** Every mention of a member fails to render in Reading view and on the Board once Orbit Identity has decorated a page for the first time after the start. (identity-01)
- **S2** A member who edits a note that is open in two editing panes is not recorded as its author, and the note's updated date stays old. (identity-10)
- **S2** Creating a page with the name of a deleted one restores what was deleted with it, and removing an old archive batch revives its items. (lifecycle-11)
- **S2** When the reviewer of a page changes, the new reviewer gets the to-do and the buttons but every verdict is refused, so the review can never end. (lifecycle-18)
- **S2** Two verdicts given on devices that had not synced lock the review for good: every later step asks to resolve a conflict that no dialog can resolve. (lifecycle-19)
- **S2** Typing anything above the review callout takes the page out of review without a word: the reviewer's to-do vanishes. (lifecycle-21)
- **S2** A copy of a reviewed page counts as reviewed, and asking for its review puts the approved original back to pending. (lifecycle-22)
- **S2** A mention that the member chose to keep while archiving its page is reported at once as an item that needs a decision, with “Archive” as the default. (lifecycle-37)
- **S2** A page that was archived with others, restored and archived again can no longer be restored from its menu. (lifecycle-41)
- **S2** After a pull has changed a page that is open in Reading view, every review step and every change of its author is refused until the view is switched or reopened. (lifecycle-44)
- **S2** “Keep” for a vote in the delete dialog has no effect: once Git has the deletion of its page, the vote is archived and read-only for everybody. (lifecycle-77)
- **S2** When a page was renamed and a new page has its old name, archiving or deleting the new page also archives the decision of the renamed one. (lifecycle-81)
- **S2** When one pull brings both the rename of a page and a new page under its old name, archiving or deleting the new page also takes the task of the renamed page. (workspace-51)
- **S3** After a member changes the Git email in an included configuration file, Orbit keeps writing under the old account until a restart. (identity-11)
- **S3** Clean-up and store moves treat a device as absent when it has run the same old version for more than 30 days, even if it is used every day. (identity-19)
- **S3** When a member undoes an edit near the top of a note that had no properties, the properties that Orbit added stay in the note. (identity-20)
- **S3** A member whose only device can already read the new store layout counts as not ready 30 days after its last upgrade, and the store can be moved only by force. (identity-25)
- **S3** When two people change the editors of one page at the same time, the second save removes the editor whom the other has just added, and the dialog does not show it. (identity-32)
- **S3** The clean-up of devices silent for 180 days does not recognize the files for comment positions and diagnostics, so it removes the registration of a device that wrote them today. (identity-44)
- **S3** The member profile and the statistics count tasks that were archived or deleted together with their page as open, and as overdue once their date has passed. (identity-58)
- **S3** Archiving a page together with the folder that holds it leaves the rest of the folder live, and “Try again” never helps. (lifecycle-08)
- **S3** The delete dialog says “Used only by this page” for an attachment that a canvas still shows, when that canvas is very large, unreadable or beyond the first 500. (lifecycle-14)
- **S3** Keeping an item in the archive dialog does not keep the tasks that follow it: they are archived with the page. (lifecycle-16)
- **S3** A restore that ended with a problem is reported for ever as needing a person, and its “Try again” button does nothing. (lifecycle-17)
- **S3** A request for changes from a computer whose clock is behind has no effect: the page keeps waiting for the reviewer and the author hears nothing. (lifecycle-20)
- **S3** A page that a colleague rewrote while it was being archived stays live without its decision, and no check reports the two versions. (lifecycle-25)
- **S3** Every open checkbox to-do with an assignee is reported as a record whose owner is gone, and deleting its page warns nobody. (lifecycle-26)
- **S3** Restoring one page out of an archived folder brings the whole folder back, while the dialog speaks of one page. (lifecycle-29)
- **S3** Right after a start, Orbit answers other plugins and agents “no review” for a page that waits for one, and nothing tells the two apart. (lifecycle-33)
- **S3** When a note is merged into another in Obsidian and Orbit handles the deletion, links to the merged note are not redirected to the new one. (lifecycle-45)
- **S3** The attachment registry drops a note that was moved when Orbit has not yet read the commits that moved it, as if the note had been deleted. (lifecycle-68)
- **S3** The review timeline of a page lists the comments of a deleted page that had its name before. (lifecycle-85)
- **S3** When a member changes their alias, the member folder can be renamed although a linking note in a second tab still has unsaved changes. (sync-access-16)
- **S4** Where the weekly folder lies inside the member folder, every change of an alias first reports a missing member folder and is finished only 15 seconds later. (identity-51)
- **S4** For 30 seconds after a cancelled delete, deleting the page again skips Orbit's dialog. (lifecycle-30)
- **S4** An open review history of a renamed page does not refresh when somebody comments on the page. (lifecycle-32)
- **S4** The repair of the attachment registry also lists pages that only embed a file with a wikilink, which the team's own tool does not count, so the two undo each other's changes. (lifecycle-38)
- **S4** The file of an attachment registry counts as an attachment that nobody uses, so the maintainers are told once a week that something needs a person. (lifecycle-78)
- **S4** A member cannot change only the capital letters of their alias: the dialog claims that the path already exists, although it is their own folder. (workspace-15)
- **S4** A page that an agent creates with only the old property `orbit_author` gets an empty author list instead of that author. (workspace-50)

#### Error handling (6)

- **S2** One failed Git call turns all notes read-only and makes Orbit forget who the member is, until the window loses and regains the focus. (identity-04)
- **S2** When a plugin or a script deletes a file, it is told that the deletion succeeded even if Orbit refused it or it failed, and the file stays. (lifecycle-02)
- **S3** Many refused agent requests about pages, clean-up and store moves answer `FAILED`, which means that the write's result is unknown, instead of `FORBIDDEN`, `NOT_FOUND` or `INVALID_ARGUMENT`. (identity-17)
- **S3** When undoing or resuming an archive or deletion fails, or sync cannot be paused for it, neither the diagnostics nor the member learn of it. (lifecycle-27)
- **S3** When `access.json` cannot be read at the start, Identity shows every restricted folder as open without a word; and a slow earlier read that ends last can put older rules back. (sync-access-09)
- **S4** A mistake in `Tools/obsidian/registries.json` switches the registry off without a word. (lifecycle-79)

#### Compatibility (1)

- **S3** In a vault that still uses the first store layout, every archive and deletion is forgotten two seconds later: archived items are live again and nothing can be restored. (lifecycle-07)

#### Leaks (2)

- **S3** After an update reloads Orbit Identity, mentions on open pages do not react to clicks, and in a separate window the author, reviewer and owner fields still call the unloaded plugin. (identity-16)
- **S3** Each reload of Orbit Identity leaves four listeners of the previous version running in the vault. (lifecycle-46)

#### Interface (3)

- **S3** While the team does not enforce its editing rules, restricting a page to its owner stops nobody from typing in it, and the dialog does not say so. (identity-24)
- **S4** After a failed move of the shared store, the notice that the records are being moved stays on screen until Obsidian restarts. (identity-18)
- **S4** The weekly notice to the maintainers about archived and deleted pages names internal finding types in English and no action. (lifecycle-28)

### Orbit Board (74)

#### Lost or changed content (17)

- **S1** When a merge leaves a finished task in two notes, the automatic clean-up compares only the metadata and deletes the copy with the newer description, without a word. (workspace-04)
- **S1** Adding a related task silently deletes another relation that a colleague had stored in their own task note. (workspace-25)
- **S1** Words that a member writes into a task's line in the task note are deleted when anyone next changes the task's status. (workspace-30)
- **S2** Cards moved on the whiteboard are not saved when the member leaves the whiteboard within five seconds of the last move. (board-02)
- **S2** Convert to task drops everything typed and still reports success when a colleague has converted the same mention in the meantime. (board-12)
- **S2** “Migrate personal tasks to database” says that the tasks have moved, but it only writes an incomplete copy that nothing reads and that is out of date after the next edit. (board-15)
- **S2** An automatic update of Orbit Board or Orbit Decisions throws away replies that were typed but not sent, and replies that failed and wait for a retry. (board-28)
- **S2** “Pop out” on a vote in the Board's details closes the vote first, so the question that is being edited is lost. (board-30)
- **S2** “Pop out” on a task in the Board's details drops a new project name that was typed but not yet confirmed with Enter. (board-31)
- **S2** Closing the Board tab itself while its details show a vote with unsaved text loses that text without an Undo. (board-34)
- **S2** While a vote is being edited in the Board's details, Escape or Cmd/Ctrl+Enter pressed in a note cancels or saves that edit. (decisions-40)
- **S2** When the task details refresh while you type a label, the half-typed word is saved as a label: `design` and `docs` typed in a row can become `design` and `cs`. (ui-kit-15)
- **S2** Changing a property of a document task whose page has Windows line ends mixes letters of the old last line into the new value, and often the properties can no longer be read. (workspace-49)
- **S3** Escape or a click beside the dialog for a new task or notice throws away everything typed in it, without a question or a draft. (board-14)
- **S3** The task editor saves the task but silently drops a subtask title that was typed without Enter or Add, and a label that was typed without Enter before Cmd/Ctrl+Enter. (board-33)
- **S3** A label still being typed in the task details is stored half-finished for the whole team when the details open as a dialog or the Board moves to another window. (board-39)
- **S4** Checking off one to-do in a note that mixes Windows and Unix line ends rewrites nearly every line end of the note. (workspace-20)

#### Race conditions (10)

- **S1** When a member ticks a task by hand in a task note, every device that receives the note rewrites it in its own member's name, and merging these versions breaks the note. (workspace-08)
- **S1** When somebody edits a task of a closed page on the board while a pull changes that page, the old text of the page can replace a colleague's new text, without a conflict. (x-concurrency-15)
- **S2** Saving the scan scope silently reverts the included and excluded folders that somebody else changed while the dialog was open. (board-11)
- **S2** A task history file that is opened while a pull is still writing it stays unreadable until Obsidian restarts. (journal-10)
- **S2** When two mentioned members convert the same mention to a task before their devices have synced, both tasks get the same ID, and one member's whole task note is locked on every device. (workspace-55)
- **S3** A second quick change of the same task is refused and lost: two drags, Alt+Down twice, two labels or two removed prerequisites in a row. (board-08)
- **S3** When subtasks that share the same place are renumbered, the Board checks only the first one and silently overwrites a newer order that another window saved for the others. (board-29)
- **S3** When the Git account changes while a new assignee, a drag or another task change on the Board still waits to be saved, the change is written in the next account's name. (board-35)
- **S3** When the Git account changes while several existing tasks are being added as subtasks or related tasks, the remaining ones are written in the next account's name. (board-37)
- **S3** When finished tasks are moved to their archive page while Obsidian is still building its link index, tasks that other notes link to are moved too, and those links lead nowhere. (workspace-53)

#### Locks and waits without an end (1)

- **S2** Ticking a task in one's own open task note and typing on locks the note on that device until Obsidian restarts, and the error message grows with every scan. (workspace-23)

#### Permissions (5)

- **S1** The open dialogs for a new task, a task edit and a notice go on showing the previous account's unsaved text after the Git account changes. (board-36)
- **S1** When the account changes or an administrator loses the role while a task edit is being saved, the edit is still written under the old name, and can even change the permissions of another member's task. (x-concurrency-10)
- **S3** With folder rules enforced, the Board offers every edit of a task that the member created for somebody else, and then refuses each one on saving. (board-20)
- **S3** An agent cannot accept or link a mention or add a subtask when the mention or parent task stands in a protected page, although only the member's own task note would change. (identity-15)
- **S3** When editing rules are enforced for the member folders, nobody can give another member a task, and **Ask to edit** always fails, although Orbit Sync would let these changes through. (workspace-29)

#### Wrong logic (31)

- **S1** Compacting the task history drops a real change when a field was changed, changed back and changed again within an hour. (journal-16)
- **S1** When a page with a reused name is deleted, a task's link to it is redirected to the older page that once had this name, and the wrong link is written into the task note. (workspace-22)
- **S2** In the task dialog, Save is refused for good once anybody has changed anything else about the task, and the only way out throws the typed text away. (board-01)
- **S2** With tasks grouped by assignee, dragging a shared task from one assignee's column to the other's leaves the assignees as they are and only changes the sort order. (board-07)
- **S2** After midnight an open Board keeps yesterday's date: the filter “Due today” and the marks for today and overdue stay wrong until some task changes. (board-10)
- **S2** Cancelling “Convert to task”, “Link to task” or “Propose decision” still marks the mention as read, so it leaves “Waiting for me” although nothing was done. (board-23)
- **S2** When a task is ticked in its note, reopened on the Board and ticked in the note again, the last completion is missing from its history. (journal-26)
- **S2** After every change of a task or comment, devices in different time zones take turns rewriting the comment times in all members' task notes. (workspace-02)
- **S2** When one member deletes or damages a parent task, every other member's note that holds a subtask of it is locked: nothing can be edited or added, and its tasks are gone after a restart. (workspace-03)
- **S2** When a whole page was a mention and was converted to a task, the mention is open again after the page is renamed or moved, and converting it again creates a second task. (workspace-09)
- **S2** Relating two tasks also rewrites the other member's note in the name of the person who relates them, and removing a relation that the other note stores fails without a word. (workspace-13)
- **S2** Checking an empty parent checkbox writes its ID onto the first item below it and returns that item instead of the parent. (workspace-32)
- **S3** In the default list “Related to me”, Alt+Up and Alt+Down always fail with “Unknown status column.”, and they also switch the member's sort order to manual. (board-05)
- **S3** When two tasks have the same place in the manual order, no task can be dropped between them, and the message asks for a change in a Rank field that no longer exists. (board-06)
- **S3** On a page that still has `orbit_` properties, the second change made in the popover “Source document properties” is always refused. (board-16)
- **S3** When the Mac sleeps past the deadline of a vote, the Decisions tab of the Board goes on showing the vote as open with a Vote button. (board-21)
- **S3** Images from the vault never show in task descriptions, converted mentions, notices and decision contexts on the Board; only their alternative text is left. (board-22)
- **S3** Where the archive is protected or restricted, an archived copy of a member's task note blocks new tasks for that member; elsewhere **Open task list** may open the archived copy. (identity-14)
- **S3** A project name typed into the task editor without pressing Enter disappears when you click Create, and the task is saved without a project and without a message. (ui-kit-07)
- **S3** One unclosed code block in a task makes the Board refuse to create, edit or convert it with a puzzling message; typed into the task note, it locks the whole note. (workspace-05)
- **S3** When Orbit marks or changes a block whose ID, such as `^numbers`, stands on a line of its own, it loses track of the block, and existing links to a table stop working. (workspace-06)
- **S3** The mark that Orbit writes into a list item of several lines is no valid block ID, so the task's source link opens nothing; in a heading it changes the text and breaks links to it. (workspace-11)
- **S3** After a member changes their alias, nobody else can create a task for them until that member's own device has renamed the folder. (workspace-14)
- **S3** Marking a checkbox that contains an unclosed code block puts its ID inside the code, where it does not count, and reports success. (workspace-33)
- **S3** A task in a note that begins with an invisible byte order mark can never be changed on the Board: every attempt says that the source document has changed. (workspace-38)
- **S3** Converting a mention in a table to a task breaks existing links to the table when its block ID stands at the end of the last row. (workspace-39)
- **S3** **Link to task** leaves no mark at the mention in its page: after an edit of the line the mention is open again, and a new line with the same words can count as dealt with. (workspace-47)
- **S4** In a long group of the list, a task dropped below the last row drawn so far jumps to the end of the whole group. (board-17)
- **S4** Applying a shared view from another tab changes the member filter of that tab, and saving one there stores that tab's filter in the view for tasks. (board-18)
- **S4** A finished to-do is exported to Canvas as unfinished: its group and its caption say `todo`. (workspace-18)
- **S4** When the description of a document task contains a blank and a `#`, changing it leaves the end of the old description behind the new one in the page's source. (workspace-52)

#### Error handling (5)

- **S2** One text that fails to render leaves the task details blank for good, or stops the whole Board tab and leaves half-drawn rows behind. (board-04)
- **S2** After one history file could not be read, the task history is almost empty for 10 minutes, and the same change can be recorded twice. (journal-09)
- **S3** When saving the positions on the whiteboard fails once, the Board does not try again until another card is moved or the Board is closed. (board-03)
- **S3** A save or a move that is refused after its dialog or the Board tab was closed is lost without any message. (board-13)
- **S3** After the Board's settings file could not be read once, “Save as team default” resets the team's project folder to the built-in one, and a save that failed is reported as saved. (board-26)

#### Compatibility (1)

- **S2** Tasks that the Board has moved into the task database cannot be seen by any other part of Orbit, and tasks above 128 KiB vanish without a message. (journal-05)

#### Performance (1)

- **S3** A pasted line with thousands of quote marks slows down the search for tasks or makes it fail, and all tasks of that small note are set aside. (workspace-31)

#### Interface (3)

- **S2** A refused change in the task details stays on screen as if it were saved: the status, the priority or the tick of a subtask shows a value that was never stored. (board-09)
- **S2** A change that is refused at once stays on the row or card of the Board as if it were saved, so a task looks done although it is not. (board-41)
- **S3** “New notice” opens with the focus on the recipient “Every member” instead of the text, so the first words typed are lost and each space ticks or unticks that recipient. (board-40)

### Orbit Decisions (52)

#### Lost or changed content (10)

- **S1** When one device ends a vote while another removes the winning option, the decision becomes unreadable on every device for good. (decisions-10)
- **S2** The form for editing a vote closes and loses everything typed when Orbit Identity is missing for a moment, for example while an update installs. (decisions-26)
- **S2** Changing the interface language erases the question and the options that are being edited in a vote, even while Orbit Identity keeps running. (decisions-28)
- **S2** Moving the Board tab to another window or changing the language drops a written “Other” answer and an unsaved context of the open vote. (decisions-34)
- **S2** When the owner switches off “Other”, a voter's unsent written answer disappears from the vote, and the next choice erases it. (decisions-49)
- **S2** While a vote is being edited, Escape pressed to close the candidate list of an input method discards the whole edit: question, options, voters and deadline. (decisions-58)
- **S3** When an option contains two spaces in a row, editing the vote treats the same wording as a new option, which voids its ballots or asks for every vote to be confirmed again. (decisions-14)
- **S3** `decision.create` and `decision.edit` accept dates that do not exist or are ambiguous: `2027-02-31` is stored as `2027-03-03`, and `3/4/2027` as `2027-03-04`. (decisions-17)
- **S3** Escape or a click beside “New decision” discards the question, options and context, and closing a vote discards a written “Other” answer, both without a word. (decisions-37)
- **S3** The context editor of a vote closes over unsaved text when Orbit Identity, the account or the vote is unavailable for a moment, and does not come back by itself. (decisions-38)

#### Race conditions (6)

- **S1** “Turn into a vote” replaces the wrong lines of a note when a sync changes the note while the context menu is open. (decisions-15)
- **S1** Saving the context of a vote replaces a newer context that arrived from another device during the edit, without showing it or asking for a choice. (decisions-32)
- **S2** Ending a vote just as new ballots arrive can store the losing option as the result, because the result is computed before those ballots are loaded and is not checked again. (decisions-04)
- **S2** What is typed into the question or the options of a vote while the previous save is still running is lost when that save finishes. (decisions-35)
- **S2** “New decision” still accepts changes to the question after “Start voting” was pressed, and loses them when the first save succeeds. (decisions-44)
- **S3** A click on an option whose wording has just changed through a sync, but is not redrawn yet, casts the ballot for the new wording. (decisions-42)

#### Undo, interruption and recovery (1)

- **S2** If Obsidian quits while an older, packed decision or thread is being reopened, restored or answered, a cut-off file stays behind that nothing repairs. (journal-12)

#### Permissions (5)

- **S1** An agent can approve a page that nobody has reviewed with `decision.conclude`, and reopen its review with `decision.open`, because neither request checks for a review. (decisions-01)
- **S1** After an account change, the next person sees the unsaved context that the previous one typed in an open vote and can save it in their own name. (decisions-33)
- **S1** The open “New decision” dialog goes on showing the previous account's unsaved question and context after the account changes. (decisions-43)
- **S2** A vote started in a protected page is published to the team, but Orbit Sync takes its block out of the page again, so the vote stays open without a place in any note. (decisions-27)
- **S3** Agent requests can still conclude or reopen a decision whose page was deleted, and delete a decision that is archived. (decisions-06)

#### Wrong logic (23)

- **S2** When two devices change the same field of a vote at once, such as priority or context, the vote freezes: nobody can vote, and its owner cannot repair, archive or delete it. (decisions-02)
- **S2** Votes cast on offline devices after the owner ended a vote still count, so the result of a closed multiple-choice vote changes afterwards. (decisions-03)
- **S2** A draft whose deadline has passed can still be started and says “Voting started” although nobody can vote; under decision format 1 it can never be opened again. (decisions-08)
- **S2** A vote stays open and keeps reminding instead of being archived with its page when that page is deleted for the second time or when the first read from Git failed. (decisions-13)
- **S2** Under decision format 1, a vote that ends in a tie cannot be finished in any dialog when the tie-breaker is not its owner. (decisions-24)
- **S2** In a multiple-choice vote, ticking another option also sends the written “Other” answer that is still marked as not saved, without a press on “Save answer”. (decisions-45)
- **S3** A vote with one ballot that this device cannot read says that it is tied and waits for the tie-breaker although nothing is tied, and a multiple-choice vote can still be ended. (decisions-07)
- **S3** A device that was offline or cannot read a ballot can reopen a vote that had ended with enough votes: one late ballot from it sets everyone back to voting for three days. (decisions-11)
- **S3** When an option is changed while a vote is extended, the preview says that votes already cast stay as they are and `decision.edit` reports none as void, yet those votes become void. (decisions-12)
- **S3** After the computer has slept past a deadline, the vote in an open note goes on saying “Voting” with a Vote button for hours. (decisions-20)
- **S3** When the task linked to a vote is deleted, its owner must remove the link before ending, reopening or changing the vote, and reviewers cannot approve a page whose review has such a link. (decisions-30)
- **S3** While the owner edits the question or options of a vote, any other change to it, even of its priority, blocks Save for good, and the only way out discards the typed text. (decisions-36)
- **S3** When the owner edits a decision while new commits are still unread or a linked page exists twice after two renames, a wrong path of that page can be stored for good. (decisions-39)
- **S3** After the owner removes an option that a voter had ticked but not saved, the voter cannot save anything: the tick is no longer visible, and Save only says “Unknown ballot option.”. (decisions-52)
- **S3** When a page with a vote is moved back from the archive on this device, “Open page” finds nothing and the vote shows no page until the next start. (decisions-57)
- **S3** One stray folder among the admin receipts, such as `2026-12 2`, makes them all stop counting: what a maintainer closed or resolved then appears as done by the owner. (journal-28)
- **S3** The change history of a decision announces a result although one vote cannot be read on this device. (lifecycle-31)
- **S3** A vote inserted without a chosen place into a page that ends in an unclosed code block or comment is written where nobody can see it, and no error is shown. (workspace-12)
- **S3** A vote that an agent places under a chosen heading disappears into an unclosed code block or comment at the end of that section, and success is reported. (workspace-26)
- **S3** When a vote on a page has been commented out, **Open source** still leads voters to the hidden place. (workspace-27)
- **S4** The change history of an ended multiple-choice vote shows other counts than the vote itself, because it also counts ballots that are void. (decisions-25)
- **S4** When a vote stands in an archived page and in another page that is deleted, a device that never saw the first page before it was archived closes the vote. (decisions-51)
- **S4** The review of a deleted page stays among the open decisions once another page has its name. (lifecycle-63)

#### Error handling (3)

- **S2** After a ballot could not be saved, its option still looks chosen and another click on it does nothing; a different choice made while the save ran is dropped. (decisions-05)
- **S2** One failed read of a shared record counts as if the file did not exist: a deleted decision comes back and takes votes, and a closed one looks open. (journal-11)
- **S4** When a vote cannot be changed because a newer build wrote it or its file is damaged, the Chinese interface gives no reason or shows an English sentence. (journal-29)

#### Interface (4)

- **S3** At every start of Obsidian, votes in open notes read “This decision was deleted.” until the shared data has loaded. (decisions-16)
- **S3** A member whose two devices voted differently cannot save the choice just made: after the box for resolving the conflict is ticked, another click does nothing and the save button is hidden. (decisions-19)
- **S3** A decision that this device cannot read yet is reported as not found in its dialog and to agents, while its card in the note says that a newer Orbit build changed it. (decisions-21)
- **S3** An open vote card does not show that the first ballot is unreadable on this device, and a decision that arrives unreadable can go on being shown as deleted. (decisions-29)

### Orbit Comments (71)

#### Lost or changed content (15)

- **S1** A later range choice by a member who has left the team makes the refresh delete the valid choice of a current editor. (comments-data-38)
- **S2** Spaces added or removed at the ends of lines above a commented passage shift the comment's range for good, so that it covers other text. (comments-data-06)
- **S2** One note with a heading inside a list item stops the comments of the whole vault: threads find no place, `comment.threads` fails, and that note takes no comments. (comments-data-25)
- **S2** A reply that is still being sent, or that failed and waits for a retry, is gone after Obsidian quits. (comments-ui-06)
- **S2** When the note changes above the passage while you write a comment, the comment cannot be sent, and selecting the passage again opens an empty box. (comments-ui-08)
- **S3** Square brackets in a note's name are read as a search pattern, so its edit history and the tracking of its comments mix in other notes. (comments-data-14)
- **S3** A passage cannot be commented when an emoji stands exactly 48 characters before its start or end; the member only sees “Invalid comment range.”. (comments-data-26)
- **S3** After one failed read of the Git identity, further typing in an open reply is no longer kept, and the reply comes back as an unsent draft after it was sent. (comments-ui-02)
- **S3** A thread that is shown before the Git identity is known hides the member's kept reply, and the next saved draft erases it. (comments-ui-03)
- **S3** When the same thread is open in two views, typing in the second one replaces the reply written in the first with an older text. (comments-ui-05)
- **S3** An unfinished edit of your own comment is not kept on the device, unlike a new comment or a reply, and is lost when Obsidian quits or the plugin reloads. (comments-ui-07)
- **S3** When a note is renamed while a comment on it is being written, the text stays behind as an unsent draft after the comment was sent. (comments-ui-10)
- **S3** Once 64 old drafts are stored on a device, new comments and replies in progress are no longer kept and are lost at a restart. (comments-ui-11)
- **S3** A device that cannot read a comment, for example because it runs an earlier build, deletes the range that a member chose for it for the whole team once the choice is 30 days old. (journal-27)
- **S3** When a comment's file is damaged, or its pack could not be written during a pull, the device deletes the range a member chose for it for the whole team once the choice is 30 days old. (journal-34)

#### Race conditions (6)

- **S2** After every restart of Obsidian, comments on rewritten passages can read as lost until their note changes again. (comments-data-15)
- **S2** Clicking **Comment** with unsaved typing, right after another program has changed the note, overwrites that program's change. (comments-ui-01)
- **S3** If the workspace reports a problem while comments are being refreshed, comments lose the places they already had and read as lost. (comments-data-10)
- **S3** An automatic comment place that is still being saved while a member picks a new range overwrites the member's choice and then passes as that choice. (comments-data-17)
- **S3** In the edit history of a note without comments, the first look for comments redraws the text on screen while the next change is still loading. (comments-data-40)
- **S3** When another thread changes its place in the Comments sidebar, the reply being typed there loses the focus, and Chinese input is cut off. (comments-ui-14)

#### Permissions (2)

- **S2** A picture from the web in a comment is still requested by every reader's device when it is written as a reference, has brackets in its alt text or an encoded address. (comments-data-27)
- **S3** Agents can still comment, edit, resolve and react on a decision whose page was deleted, and `comment.query` lists its discussion as open. (comments-data-35)

#### Wrong logic (41)

- **S2** A comment range that another member has changed jumps back to the old passage at the next edit of the note. (comments-data-01)
- **S2** A comment on a short word moves to an unrelated paragraph when its own sentence loses the word and that paragraph gains it in the same version. (comments-data-02)
- **S2** After another device has moved a page, a comment on short or repeated text there can end as “note deleted”, although the page still exists. (comments-data-07)
- **S2** **Changed since the comment** and **Show changes** vanish from a card some seconds after they appeared, as soon as Orbit has saved the comment's confirmed place. (comments-data-16)
- **S2** An edit that a colleague made offline before you last looked at the note, but that arrived afterwards, is never marked as new. (comments-data-21)
- **S2** A comment that its author has moved to another place with the same words jumps back to the first place at the next edit of the note. (comments-data-28)
- **S2** After the heading of a commented first section is removed, the next edit elsewhere in the note makes the comment grow to the whole note. (comments-data-36)
- **S2** When a member renames a page, a new page takes its old name and a colleague then renames the first page again, the discussion moves to the unrelated new page. (comments-data-37)
- **S2** When one pull renames a page and puts a new page under its old name, the comments stay on the new page, also after a restart. (comments-data-47)
- **S2** When a comment changes elsewhere while its author is editing it, the edit cannot be saved, and leaving the form discards the text. (comments-ui-04)
- **S2** A new comment that cannot be sent disappears without a message when its card was closed during sending. (comments-ui-09)
- **S2** After the open note is renamed, the Comments sidebar says that it is outside the shared workspace, until another note is opened in between. (comments-ui-13)
- **S2** In Reading view, after a colleague's change arrives further up, a new comment lands on another paragraph than the selected one, and existing ones are marked at the wrong places, until the note is reopened. (comments-ui-27)
- **S2** In Reading view, a comment on a paragraph or heading selected by a triple click also covers the next paragraph, and one on a list item covers the rest of the list. (comments-ui-28)
- **S2** When one member archives a page and another renames it before syncing, the page lives on under its new name, but its discussion is not shown there and nobody can reply. (lifecycle-104)
- **S2** When a page is renamed seconds after a comment, a vote's link or a task was written for it, and another page takes its name before Orbit Sync commits, they go to that other page for everybody. (lifecycle-107)
- **S2** After a sync changed a note that is open in Reading view, every comment, reply and task change on it is refused until the member switches the view or reopens the note. (workspace-28)
- **S3** When a commented passage is cut and pasted at two places in one version, the comment attaches to the first copy without a warning. (comments-data-03)
- **S3** When an agent chooses a passage by its quote, only the first 500 hits are searched: a repeated passage can pass as unique, and one that exists further down is reported as missing. (comments-data-05)
- **S3** When one of two identical tables, lists or code blocks is replaced, its comment moves to the other one and counts as exactly placed. (comments-data-08)
- **S3** A member who changes the range of a colleague's resolved thread is told that it worked, but the choice is deleted at the next refresh. (comments-data-11)
- **S3** Resolving a thread and reopening it later throws away the range that another member had chosen before, and the comment returns to the old passage. (comments-data-12)
- **S3** A comment on a section that was deleted and then restored is tied to the version before the deletion, so its tracking can end although the passage is still in the note. (comments-data-13)
- **S3** A comment on a whole short paragraph that nobody touched jumps to a new paragraph when one is added before it and the one after it is removed. (comments-data-19)
- **S3** When two passages that begin or end alike trade places, a comment on one of them loses its first or last characters or grows to the whole line. (comments-data-20)
- **S3** When another device renames a page that has an `orbit_document_id`, its comments are lost on this device until Obsidian restarts. (comments-data-24)
- **S3** A comment on more than 4,000 characters shrinks to its first part at the next edit of the note. (comments-data-34)
- **S3** A comment on a table cell grows to the whole table when the cell gets a longer value and the editor realigns the columns of every row. (comments-data-39)
- **S3** The edit history leaves out an offline edit that was made under a note's old name after a colleague had already renamed the note. (comments-data-42)
- **S3** Opening a discussion whose quoted words occur more than 500 times in the note can jump to a place some 150 lines away. (comments-data-46)
- **S3** 14 of the 16 comment requests ignore a misspelled parameter: with `agnet` an agent's comment counts as the member's own, with `selctor` it lands on the whole page. (comments-data-49)
- **S3** After a short interruption of the comment service, the Comments sidebar keeps saying that the note has no comments, although they are all there. (comments-ui-12)
- **S3** Opening the Comments sidebar hides a new comment that is being written in the margin, until the sidebar is closed. (comments-ui-15)
- **S3** In Reading view, the button **Comment on the selection or the whole document** comments on the whole page although a passage is selected. (comments-ui-26)
- **S4** A comment's place counts as confirmed after any two refreshes in a row, even 100 ms apart, so passing states of a note are shared with the team. (comments-data-18)
- **S4** The edit history of a note stops at 300 commits without saying so, so **Edit history since then** on an old comment starts too late. (comments-data-22)
- **S4** When a note grows beyond 1 MiB, its edit history shows the whole text as deleted. (comments-data-23)
- **S4** In the Personal edition, **Deleted · Undo** does not go away after its 8 seconds. (comments-ui-16)
- **S4** When two equal replies are sent quickly one after the other, the second disappears without a message if it cannot be sent. (comments-ui-18)
- **S4** A note that was open only in a background tab counts as read, so its new changes are no longer marked at the next visit. (comments-ui-19)
- **S4** Turning **Show resolved threads** off is forgotten at the next start when an earlier build had stored it as on. (comments-ui-22)

#### Error handling (2)

- **S3** When `data.json` cannot be read for a moment, the settings of Orbit Comments fall back to the defaults, and the next save writes the defaults into the file. (comments-ui-21)
- **S4** When the place of a comment cannot be saved, nothing is logged, and a held reply whose file could not be read at first is not read again until a restart. (comments-data-31)

#### Performance (3)

- **S3** A comment on text that was never committed, in a note with more than 512 versions, makes every device run over 100 Git processes at each new commit of the vault. (comments-data-29)
- **S4** When one version of a note is read twice at the same time, its size is counted twice, until the cache of old versions keeps almost nothing and Git runs again each time. (comments-data-30)
- **S4** When a page of 2,000 to 3,000 paragraphs with a comment is rewritten throughout, Obsidian freezes for 7 to 21 seconds on every device. (comments-data-43)

#### Interface (1)

- **S4** After a change of the language, the toolbar of an open **Changes** tab and the filters and search of the comments list stay in the old language. (ui-kit-18)

#### Documents (1)

- **S4** In the Personal edition, the comments show texts of the Team edition, such as the advice to enable Orbit Identity, which does not exist there. (comments-ui-17)

### Orbit Notify (89)

#### Lost or changed content (8)

- **S1** A reply being typed on an inbox card disappears from the screen when anyone posts another comment in the same thread. (notify-view-02)
- **S2** One failed read at the start erases the read marks, snoozes, archived to-dos and guide progress that this device had stored, for all devices of the account. (journal-07)
- **S2** After a power cut that leaves its state file empty, Orbit Notify stays switched off on that device until someone deletes the file by hand. (notify-core-20)
- **S2** Pressing Escape to close the candidate list of an input method, for example for Chinese, throws away the whole reply in the inbox. (notify-view-05)
- **S3** When its settings file is damaged at the start, Orbit Notify uses the default preferences and overwrites the member's own with them at the next save. (notify-core-29)
- **S3** When Orbit Notify cannot read its saved state once at the start, the next start replaces the device's inbox and reading position with those of that one session. (notify-core-39)
- **S3** News about pull requests stays in the notifications for longer than 14 days as long as nothing new happens in the project. (projects-41)
- **S3** What a member does in the last seconds before closing Obsidian is lost: read marks, archived to-dos and snoozes; and the next start can open older tabs from another computer. (x-concurrency-16)

#### Race conditions (13)

- **S2** A mention by name that was written while Obsidian was closed is lost if Orbit Notify reads the changes at the start before the list of members is loaded. (notify-core-07)
- **S2** Pressing Cmd/Ctrl+Enter twice or holding it in an inbox reply posts the same reply several times. (notify-view-03)
- **S2** When an inbox card is redrawn while a member types a reply in it, the text field loses the focus: the next keys are lost, and Enter opens the thread. (notify-view-06)
- **S2** When the account changes while **Cast your vote** is still opening the Board, the action archives the next member's to-do for the same vote. (notify-view-18)
- **S2** **Set due date** in the inbox overwrites, without a warning, a date that a colleague has set in the meantime and that the card does not show yet. (notify-view-19)
- **S3** When a member opens an unread edit while Orbit Notify is still catching up on changes, a newer edit is added to the item just read and never shows as unread. (notify-core-10)
- **S3** Two `notify.notice` calls with the same key that arrive at the same time post the notice twice, and every recipient gets both. (notify-core-11)
- **S3** An edit that grows while its page is opening, or before the inbox is redrawn, is marked as read together with the new text that the member has not seen. (notify-core-41)
- **S3** The daily clean-up of Orbit Notify can delete the recipients of a notice while a pull is still writing that notice, and the whole team loses them. (notify-core-43)
- **S3** A commit that arrives while the statistics count past days makes them skip all remaining days, so the year's heatmap has gaps for the rest of the session. (notify-view-10)
- **S3** Closing a **Team activity** tab that stayed open for long sets the last visit back and overrides a later visit on another device. (notify-view-13)
- **S3** After a change of the account, closing the former member's **Team activity** tab marks everything up to now as seen for the next member. (notify-view-21)
- **S3** **Mark all as read**, pressed after a change of the account while the inbox still shows the former member's list, marks all unread items of the next member as read. (notify-view-26)

#### Permissions (6)

- **S1** Orbit Notify takes the list of maintainers from an unverified `sync.json`, so any member can forge an official release with an update prompt for agents. (notify-core-31)
- **S1** A release record changed by a member counts as official when Orbit Notify reads it before it is committed, and it stays trusted after the commit. (notify-core-32)
- **S1** A reply sent from the inbox is posted under another account when the account changes while the thread is still loading. (notify-core-33)
- **S1** **Send mentions again** posts its comment under another member's name when the account changes during the permission check, even if that member may not resend them. (notify-core-35)
- **S2** The inbox item of an official Orbit release shows and opens a release record that failed the trust check, so a text changed by any member appears under the maintainer's name. (notify-core-19)
- **S3** Asking for a review through Orbit Notify writes into a page the caller may not edit and makes the caller its requester. (lifecycle-40)

#### Wrong logic (40)

- **S2** **Send this page's mentions again** always fails, so nobody is notified. (comments-data-04)
- **S2** After the start, Orbit Notify does not watch the vault, the Git activity or the window focus, does not check regularly and does not open **Team activity** as set. (journal-21)
- **S2** A reply that a colleague wrote offline to a decision deleted meanwhile shows its text in **Team activity** after the sync, also after a restart. (journal-22)
- **S2** An edit that a member has read comes back as a new unread item with a banner on another device or after a restart, if it had been added to the item of an earlier edit. (notify-core-02)
- **S2** **Remind in 1 hour** and **Remind tomorrow** never remind the member of a to-do that was opened before, because the to-do counts as read when the time is up. (notify-core-03)
- **S2** Correcting a typo in a mention that was already announced, in the same editing session, announces it again with a second unread item and a second banner. (notify-core-34)
- **S2** What a colleague goes on writing after a pause of one to two minutes counts as read at once if the reader has already opened the first part of the edit. (notify-core-36)
- **S2** When a renamed page's old name is taken by another page, older inbox items show and open that other page, and an unseen mention counts as read once it is deleted. (notify-core-46)
- **S2** When a new page takes a used name and mentions the reader in the same words, such as the next weekly report, the mention gives no banner and replaces the one of the earlier page. (notify-core-47)
- **S2** The first review request of a new page with a used name shows as read without a banner if the reader opened the earlier page's request, and not at all if they archived it. (notify-core-48)
- **S2** After a colleague renames and edits a page in one go, whatever they write in it later is missing from the inbox for as long as the first item is unread. (notify-core-53)
- **S2** Archiving or opening the review of a new page with a used name does the same to the open review of the page that had the name before. (notify-core-54)
- **S2** While the statistics are open, the active days, the longest and current runs and the busiest day beside the heatmap keep the numbers of the first drawing. (notify-view-01)
- **S2** When more than 50 review requests are open in a group of repositories, those after the first 50 never appear in Orbit Notify. (projects-40)
- **S3** A value saved on a device whose clock is more than a day ahead, such as a snooze, comes back after every restart and replaces the member's later choice. (journal-08)
- **S3** A mention does not appear in the inbox, in a banner or on the Board for as long as its author keeps writing in the page, without any upper limit. (notify-core-04)
- **S3** A new comment or mention gets no banner when it arrives together with an older item of the same thread that the member has already read on another device. (notify-core-05)
- **S3** When one ballot cannot be read on a device, Orbit Notify asks the tie-breaker to break a tie that does not exist and asks a member who has voted to vote again. (notify-core-06)
- **S3** Setting up a new device more than 180 days after the first one marks all unread activity as read on every device of the member. (notify-core-09)
- **S3** An unread notice that has not expired disappears from a member's inbox and message board once there are 500 newer notices, even if none of them is for that member. (notify-core-12)
- **S3** `notify.review` without a key ignores the recipients: the same summary sent to a second member is answered with `duplicate` and never reaches that member. (notify-core-15)
- **S3** A to-do put off for later rings again on the member's second device hours after it rang on the first. (notify-core-17)
- **S3** `notify.get` cuts a comment at 2000 characters without saying so, so an agent acts on half an instruction and believes that it has read everything. (notify-core-21)
- **S3** The banner for a page review can come hours late when nothing else happens: after the wait of two minutes, only an unrelated event triggers it. (notify-core-22)
- **S3** One mention raises two banners when a Git read fails just as it arrives and succeeds a few seconds later. (notify-core-23)
- **S3** When a colleague's work is merged in the middle of a change, those lines are reported under the wrong name, and the author's own mention can end up in an item that was already read. (notify-core-24)
- **S3** A second mention written in the same editing session stays unnoticed when it stands below the first one and the reader has already read the first. (notify-core-25)
- **S3** `notify.board` and `notify.get` leave out the task ID of assigned and completed tasks, so an agent cannot tell which task is meant; to-dos carry no time. (notify-core-27)
- **S3** When a page gets another reviewer, the new reviewer sees no to-do and the former one keeps theirs until somebody in the team votes, comments or changes a task. (notify-core-37)
- **S3** An archived to-do whose page has moved is open again after a start of Obsidian, because Orbit Notify takes the page for deleted before it knows the moves. (notify-core-44)
- **S3** The team's activity score does not match the parts shown under it when the list of members holds an agent account or someone who has not started yet. (notify-view-09)
- **S3** **Team activity** keeps showing the old text of an edited comment, decision, task or release while its tab is open, even after a refresh. (notify-view-12)
- **S3** After a quiet week or two, the activity score is too high until the device has counted the past year, because the days before the first commit found so far are left out. (notify-view-22)
- **S3** When a colleague completes a member's task, the inbox and the banner name the page that holds the task instead of the task, and a click opens that page. (notify-view-29)
- **S3** **Cast your vote** in the inbox archives the to-do as soon as the vote opens, so a member who does not vote right away is never reminded again. (notify-view-34)
- **S3** When a vote is reopened from a device whose clock runs behind, members who had dismissed its reminder are not reminded again. (workspace-16)
- **S4** Expired notices that were valid for more than about 63 days, or whose sender was away for long, are never removed from the shared store. (notify-core-14)
- **S4** After a failed Git read, Orbit Notify tries again only after about 60 seconds instead of the 5 seconds that the documentation promises. (notify-core-26)
- **S4** After the Git history has been rewritten, edits older than six hours that a member had read come back as unread items with a banner. (notify-core-30)
- **S4** When the statistics are first built just before midnight, a commit that a colleague's fast clock dates after midnight is never counted. (notify-view-11)

#### Error handling (11)

- **S2** One Git command that times out while Orbit Notify reads a change loses the mention in it for good: the change counts as done, and the reminder for the mention stays hidden. (notify-core-01)
- **S2** When an action on an inbox card fails and the card was updated in the meantime, the reason is not shown and the action seems to have worked. (notify-view-04)
- **S3** After one failed read of the state file of your other device, what you read, snoozed or archived there has no effect here until a restart. (journal-24)
- **S3** While Orbit Identity cannot read its own settings, Orbit Notify goes on reading changes, takes every page for one outside Orbit and loses all activity of that time for good. (notify-core-08)
- **S3** A notice meant only for agents reaches a member, or everyone, with a banner when its list of recipients cannot be read once or its withdrawal stops halfway. (notify-core-13)
- **S3** `notify.notice` and `notify.review` can answer `CONFLICT` although the notice was posted, so an agent that repeats the call posts it a second time. (notify-core-16)
- **S3** One failed read of the archived history loses the notification of a reply to an older comment, without a message or another try. (notify-core-18)
- **S3** A banner that the system refuses counts as shown for the whole account: **Retry** never raises it, and the member's other devices stay silent. (notify-core-45)
- **S3** An inbox action that takes longer than 15 seconds is reported as failed while it is still running, and its button can start it a second time. (notify-view-20)
- **S4** When page versions cannot be read once, **Team activity** lists edits that changed only properties as changes of the text until the next restart. (notify-view-14)
- **S4** When a task change from the inbox is refused, the card gives the reason in English although the interface is in Chinese. (notify-view-25)

#### Performance (4)

- **S2** Without a connection and without saved review requests, Orbit Notify refreshes itself over and over although nothing has changed. (projects-37)
- **S3** A comment that ends in a very long line of backticks or tildes slows the inbox down: twice the length takes about four times as long to draw. (notify-core-38)
- **S3** An archived item leaves the inbox only after all reminders have been read twice, and the inbox does not redraw at all while changes keep arriving. (notify-view-08)
- **S3** **Team activity** starts a separate Git process for almost every row that it draws, so opening it and scrolling in it are slow. (notify-view-36)

#### Interface (6)

- **S3** When the first item arrives in an empty section of the inbox, all sections below jump down at once by the height of a card. (notify-view-07)
- **S3** In the Personal edition, the statistics charts draw days without word counts as 0: the lines drop to the bottom, and the tooltip says 0. (notify-view-16)
- **S3** The date picker of an inbox card closes and loses what was typed whenever the card is redrawn, for example because a colleague changes the task. (notify-view-24)
- **S3** After a member disconnects GitHub, an open Orbit Notify goes on showing the old review requests until something else refreshes it. (projects-42)
- **S4** After the only item of the inbox is archived with the keyboard, the focus leaves the inbox, and the member has to start again from the beginning. (notify-view-17)
- **S4** The menu of an inbox card offers **Set due date** for a task that is a checkbox in a page, although such a change is always refused. (notify-view-33)

#### Documents (1)

- **S4** The explanation on the Keywords tile says that a word counts once per page and day, but the number shows the different pages of the whole period, without agents' pages. (notify-view-23)

### Orbit Projects (84)

#### Lost or changed content (11)

- **S1** A published page still contains Orbit's review line, with the reviewer's name and the internal number of the decision. (projects-11)
- **S1** Properties of a page that are indented or hold links into the vault are published with it, and reveal owners, reviewers and vault paths. (projects-12)
- **S1** Reference links written over several lines or in a quote, and pictures with several sizes, carry internal vault paths into the published page. (projects-13)
- **S1** Pressing "Retry" while another comment is being sent, or "Edit" after the discussion was locked, throws away the only copy of an unsent comment. (projects-48)
- **S1** When GitHub refuses a comment, its saved draft is already deleted, so the text is lost as soon as the plugin reloads. (projects-60)
- **S2** When a pull request is opened while Orbit reads a list page by page, one row appears twice and the count is one too high. (projects-30)
- **S2** When the saved details of an item have been removed from the cache, it opens with an empty text and no comments, yet counts as fully loaded. (projects-33)
- **S2** When a page is published under a name that another page once had, the publication record of that other page can be deleted while the history of moves is incomplete. (projects-96)
- **S3** Two repositories with very long names that begin alike share one cache file, so a project shows items of the other repository. (projects-29)
- **S3** The limit of 200 KB for saved changes of a pull request counts characters instead of bytes, so Chinese text is saved far beyond it. (projects-77)
- **S3** When the same issue or pull request is open in two panels, both share one draft, so a reply written in the first is replaced by the text of the second once the reply box is rebuilt. (ui-kit-14)

#### Race conditions (18)

- **S1** When two people publish the same page at the same time, each deletes the other's publication record, and none is left. (projects-02)
- **S1** Saving or renaming a project binding can erase a project that another maintainer added and that has only just been synced. (projects-14)
- **S1** A GitHub login that finishes late undoes a disconnect, or saves the approval for one member's account under another member. (projects-19)
- **S1** When accounts are switched while a request is running, the previous member's GitHub lists and unsent comments appear for the next member, and the lists are even saved. (projects-26)
- **S1** Pressing "Publish" before the list of pull requests has loaded can overwrite the branch of an earlier pull request although the dialog shows a new branch. (projects-68)
- **S2** When a member switches GitHub accounts while a page is being published, the publication record names an account that did not publish it. (projects-06)
- **S2** When a page published with an older version is edited during its upload, the new edits are marked as already published although GitHub never received them. (projects-07)
- **S2** When a project folder is renamed several times in quick succession, or its bindings are read twice at once, the project stays bound to an old folder. (projects-16)
- **S2** After a member reconnects, a late 401 answer to a request of the old connection switches off the account that was just verified. (projects-20)
- **S2** When the vault changes from one member to another and Orbit Identity is briefly not ready, Orbit Projects goes on showing the previous member's GitHub account. (projects-23)
- **S2** "Clear the GitHub cache" reports success, but a save that was already under way can bring the deleted data back. (projects-28)
- **S2** When a pull request gets a new commit just before it is opened, it can show the passed checks of the previous commit. (projects-34)
- **S2** When two projects have an issue with the same number and title, its row still copies or opens the link to the old repository after a switch of project. (projects-52)
- **S2** After a refresh, a pull request with new commits shows the new version, but its "Files" section still shows the changes of the old one. (projects-61)
- **S2** Pressing "Create a task" twice in quick succession, or in two panes at once, creates two Board tasks for the same item. (projects-63)
- **S3** When a note is edited while its links are being read, the slower old result replaces the new one, and the note is listed under the wrong item. (projects-65)
- **S3** Pressing **Show more** while a list of issues or pull requests is still being drawn leaves rows outdated, missing or out of order until the next refresh. (ui-kit-11)
- **S4** Content that reaches the reply box while the confirmation for posting is open, such as a pasted picture that is still being saved, is not sent and is erased afterwards. (ui-kit-12)

#### Locks and waits without an end (1)

- **S2** After a page is renamed while it is being published, no page can be published under its old path until the plugin is reloaded. (projects-09)

#### Undo, interruption and recovery (5)

- **S1** When publishing fails halfway, the clean-up can delete a colleague's newer commit, or the branch of a pull request that GitHub has already opened. (projects-01)
- **S1** When a page published with an older version is published again and its record cannot be written, the old marker is already gone, and a retry opens another pull request. (projects-03)
- **S2** When a background refresh fails after the first page, a complete list shrinks to that page without an error message. (projects-31)
- **S2** When GitHub has saved a comment but its answer gets lost, "Retry" posts the same comment a second time. (projects-50)
- **S3** When the target file cannot be read while a page is being published, every attempt leaves another unused branch on GitHub. (projects-08)

#### Permissions (11)

- **S1** When a colleague binds the folder to another repository while the publish dialog is open, the page goes to a different repository than the dialog shows. (projects-04)
- **S1** A page that goes into review, or that the member may no longer edit, is still published when this happens while Orbit waits for the connection to GitHub. (projects-05)
- **S1** Pages taken over from the older review format can be published without approval while they await review, need changes or await another review. (projects-10)
- **S1** A change of a project binding that is still being saved overwrites the shared settings even when the member has meanwhile stopped being a maintainer. (projects-15)
- **S1** A maintainer can bind the private folder of the vault to a repository by hand, and its pages can then be published to GitHub. (projects-17)
- **S1** When the GitHub server is changed while the connect dialog is open, the pasted token goes to the new server without a confirmation for it. (projects-22)
- **S1** When Orbit Identity reloads and then names another member, that member's comments and other GitHub requests can run under the previous member's account. (projects-25)
- **S1** When someone pushes while a member confirms a merge or an approval, it also applies to the new commits, which the member has never seen. (projects-46)
- **S1** When the GitHub account changes while a confirmation is open, the action runs under another account than the one the confirmation names. (projects-47)
- **S1** When the team settings cannot be read for a moment and Orbit Identity and Orbit Sync are off, any member can change the project bindings of a team vault. (projects-72)
- **S1** In a vault that has only the team file of the first storage layout, anyone can change the project bindings without being signed in as a member. (projects-80)

#### Wrong logic (21)

- **S2** Switching from a pasted token to the automatic connection deletes that token although the automatic connection uses it, so the next start finds no login. (projects-21)
- **S2** Refreshing an item misses new comments, reviews and files on later pages when its first page has not changed. (projects-32)
- **S2** After a locked discussion is unlocked on GitHub, the reply box does not come back, not even after a refresh. (projects-35)
- **S2** When a commit has more than 100 checks and one beyond the first 100 fails, the checks still show as passed. (projects-36)
- **S2** Item details and GitHub cards are still requested in the background when there is no connection, and details also when the request limit is used up. (projects-39)
- **S2** "Request review" reports success although it has left out names that GitHub does not know or that exceed the limit. (projects-49)
- **S2** After a switch of the GitHub account, an open project list stays empty until the member refreshes it by hand. (projects-54)
- **S2** A link to an item of a repository that is no longer bound opens the item with the same number in the project shown at the moment. (projects-55)
- **S2** "Create a task" creates nothing when a note mentions a member together with the item, because the mention counts as an existing task. (projects-64)
- **S2** "Published" of a project also lists pages of a subfolder that is bound to a different repository. (projects-67)
- **S2** When a page is published again, its open pull request counts as closed if the repository name differs in upper and lower case or more than 100 newer ones are open. (projects-69)
- **S2** When GitHub limits the queries for reviews and checks (GraphQL), Orbit stops the ordinary requests for lists instead and goes on sending the limited ones. (projects-70)
- **S2** "Related to me" leaves out pull requests that the member has reviewed with nothing but a comment. (projects-75)
- **S2** An issue that is reopened from the "Closed" list stays in that list, marked as open. (projects-76)
- **S2** When a member switches to another project on the "Published" tab and back within 30 seconds, the list still shows the pages of the other project. (projects-91)
- **S3** While a GitHub text is shown in its simple form, a code block that contains a shorter fence ends too early, and a link with parentheses in its address is cut off. (projects-58)
- **S3** A note with a link to another website is listed under a GitHub item when the path of the address looks the same. (projects-66)
- **S3** After the computer's clock is set back, the check mark of the default branch stays green although a newer commit fails, even after "Refresh projects". (projects-95)
- **S3** When GitHub fails once to deliver the review comments and reactions of a pull request, they stay missing without a message until the member refreshes. (projects-98)
- **S3** When a published page was renamed and later deleted, a new page with its last name counts as published and is offered the old page's pull request and file. (projects-105)
- **S4** When a member goes back to a tab of the Projects view, its list can stay out of date for up to a minute, however old it is. (projects-102)

#### Error handling (7)

- **S2** After a start without a connection, Orbit Projects says that the token was rejected, and an empty list does not load when the connection returns. (projects-71)
- **S3** When a GitHub server repeats a credential in its answer to a conflict, the error message shows it to the member in full. (projects-24)
- **S3** When the offline copy of the GitHub data cannot be saved once, Orbit neither tries again nor says so, and the data is missing at the next start. (projects-73)
- **S3** After the computer wakes from sleep, each GitHub connection that has died meanwhile makes one request fail, and Orbit Projects reports an outage. (projects-81)
- **S3** After a start without a connection, a list or item that the member opens is refused for up to 5 minutes without asking GitHub, even when the connection is back. (projects-90)
- **S3** When merging a pull request, binding a folder or another confirmed action in a dialog fails, the member sees the raw system message, possibly with a local path, and diagnostics record nothing. (ui-kit-08)
- **S4** When **Remove binding**, a button in the settings, a command or a reply fails in Orbit Projects, the member sees the raw English system message with the local path, and diagnostics record nothing. (ui-kit-16)

#### Compatibility (1)

- **S3** When a folder name with accents is stored in another Unicode form, its pages count to the repository of the parent folder instead of their own. (projects-18)

#### Performance (4)

- **S2** After the search for review requests on GitHub has failed, every return to the Obsidian window starts it again at once. (projects-38)
- **S2** As long as the "Published" tab is open, Orbit asks GitHub and scans the pages of the project again and again without a pause. (projects-51)
- **S3** A Projects tab in the background still asks GitHub for its list when the window gets the focus or the connection returns. (projects-53)
- **S3** Showing a very long GitHub text in its simple form can freeze Obsidian for seconds. (projects-59)

#### Interface (4)

- **S3** When a review is edited and its new text is exactly as long as the old one, the old text stays on the screen. (projects-62)
- **S3** While a member types a reply, the reply box loses the focus and the cursor whenever the connection to GitHub breaks off or returns. (projects-82)
- **S3** An item opened after a start without a connection says "No description." after the first background check, keeps loading its comments for ever, and loses "Retry". (projects-85)
- **S3** A list of more than 500 pull requests or issues stops at 500 without saying so, and the filter finds nothing when a member looks for an older item. (projects-97)

#### Documents (1)

- **S3** The hint for pasting a GitHub token leaves out needed permissions: with a token made after it, check results stay empty and comments on issues fail. (projects-104)

### Orbit Split View (44)

#### Lost or changed content (7)

- **S3** Archiving from Split View breaks the archived notes' own relative wikilinks and embeds. (split-view-16)
- **S3** A move in Split View and its Undo do not give back the note as it was: rewritten links stay rewritten, and a link that was dead before can now lead to an unrelated file. (split-view-17)
- **S3** Moving a page to the other section writes an extra `workspace` property into a page that people read; in the Agent section, Identity then treats it as an agent file and stops adding authors. (split-view-21)
- **S3** Archiving a page from Split View and undoing it turns links to it in other notes into links to another page of the same name. (split-view-38)
- **S3** A quit or power loss while Split View saves `.split-explorer` cuts the file off, and the rest of the team's section rules are gone. (split-view-39)
- **S3** Marking a page that begins with a byte order mark (BOM) as a log in Split View puts a second property block above the old one: author, owner and all other properties become plain text. (split-view-45)
- **S4** When a code block directly follows a quoted one, the link repair after a move in Split View changes the code sample and leaves out links in the text after it. (split-view-27)

#### Race conditions (4)

- **S2** When an item is deleted and another note is created at the same path while the Restore dialog is open, confirming the dialog moves the unrelated new note. (split-view-35)
- **S3** Section rules that a pull brings while a drop is running become part of that drop: undoing the drop removes another maintainer's rule. (split-view-11)
- **S3** A change recorded while Split View reads its history again is missing from the list, so "Undo the last section change" reverses the change before it. (split-view-12)
- **S3** Split View writes `.split-explorer` while a pull is under way and can overwrite the version that the pull has just brought, with another maintainer's rule. (split-view-22)

#### Undo, interruption and recovery (5)

- **S2** When one linking note cannot be rewritten, Split View reports "Could not move" although the item moved: there is no Undo, its section rule stays on the old path, and the rest of the batch is skipped. (split-view-03)
- **S3** An Undo that fails half way marks the whole change as undone: its button disappears, and the next "Undo the last section change" reverses an older, unrelated move. (split-view-04)
- **S3** When Obsidian quits or crashes during a drop of several items, the items already moved have no Undo and their section rules stay on the old paths. (split-view-19)
- **S3** Undo of a drop also takes back what happened to the item since, without a word: a new name it was given, or a colleague's later move, even into the archive. (split-view-30)
- **S3** An Undo or Restore of several items that a quit interrupts can never be finished: the section rules are back, some items are not, and every further Undo answers "changed since". (split-view-37)

#### Permissions (12)

- **S1** A drop that waits behind a slow move still puts its file into the folder after the member has lost access to it. (split-view-34)
- **S2** Undo and Restore in the Split View history skip the permission check, so a member can reverse a maintainer's change of a top-level or protected folder. (split-view-01)
- **S2** Obsidian's own cut, copy and paste in the file lists skip every Split View rule: a member can move a top-level or protected folder with the keyboard. (split-view-06)
- **S2** Split View changes a note's properties when a member moves it to the other section or sets it as a log, without asking whether the member may edit the note. (split-view-07)
- **S2** When a member moves a page into or within the private folder in Split View, the page's path there is written into the log that the whole team shares. (split-view-49)
- **S3** While Orbit Identity and Orbit Sync are still loading, Split View treats a member's device as a maintainer's and protects nothing. (split-view-09)
- **S3** A member may move, rename or delete a folder that contains a protected folder or a folder of other owners, because Split View checks only the outer path. (split-view-10)
- **S3** Obsidian's own "Move file to…" and files dragged in from the system let a member put items into a protected folder from the file lists, and the menu item also at the vault root. (split-view-15)
- **S3** While Orbit Identity still reads the access rules, or does not know the account, Split View lets a member move, rename, create and delete in restricted folders. (split-view-31)
- **S3** Split View takes the list of maintainers from the device's own copy of `sync.json` before the list that Orbit Sync has verified, so a member who edits that file switches the protection off. (split-view-32)
- **S3** When `protection.json` is damaged or cannot be read, Split View opens every protected folder to all members. (split-view-36)
- **S4** The button "Add to .gitattributes" in Split View's settings also works on a member's device and changes a file that only maintainers may change. (split-view-33)

#### Wrong logic (11)

- **S2** Changing "Member root" or "Your name in the history" in Split View's settings is never saved and is gone after a restart. (split-view-02)
- **S2** In a vault without maintainers, Split View refuses a signed-in person every new, renamed, moved or deleted top-level folder. (split-view-08)
- **S2** For a member, a click on a link to a missing page in a named folder, or an agent's create with a path, makes the note inside the member's own folder instead of the named one. (split-view-14)
- **S2** When a member renames or drags a page or folder that a maintainer put into the other section, it falls back to its folder's section for the whole team without a word, because the rule stays on the old path. (split-view-41)
- **S3** Split View reads other devices' history only once per session: Undo of a colleague's move is refused after the folder was renamed, or, with clocks minutes apart, puts the file into the wrong folder. (split-view-13)
- **S3** Split View's hidden-item settings follow a folder when it is renamed, but not when it is dragged, moved, archived or brought back with Undo. (split-view-18)
- **S3** The "To review" number and list in Split View leave out pages in the Agent section and of hidden file types, so the number is lower than the Board's. (split-view-20)
- **S3** After a member renames or drags a folder, its section rule stays on the old path when one of its pages was also deleted or moved out, or consists mostly of relative links. (split-view-43)
- **S4** When Orbit Sync loads an update during a long drop of many items, the drop stops in the middle and the remaining items stay where they were. (split-view-23)
- **S4** When Obsidian starts with another sidebar tab in front of Files and no Agent pane, Split View does not take over the file list: sorting, hidden file types and creation checks stay off until a reload. (split-view-26)
- **S4** A new note made from the Agent pane in a people's folder that also holds agent files disappears into another pane for a maintainer; a member is refused although Identity allows the note. (split-view-44)

#### Error handling (2)

- **S2** One unreadable line in any device's history file turns off Undo and Restore in Split View on every device for up to three months. (split-view-05)
- **S3** When `data.json` cannot be read completely for a moment, all Split View settings fall back to the defaults, and the next save writes the defaults over the team's settings. (split-view-29)

#### Compatibility (1)

- **S4** The update to dev.20 renames two device settings of Split View without reading the old ones: every device forgets the folder chosen in each pane and the choice to turn the split off. (split-view-25)

#### Interface (2)

- **S2** On Obsidian 1.16.2 every pane of Split View shows Obsidian's own toolbar as an extra row; folded panes are 76 px high instead of 36, and heights shift by 40 px on folding and after every start. (split-view-47)
- **S4** On a member's device some refusals in Split View are silent or lose text: a refused draft of the rules is discarded, and some refused drops give no reason. (split-view-24)

### Orbit Cards (23)

#### Lost or changed content (5)

- **S1** Switching, resizing and refreshing cards also works on links in code blocks, formulas and properties: it rewrites the example there or counts it as a card. (cards-build-06)
- **S1** When a link text ends with a bar and a number, as in `Report|2026`, **Default width** or switching the card off and on takes the number for a width and can delete it from the text. (cards-build-07)
- **S1** Cards takes a line of four spaces and three backticks inside a code block for its end, so **Show as link** or a new width can change the example link in the block instead of the card. (cards-build-36)
- **S1** **Show as link** deletes the title that a colleague has just given the link, and switching an ordinary web link to a card and back deletes its title too. (cards-build-40)
- **S3** Web cards lose title and summary when the page title contains `<body>` or the page is in UTF-16, and a page in an unknown compression is kept as an empty card for 7 days. (cards-build-10)

#### Permissions (3)

- **S1** Orbit Cards saves titles from private GitHub repositories on the device without separating accounts, and still shows them after a member disconnects or another account signs in. (cards-build-01)
- **S1** While Orbit Cards is still finding out at start-up whether the vault belongs to a team, it allows every edit, and it looks for the team's files in the wrong places. (cards-build-02)
- **S1** After a disconnect or a change of member, a GitHub card still shows the title of a private item that only the previous member may see. (projects-27)

#### Wrong logic (13)

- **S2** **Refresh cards in this note** keeps showing the old card as valid when the page behind it no longer exists (404 or 410). (cards-build-09)
- **S2** After a member turns on **Offline mode**, cards that were already waiting in the queue still send new requests to the web. (cards-build-38)
- **S2** When X answers with the text only, **Refresh cards in this note** replaces a complete saved post, with its pictures and counts, by the bare text. (cards-build-41)
- **S2** After you change only the part of a GitHub or web address behind the #, the card in Live Preview still opens the old address and refuses to be resized or shown as a link. (cards-build-42)
- **S2** With Orbit Projects connected, a GitHub card can show old content for days, because its age is never checked. (projects-43)
- **S2** When a refresh has shown that a GitHub item no longer exists, its card shows the old title again as soon as the note is reopened. (projects-94)
- **S3** A GitHub card that could not load while GitHub was unreachable keeps showing the error after the connection is back, until you click Retry or open the note again. (cards-build-30)
- **S3** When the computer's clock is set back by an hour after a card failed to load, Orbit Cards shows the error for that hour too before it tries again. (cards-build-44)
- **S3** With **Offline mode** on, a saved X post still loads the author's picture, the photos and the video from X. (cards-build-45)
- **S3** **Show as link** or a new width on a card in a comment or a task description changes the same link in the page and leaves the card in the comment or description as it was. (cards-build-46)
- **S3** When the same GitHub card is shown in two places, refreshing one leaves the old content in the other. (projects-45)
- **S4** In a note that starts with an invisible byte order mark and holds the same card twice, Reading view always refuses to resize either card or show it as a link. (cards-build-47)
- **S4** A card with a width of its own is drawn at the default width in a callout in Live Preview and in an embedded note in Reading view, and dragging it there is refused. (cards-build-48)

#### Compatibility (1)

- **S3** Once Orbit Projects is connected, GitHub cards no longer load for addresses that begin with `www.` or `http:` or end in `.git`. (projects-44)

#### Leaks (1)

- **S3** When Orbit Cards is turned off while a card is being resized or a page is loading, it still changes the note and finishes the request; after its settings were unreadable once, it never saves them again. (cards-build-20)

### Diagrams (4)

#### Lost or changed content (1)

- **S2** A folder map breaks when a folder name contains `%%` or ends with a backslash; after a failed update it does not try again, and a failed redraw removes the map that was still good. (cards-build-12)

#### Race conditions (1)

- **S3** When a note is closed while its diagrams are still being drawn, Diagrams goes on drawing them in the background, and heatmaps keep watching the size of blocks that are gone. (cards-build-11)

#### Wrong logic (1)

- **S3** **Copy image** squeezes an SVG picture into a thin strip when the file states a line width such as `stroke-width` before the picture's width, or no picture width at all. (ui-kit-06)

#### Leaks (1)

- **S3** Diagrams can swap the titles of two heatmaps with the same data, undo quick changes of its settings, reuse a diagram drawn with other options, and keep its large view open after it is turned off. (cards-build-21)

### Suite (32)

#### Race conditions (1)

- **S3** When you switch to another Obsidian window while something loads, the end of the loading can cancel a timer of that other window, and a false message can say that loading took too long. (ui-kit-05)

#### Undo, interruption and recovery (5)

- **S1** When an update fails and an old plugin file cannot be put back either, the installers say nothing about it and delete the backup, so the old file is lost for good. (cards-build-04)
- **S1** When the backup of a plugin fails halfway, for example because the disk is full, the one-step installers delete old plugin files that they had not touched yet. (cards-build-05)
- **S2** When one plugin cannot be installed, the Team edition's installer from the source stops halfway and leaves some plugins new, the others old and the list of enabled plugins unchanged. (cards-build-03)
- **S2** When the one-step uninstaller cannot delete one file, all Orbit plugins are already disabled and only some of them removed, and nothing is put back. (cards-build-24)
- **S3** Closing the terminal window during a one-step installation on macOS or Linux can leave old and new plugins mixed without a message, because a second stop signal ends the restore before it begins. (cards-build-35)

#### Permissions (2)

- **S3** When a code block begins on the same line as its list marker, pictures from the web and HTML in the rest of the text are no longer filtered. (projects-83)
- **S3** A stray backtick in a list item, heading or quote lets a picture from the web in the next one past the filter. (projects-100)

#### Wrong logic (8)

- **S2** Pictures from the web get past the filter when their caption holds brackets, their address holds parentheses, or their link is defined inside a list. (projects-56)
- **S2** After a Board, inbox or project tab is dragged from its own window back into the main window, its lists show only the first rows, removed rows stay visible, and it stops refreshing. (ui-kit-03)
- **S2** A page moved outside Obsidian can count as deleted on devices that were online and as moved on a device that pulls later, so its comments, decisions and task links differ between them. (workspace-10)
- **S3** After you uninstall one edition as the installer asks, the installer of the other edition still refuses the vault, because the settings that were kept make the first edition look installed. (cards-build-26)
- **S3** A double-click on the installer that comes with a Team development build ends without finding a release, because it looks only for full releases and a double-click cannot add `--pre`. (cards-build-49)
- **S3** The Team edition's installer from the source installs beside the Personal edition without a warning, and with `--replace` it overwrites the plugins that both editions share. (cards-build-50)
- **S3** When the team's shared records move to their new folder, only one Orbit plugin notices; the others keep working with what they read from the old one until a restart. (journal-13)
- **S3** Code examples that are indented at the start of a text or stand in a quote are changed when Orbit displays the text. (projects-57)

#### Error handling (9)

- **S1** If `store.json` cannot be read once at the start, the device goes back to the old folder: it shows none of the team's records, and its votes and comments reach nobody. (journal-18)
- **S2** One error in an Orbit view while the Obsidian window is hidden stops the shared start-up queue until Obsidian restarts, so Orbit Sync may not start at all. (ui-kit-02)
- **S3** Across the suite, 57 refusals of 34 agent requests carry a wrong code, almost always `FAILED`, so an agent believes that something may have been written although nothing was. (identity-52)
- **S3** An error report that could not be saved is not tried again until another one is reported, and reports made while a plugin unloads can be lost. (journal-14)
- **S3** When one Orbit feature fails while Obsidian renders a section of a note, the rest of that section is not processed, its embeds stay empty, and diagnostics record nothing. (ui-kit-01)
- **S3** When saving takes longer than 15 seconds, a dialog or member picker reports a failure although it is still running, shows an internal English message and lets you start it a second time. (ui-kit-04)
- **S3** When a part of a view cannot be loaded, a repeated save fails or a reply cannot be sent, the member sees the raw system message, possibly with a local path, and diagnostics record nothing. (ui-kit-13)
- **S3** When a choice in a list or member picker cannot be saved, for example a task linked to a decision, the member sees the raw system message with the local path, and diagnostics record nothing. (ui-kit-17)
- **S4** While the shared records cannot be read or written, every scan adds a warning to the shared diagnostics log: 37 within two minutes on one device. (workspace-17)

#### Compatibility (5)

- **S2** The one-step installers cannot install the Personal edition from its release, which is a single archive, and uninstalling that edition also removes Orbit Projects and Orbit Cards that were installed separately. (cards-build-13)
- **S2** On a Mac, the install script from the source crashes without extra options and the one-step installer fails without Python; a vault that Obsidian lists twice can be changed while it is open. (cards-build-14)
- **S2** The Windows installer builds a wrong path for a vault at the root of a drive, does not notice that a vault opened through a folder link is open, and can fail to save the plugin list on drives without NTFS. (cards-build-15)
- **S2** On Windows, the one-step installer never finds the latest release, because Windows PowerShell 5.1 hands it the whole list of releases as a single one. (cards-build-33)
- **S3** The Windows installer refuses every vault in a OneDrive folder, because it takes the mark that OneDrive puts on its files for a link. (cards-build-34)

#### Code structure (2)

- **S3** The install scripts of the ten plugins behave differently: six copy files with no way back after an error, four refuse relative vault paths, and the one of Orbit Board refuses an update without `--replace`. (cards-build-22)
- **S4** Five parts of the suite judge in five different ways whether a line is code, a formula or a comment, and none of them fully agrees with Obsidian. (workspace-21)

## Repaired before anybody had them (223)

### Orbit Sync (90)

#### Lost or changed content (10)

- **S1** In a note with a numbered list, Orbit Sync does not recognise that a text still lacks a colleague's pulled change, and takes that change back without a word. (sync-access-23)
- **S1** When a member's own file makes way for one of the team's and Obsidian quits just before it is saved as a conflict copy, the member's file is lost for good. (sync-engine-79)
- **S1** When a member moves or deletes a page offline and the team has since begun a new page under its name, the move or deletion hits the new page: it replaces the old one, or a colleague's edit of it is put aside. (sync-engine-84)
- **S2** In a vault without a usable Git folder, an open note can no longer be saved once another program has changed the passage that is being typed in. (sync-access-27)
- **S2** When a merge of a team file does not count, for example because its author is no longer a maintainer, only one of the joined versions is put back, and settings already shared in the other disappear without a word. (sync-config-66)
- **S2** When two members rewrite the same paragraph, a change that only one of them made in the next paragraph disappears from the shared note and stands only on the conflict card. (sync-engine-62)
- **S2** What a member writes into a page that came back empty after a power cut leaves the page without a word as soon as a colleague changes it, and is then only in a hidden folder on the device. (sync-engine-65)
- **S2** When one sync cannot read a note whose change waits for the right to edit, its conflict card is lost: once the change may go out, it replaces the team's passage without a card. (sync-engine-80)
- **S3** After Keep both tasks separates two tasks with the same ID, what the owner wrote in his task on another device while offline goes into the colleague's task. (sync-engine-95)
- **S4** Taking the other version of a whole task in a conflict drops a blank line that was added to its description after the conflict. (workspace-36)

#### Race conditions (15)

- **S2** When a colleague renames or moves the page a member is typing in, the tab follows but the cursor jumps to the start, so the rest of the sentence lands at the top of the page. (sync-access-28)
- **S2** When a full disk cuts off a plugin's write while a member composes a word with an input method, and a canvas card shows the same note, the word is lost without a record. (sync-access-42)
- **S2** When Orbit Sync is about to put an approved plugin version back and has to wait for an installation, it overwrites the newer version that was just installed. (sync-config-37)
- **S3** When a member removes a line that Orbit is just writing into an open note, and closes the tab or opens another note in it before the write ends, the line comes back. (sync-access-35)
- **S3** When the index of moves cannot be read for a moment and a colleague's rename of a page is pulled, a member's waiting edit stays under the old name: the team gets the page twice. (sync-access-38)
- **S3** When a member composes with an input method or types on while a plugin or a save writes the note, and the tab closes or another write follows, the word just typed stands in the note twice. (sync-access-41)
- **S3** A line that a member typed and removed again at once comes back when the team's rename of the note is pulled at that moment. (sync-access-43)
- **S3** When a member removes a line that Orbit is still writing, then saves by hand, types on and closes the tab before the write ends, the line comes back. (sync-access-44)
- **S3** A line that a member removes in a tab opened right after a pull comes back when another tab of the note still holds that line unsaved. (sync-access-45)
- **S3** A removed line comes back when it stood only in another tab's unfinished save, or in a write that a full disk cut off, and the member closes the tab at once. (sync-access-48)
- **S3** On Obsidian 1.15.1, a maintainer who changes a setting less than a second before a pull arrives takes back, without a word, the setting that his other computer has just shared. (sync-config-76)
- **S3** When a colleague has renamed a note and this device saves words in it just before the pull replaces it, the words stay under the old name, and the team has the note twice. (sync-engine-47)
- **S3** An edit of the same length, such as a ticked box, that is saved in the very second in which Orbit Sync checks the note stays on the device if a pull follows, although the status says Synced. (sync-engine-49)
- **S3** When a member replaces a file with a folder of the same name while a pull is on its way, that place waits for good, and what is in the folder is neither synced nor listed. (sync-engine-51)
- **S3** When a sync begins just as Orbit Sync saves its own settings, the save fails without a word; for `appearance.json` the status wrongly says that the file changed during the save. (sync-engine-87)

#### Locks and waits without an end (4)

- **S1** On Windows, every sync of a device fails while a document that a pull has just brought is open in another program such as Word. (sync-engine-60)
- **S2** When a pull brings new appearance settings of the team, Obsidian can open and save nothing for a minute on every device whose member keeps an appearance of their own. (sync-engine-56)
- **S3** When a member deletes a note just typed in while Obsidian's save of it still waits, the tab hangs until Obsidian restarts and reads the disk without a pause. (sync-access-33)
- **S3** When a colleague has moved a task to another list and its old copy holds a code block that is still being written, Orbit Sync fails until the block is closed if text follows the task's new place. (workspace-40)

#### Undo, interruption and recovery (9)

- **S1** When dev.23 is taken back while a pulled file still waits on a device because another program has it open, the old Orbit Sync sends the old file, and a colleague's change is lost for everyone. (sync-config-62)
- **S1** On Windows, a page that the team deleted or moved comes back for everyone when another program, such as a virus scanner, blocks the removal of the old file once during the pull. (sync-engine-57)
- **S1** If Obsidian quits while a pull replaces a program file of Orbit Sync or the list of plugins, Orbit Sync or all plugins stay off on this device for good. (sync-engine-68)
- **S2** When somebody deletes a page that a colleague is editing, the page is kept, but its vote and tasks stay archived even after “Keep the file”, and only the member who deleted it is told. (lifecycle-100)
- **S3** A plugin installed by hand is moved out of its folder when Obsidian quits in the middle of the pull that brings a member's version of the same plugin. (sync-config-60)
- **S3** When the first shared settings file of a plugin cannot be filled at once, for example because a virus scanner holds it, an empty file goes to the team and the plugin's settings are never shared again. (sync-config-75)
- **S3** When Obsidian quits in the middle of a pull, one page can be missing at the next start: its tab is empty, and while sync is paused the page stays missing. (sync-engine-77)
- **S3** When Orbit Sync's damaged record of an unfinished pull cannot be replaced by its copy at once, it is forgotten, and the device sends the team's old text back to everyone. (sync-engine-83)
- **S3** When the owner renames a restricted page and Obsidian quits on a colleague's computer while the refused edit moves to the new name, the conflict card of that edit is lost. (sync-engine-98)

#### Permissions (3)

- **S1** In a team that signs, a value added to a team setting without a valid signature is refused but stays in the file, and goes out under the maintainer's signature with his next change of that setting. (sync-config-68)
- **S2** When a member joins two older versions of a team file in a merge by hand, the old state is in force again on every device, while the status says that the change was not applied. (sync-config-65)
- **S2** When somebody else committed all files of a vault and a maintainer then saves only `sync.json` again, as the guide says, members' private folders and protected pages go out to the team. (sync-config-67)

#### Wrong logic (41)

- **S1** When a member changes only the letter case of a page or folder while a colleague works there, the merge renames the colleague's page: its owner-only restriction can fall away, and comments are detached for good. (sync-engine-106)
- **S1** A page written anew under a name that Git has already marked as deleted, after `git mv`, `git rm` or a failed commit, never reaches the team, although the status says Synced. (sync-engine-111)
- **S2** When a colleague adds words to a task and to the one above it, a member's cursor at the end of the lower task jumps in front of its words, and the next letters land there. (sync-access-39)
- **S2** A word that two tabs of a note showed is lost without a record when no tab holds the full current text, for example when a section card is typed in while another program locks the file. (sync-access-49)
- **S2** A plugin that already runs on a device is moved out of its folder when a member commits its files to the vault, and it no longer runs after a restart. (sync-config-48)
- **S2** A member who commits the files of her own plugin on the command line and then runs `git pull --rebase` finds the plugin moved out of its folder; it no longer runs after a restart. (sync-config-57)
- **S2** Bringing back a page with more than 20 discussions or votes does not bring them back for the team: Orbit Sync holds the change as a loss, and its first button hides them again on this device too. (sync-engine-26)
- **S2** When a member settles 21 conflict cards before the next sync, they are gone on this device but stay open for the rest of the team. (sync-engine-31)
- **S2** A rename that changes only capital letters in the name of a page or folder does not arrive on other Macs and Windows computers: they keep showing the old name. (sync-engine-46)
- **S2** A page that a colleague renames and edits within a few seconds is split in two for the whole team when another member edits it at the same time: each page has only one of the two edits. (sync-engine-69)
- **S2** A page renamed in Explorer or Finder is missing for the team for two minutes or longer when another program keeps the new file from being read at the moment of the commit. (sync-engine-73)
- **S2** When the last step of a pull is refused and a member deletes the end of a pulled page before the next try, the deleted text comes back without a word. (sync-engine-76)
- **S2** A date that only one member changed in a task goes back to the old one when the same old date now stands in a line that both members changed. (sync-engine-99)
- **S3** When Orbit rewrites the saved place of a comment and removes it within a minute, Orbit Sync takes this for a loss and asks, although Orbit itself removed it. (journal-36)
- **S3** A page that a member moves out of Orbit's shared folder, or renames there and goes on writing in, is reported as missing, and the team has it twice until somebody decides. (journal-37)
- **S3** “Keep the file” brings nothing back and says nothing when the member who deleted the page has made a new page of the same name: the vote and the task of the kept page stay archived. (lifecycle-111)
- **S3** The conflict card of a deleted file no longer finds it after a rename when another page has its old name and the deletion was committed in the second in which the card arose. (lifecycle-112)
- **S3** A canvas card that shows one section of a note keeps the old text when the same note was also typed in elsewhere, until the note changes again. (sync-access-24)
- **S3** When a member removes a line in one tab that was just changed in another tab of the same note, another word typed before stands twice, and a needless conflict is recorded. (sync-access-46)
- **S3** The notice about one comment that could not be saved keeps all Orbit updates and plugin reloads away from that computer until somebody closes it. (sync-config-39)
- **S3** A device that missed a release and also receives newer, not yet released plugin files puts the released version on the disk, but goes on running the older one until Obsidian restarts. (sync-config-45)
- **S3** A member's change that a maintainer has approved while merging is refused again on every device when a change from his other device is merged afterwards. (sync-config-49)
- **S3** When the first `sync.json` was committed by somebody who is not on its list, members' new top-level folders are never shared after the update to dev.23, not even after a maintainer saves the list again. (sync-config-55)
- **S3** When two maintainers have taken each other off the list, saving `sync.json` as the message asks does not settle it if the file already holds the right list. (sync-config-59)
- **S3** While a maintainer's change of a setting waits to be sent, every pull in which a colleague changes the same setting adds another conflict card, and a card can name the wrong person. (sync-config-70)
- **S3** When Orbit Sync is turned off and on, or its settings change, while Git cannot sign, the status goes on saying so after the signing key works again. (sync-config-73)
- **S3** When an agent takes back more than 20 single deletions of comments or decisions at once, the items stay deleted for the team, and Restore the files hides them again here too. (sync-engine-35)
- **S3** When two members tick the same task and change the task above it differently, that upper task stands there twice or comes back after its deletion, without a conflict card. (sync-engine-42)
- **S3** A submodule added with `git submodule add` is not synced, and nothing says so: the team gets only `.gitmodules`. (sync-engine-50)
- **S3** When Orbit itself removes the only record in one of its folders, as when the team's one published page is published again, Orbit Sync asks as after a loss, and its recommended button brings the old record back. (sync-engine-55)
- **S3** When several renames in one commit use the same name twice, another device's edit goes to the page that had this name in between instead of the page in which it was made. (sync-engine-66)
- **S3** While a renamed page waits because its new name cannot be synced, a new page that the member begins under the old name and later deletes stays with the team and is listed as renamed. (sync-engine-72)
- **S3** When two members each begin a new page under the same old name and a third writes in the first of them, the third's text is put beside the page with the claim that the page was deleted. (sync-engine-81)
- **S3** When one member replaces a page with a new one of the same name while another, offline, changes only the letter case of the old name in two steps, the second member's device stops syncing. (sync-engine-82)
- **S3** When Obsidian quits while a pull copies a file into a synced folder on another disk, the half-finished temporary copy stays there and goes to the whole team as a new file. (sync-engine-86)
- **S3** On Mac and Windows, a page whose name once changed only in letter case is split in two when it is later renamed and edited at once while a colleague edits it too. (sync-engine-89)
- **S3** When a page that came back empty after a power cut waits for a decision, and the member renames it and begins a new page under the old name, the new page replaces the team's text without a question. (sync-engine-97)
- **S3** When one member deletes a list item and moves its sub-item one level up while another edits that sub-item, the merged note shows the sub-item below an unrelated item. (sync-engine-100)
- **S3** When a page takes the old name of a page that waits because of its new name, and is then renamed again or deleted, the name it had at first stays with the team until the waiting page can sync. (sync-engine-113)
- **S3** When a task has one conflict about its due date and one about its emptied description, settling the date first makes the other version of the description impossible to choose. (workspace-41)
- **S4** A pane whose last save failed counts as an empty pane of the note that it is just opening, before that note's text has been read. (sync-access-37)

#### Error handling (5)

- **S1** One pulled file that a virus scanner removes or another program is reading stops the whole sync of a device: nothing goes out and nothing comes in, at worst for as long as the team has the file. (sync-engine-74)
- **S2** After one failed read of `device.json` at the start, sync stays off for the whole session; when a power cut has damaged the file, no switch in the settings turns sync on again. (sync-access-22)
- **S3** When one read of the file fails while a canvas card is saved, the words typed in the card stay out of the note: nothing tries again, and the status says synced. (sync-access-25)
- **S3** When Orbit Sync cannot read its record of held files during the whole start, it never makes up for the check of the running plugins, so a forged plugin runs on after its files were taken back. (sync-config-51)
- **S3** When Orbit Sync's own record of an unfinished pull is damaged, the device commits nothing until somebody repairs it by hand, and simply deleting it can send old versions back to the team. (sync-engine-48)

#### Compatibility (1)

- **S2** On Windows, when a synced folder is a junction to another drive, pages that the team deleted there come back for everyone, and the team's changes in it never arrive. (sync-engine-75)

#### Interface (2)

- **S3** A plugin that needed more than 30 seconds to answer once is reported as not responding until Obsidian restarts, although it works again. (sync-config-40)
- **S3** After a restart the status gives a wrong reason for a refused change: it names neither two contradicting lists of maintainers nor a missing signature. (sync-config-58)

### Orbit Identity (57)

#### Race conditions (4)

- **S3** When Git fails at the moment in which a restricted page is renamed outside Obsidian, the page is judged without its restriction, and other members' changes to it are published. (identity-34)
- **S3** `document.update` tells an agent the revision of a page's permission but refuses to take it back, so an agent can overwrite a permission that it has never seen. (identity-35)
- **S3** If the account's saved states are reloaded while the reminders load for the first time, reminders that were already acknowledged come back until the member acts or restarts. (journal-30)
- **S4** After a switch of the Git account, a permission or a rename that was still waiting to be saved is recorded in the next member's name. (identity-37)

#### Locks and waits without an end (1)

- **S3** **Keep both tasks** fails every time when the note already holds a task with the new ID, and the note stays locked. (workspace-57)

#### Undo, interruption and recovery (7)

- **S2** When an agent has rewritten an approved page and the new request for its review breaks off halfway, the unread page counts as approved on every device. (lifecycle-70)
- **S2** When an agent has rewritten an approved page and a reviewer's verdict on it breaks off halfway, even a request for changes leaves the page approved on every device. (lifecycle-87)
- **S2** A task or decision that belongs to two archived pages stays archived when the page archived first is restored, as long as the other page is still in the archive. (lifecycle-90)
- **S3** An unfinished restore brings a decision back although its page has been archived again in the meantime. (lifecycle-48)
- **S3** When the ballot of a newly named reviewer cannot be written, an earlier request for changes by somebody else disappears from the page. (lifecycle-56)
- **S3** When the clock steps back or two steps fall into the same millisecond, an unfinished restore gives the decision to a later, unrelated page of the same name. (lifecycle-58)
- **S3** A page dragged out of the archive stays without its attachments and decisions when a task it shares with another page was meanwhile archived again with that page. (lifecycle-97)

#### Permissions (16)

- **S1** When a restricted page takes the name of a page renamed a moment ago, the restriction moves to the renamed page once Orbit Sync commits: everybody may edit the restricted page, and the other is locked. (lifecycle-103)
- **S2** When a maintainer hands the role on, every restriction that they set on other members' pages is lost at once, and so are the owners' restrictions on pages that they handed over. (identity-47)
- **S2** When the shared store moves, the mark that the move is done is published while another member's page settings are still in the old folder, and their restricted pages open to everybody. (identity-49)
- **S2** When a colleague renames a page and another member then deletes it under its old name, the page lives on without its permission and priority: everyone may edit it, and nobody is told. (lifecycle-69)
- **S2** The name that a page gets in the private folder goes to the whole team with the page settings. (lifecycle-116)
- **S2** When a deleted page is put back after another page had used its name and was renamed, its restriction applies to that other page, and the page that came back is open to everyone. (workspace-46)
- **S3** When a restricted page was deleted outside Obsidian and its owner later creates and renames a page of the same name, the old restriction lands on the renamed page. (identity-29)
- **S3** On a device without Orbit Sync, one typing error in `sync.json` keeps other people's pages read-only for good, even with editing rules off, and nothing says why. (identity-31)
- **S3** A record that somebody else writes in the owner's name into the old store folder is published and opens a restricted page for everyone's commits. (identity-33)
- **S3** By claiming in their own records file to have owned a page, a member can open a page that an earlier owner had restricted. (identity-39)
- **S3** A page whose properties Obsidian cannot read, for example because one stands there twice, is open to everybody in the interface although its owner restricted it. (identity-45)
- **S3** When the owner hands over a page that a maintainer had limited, its assignee loses it without a word, and the new owner's next save deletes the assignment for good. (identity-48)
- **S3** A restricted page that was renamed outside Obsidian, for example with `git mv`, opens to everyone when somebody deletes it under its old name before the rename reaches them. (identity-50)
- **S3** When a page without comments, votes, tasks or pictures is deleted, its permission and priority stay behind, and the next page of that name is restricted although nobody set it. (lifecycle-52)
- **S3** When nothing is committed for more than six days, a restricted page that took over a name loses its restriction to the page before it, if that page has meanwhile been moved once more. (lifecycle-115)
- **S3** When a colleague had renamed a restricted page and its owner had named it back, a new page made right after its deletion gets its restriction on every device. (lifecycle-117)

#### Wrong logic (16)

- **S3** When a rule changes while a maintainer is choosing people in **Owners and permissions**, the dialog does not show the chosen people but saves them all the same. (identity-56)
- **S3** A page restore that cannot be finished pauses Orbit Sync at every new, renamed or deleted note. (lifecycle-47)
- **S3** A page restore stays open for good when the archived picture was deleted from the archive or put back by hand, and “Try again” does not help. (lifecycle-49)
- **S3** An approved page that is renamed and replaced by a new page within one commit loses its approval on every other device. (lifecycle-55)
- **S3** Deleting a selection fails as a whole when it holds a page and then its folder, or a live page and an archived one. (lifecycle-66)
- **S3** A verdict given right after a start on a renamed page whose old name another page has starts a second decision: the requester hears nothing, and under folder rules Orbit Sync holds the page. (lifecycle-71)
- **S3** An approved page that was deleted by mistake loses its approval when a colleague puts it back unchanged, or its author does so more than an hour later. (lifecycle-72)
- **S3** When one commit holds the rename of an approved page and a copy of it at the old name, the unread copy counts as approved and the original does not. (lifecycle-73)
- **S3** When the requester's clock is ahead and the approved page is renamed within that difference, a copy at the old name takes over the approval. (lifecycle-75)
- **S3** A waiting review is cut off when its page is deleted and rewritten under another name, or when only an older copy still carries its line: the requester hears nothing, and a request for changes is lost. (lifecycle-80)
- **S3** After one page was renamed twice before a commit, an approved page that then takes the name in between shows as not reviewed on that device until a restart. (lifecycle-88)
- **S3** An approved page loses its approval when one commit holds a small edit of it and a copy of it. (lifecycle-92)
- **S3** A new page at a place whose earlier page was restored once and deleted later brings back the decisions and tasks of the deleted page. (lifecycle-98)
- **S3** When Obsidian finishes reading the links while the delete or archive dialog is open, the confirmed operation is refused with a wrong reason. (lifecycle-101)
- **S3** Archiving or deleting a page leaves out its task when the page now has a name that belonged to another page when the task was made, until the link in the task is rewritten. (lifecycle-109)
- **S3** Archiving or deleting a page leaves out its task once the owner's device has written the page's new name into the task, when another page had that name while the task was made. (lifecycle-113)

#### Error handling (5)

- **S3** The dialog for priority and permission shows the internal error `refuse is not defined` while the permissions are still loading. (identity-27)
- **S3** When an agent changes a page and its permission in one `document.update` and the page cannot be written, the answer is an error although the permission has already changed. (identity-36)
- **S3** `document.create` and `document.update` with a missing path or one outside the vault answer `NOT_READY` and ask for a Git email, instead of `INVALID_ARGUMENT`. (identity-53)
- **S3** When the shared page record cannot be written twice in a row, a deletion stops halfway: the page is gone, but its decision, comments and picture stay until a later file change or a restart. (lifecycle-60)
- **S3** A restore that Orbit refused because its record could not be written is carried out by itself a minute later and reaches the team. (lifecycle-82)

#### Performance (1)

- **S3** For every new or renamed file Orbit evaluates all archive and deletion records again, so a pull or a folder rename freezes Obsidian longer with every record. (lifecycle-83)

#### Interface (7)

- **S3** In the Chinese interface, the reason why a task note is locked after a mention was converted twice is shown in English and names the button by its English label. (workspace-56)
- **S3** When a page's properties cannot be read, Orbit shows a wrong reason if the damaged line or the file name contains a word such as `JSON`, `duplicate` or `delimiter`. (workspace-58)
- **S4** When two new notes stay without properties, the status names only the last one, and the next new note clears even that message. (identity-46)
- **S4** After a partial restore the notice repeats the same sentence up to three times. (lifecycle-50)
- **S4** Restoring an older archive from its menu can announce first that its contents stayed in the archive and then that everything came back. (lifecycle-51)
- **S4** After a deletion, the restore dialog says “0 page(s) come back” and does not name the pages that are still missing. (lifecycle-67)
- **S4** While the update to 0.1.0-dev.23 is half done, the status bar says “Orbit · Needs attention” although nothing is wrong, until the next change or a restart. (lifecycle-86)

### Orbit Board (14)

#### Lost or changed content (2)

- **S3** Undo for a closed “Convert to task” dialog loses the text when the dialog was opened again first, and a mention converted after Undo stays unread. (board-32)
- **S3** Closing a separate window with the Board shows the Undo for unsaved vote text inside that closing window, so the text is lost and updates of Orbit Decisions wait until Obsidian restarts. (decisions-54)

#### Race conditions (1)

- **S3** An open Board can go on listing a vote as running after a start, although Orbit Decisions has already found that its page was deleted. (decisions-48)

#### Wrong logic (10)

- **S3** When a decision proposed from a mention is closed by mistake, brought back with Undo and then created, the mention stays unread. (decisions-46)
- **S3** Replacing a task's link to a renamed page by the page that has its old name now, in one save, puts the link to the renamed page back without a word. (lifecycle-89)
- **S3** After a page was renamed and named back before a commit, tasks on that device lose their link to it when a colleague renames it later, until a restart. (lifecycle-95)
- **S3** After a page was renamed and named back, tasks on that device lose their link to it when the member's other computer gives it exactly the name it had in between, until a restart. (lifecycle-99)
- **S3** A task made within ten minutes after its page took a used name never follows this page: after the next rename it points to a page that does not exist, and later to the wrong one. (lifecycle-105)
- **S3** Orbit no longer reads an ID that an earlier version wrote when a line with only a comment starts the quote, separates two quotes or ends the paragraph, so comments and links are lost. (workspace-43)
- **S3** When a pull begins or Git fails while a task's dialog is open, a change of its linked documents is refused as changed elsewhere, although nobody else changed them. (workspace-45)
- **S3** When a callout or to-do is indented by four columns or more and its text begins with a code block, Orbit writes its ID into the first line of the code. (workspace-48)
- **S4** While an assignee waits for the new owner of a handed-over page to confirm them, a to-do of that page is on their list, but its discussion does not count as theirs. (identity-57)
- **S4** When a note is replaced by another file of the same size and modification time while Obsidian is closed, Orbit does not notice and goes on showing the old tasks. (workspace-54)

#### Performance (1)

- **S3** Recording a bulk change reads the same history file once for every task in it: 1,000 times for 1,000 tasks. (journal-32)

### Orbit Decisions (9)

#### Lost or changed content (1)

- **S3** An unsent “Other” answer vanishes without an Undo when the owner switches “Other” off and on again and the voter has ticked another option in between. (decisions-55)

#### Race conditions (1)

- **S3** While a sync is renaming one page of a vote, the vote shows as archived because of another of its pages that was deleted earlier. (decisions-59)

#### Wrong logic (6)

- **S3** A vote stays open and keeps reminding after its page is deleted, because a second place that no longer exists still counts, such as a copy that was deleted before its first commit. (decisions-31)
- **S3** When the account changes while a vote with an unsent draft is open, Undo after closing works only for the account that closed the vote and not for the author of the draft. (decisions-47)
- **S3** After the upgrade from 0.1.0-dev.22, a vote block that was commented out in a deleted draft can still freeze the vote, but only on the upgraded device. (decisions-50)
- **S3** When saving a vote fails while the account is unknown or the vote moves to another window, Cancel and Escape do nothing in the edit form and the context editor. (decisions-53)
- **S3** When the owner switches “Other” off and on again, a written answer that the voter had already unticked is ticked again, and the voter's next tick is not saved by itself. (decisions-56)
- **S3** When a decision links a renamed page and the new page at its old name, the new page drops out if the older one is renamed again before Orbit Sync commits the link. (lifecycle-96)

#### Interface (1)

- **S4** After a change of reviewers, the decision of a review shows a technical tag with round and time in its context. (lifecycle-57)

### Orbit Comments (11)

#### Lost or changed content (2)

- **S3** After a page is restricted, a comment stays at a range that no longer counts, and a device that starts with old or unread rights deletes the only valid range choice. (comments-data-41)
- **S3** When the device's storage is full and another account signs in, that person sees the previous member's unsent reply and can send it. (comments-ui-23)

#### Wrong logic (7)

- **S2** When a merge puts a page aside as a conflict copy because another page has its name, its comments do not go along: they stand detached on the other page, for everybody and for good. (sync-engine-108)
- **S3** Restricting who may edit a page also closes its discussion: a reviewer can request changes but not say which, and only the owner and maintainers can answer. (comments-data-44)
- **S3** After the renames of two members are merged, one device can say for good that a commented passage was replaced, although it stands untouched on the page. (comments-data-50)
- **S3** A comment can no longer be sent when its page gets a document ID while the comment is being written. (comments-ui-24)
- **S3** An unsent comment can land on another page when its own page was moved and later deleted, and the other page then took its last name. (comments-ui-25)
- **S3** When two members give new pages the same name at the same time and one renames his, the other's comments and decisions move to the renamed page. (lifecycle-84)
- **S3** When a page that a merge brought back is deleted later, the device that had deleted it first does not see the deletion until a restart: its discussion asks to be attached again and its vote stays open there. (lifecycle-102)

#### Error handling (1)

- **S3** A comment request of an agent that is refused as outdated, not allowed or ambiguous answers `FAILED`, “result unknown”, instead of `CONFLICT`, `FORBIDDEN` or `NOT_FOUND`. (comments-data-48)

#### Performance (1)

- **S2** When a note of only 250 to 500 lines is heavily rewritten, following its comments can hold Obsidian up noticeably in a single step. (comments-data-45)

### Orbit Notify (16)

#### Race conditions (1)

- **S3** When a member reads an earlier and a later version of one edit on two devices before they sync, the edit comes back as unread on both, with a banner. (notify-core-40)

#### Wrong logic (11)

- **S2** After a page is archived with its tasks, the members of these tasks keep the to-dos, and every action on them is refused because the page is archived. (notify-core-50)
- **S3** The to-do of a running vote no longer shows its closing time, its state and the number of votes while one ballot cannot be read on this device. (notify-core-42)
- **S3** Before Orbit knows the renamed pages after a start, a new edit of such a page gets a second item, and an unread edit is still absorbed by the next page of the old name. (notify-core-49)
- **S3** A review that the reader has opened is unread again, with another banner, when its page takes the name of an earlier page whose review was opened too. (notify-core-51)
- **S3** When the page names cannot be read for more than ten minutes after a start, an unread item whose last edit goes on splits in two and counts the same line twice. (notify-core-52)
- **S3** From the second round on, a review that was opened, archived or put off is unread again with a banner when its page takes a name that another page had before. (notify-core-55)
- **S3** When a renamed page is deleted in the same commit in which another page takes its old name, a mention already read in that other page is unread again, under the wrong name. (notify-core-57)
- **S3** When the page names cannot be read for more than ten minutes after a start, an unread item that began before the page was renamed loses its older lines as its last edit goes on. (notify-core-58)
- **S3** **Complete**, **Submit for acceptance** and **Set due date** in the inbox are refused when anything else in the task's note changes while they wait to be saved. (notify-view-27)
- **S4** On the day of the update, a mention already read rings once more if its author is still writing in the page and another page had the page's name before. (notify-core-59)
- **S4** After one visit with a clock that runs ahead, **Mark all as seen** in **Team activity** does nothing on any device of the member until the real time has caught up. (notify-view-39)

#### Error handling (2)

- **S3** When a note's properties cannot be read, a refused reply or **Resolve** from the inbox only says that it did not work, not which note to repair. (notify-view-35)
- **S4** When a note changes again while a checkbox task in it is being completed, the member reads an instruction that is meant for programs, not for people. (notify-view-32)

#### Interface (2)

- **S3** While the date picker of an inbox card is open, a click on the card itself neither closes it nor saves the date that was typed. (notify-view-30)
- **S4** After a change of the account, the reason why an action on the former member's card was refused also appears on the next member's card of the same comment or mention. (notify-view-31)

### Orbit Projects (13)

#### Race conditions (1)

- **S3** When a sync takes more than about half a second to write its files, Orbit Projects can keep the old project list until `projects.json` changes again or Obsidian restarts. (projects-109)

#### Wrong logic (8)

- **S2** When a sync changes a page that is open in Reading view, it cannot be published, and Orbit asks the member to save text that is already saved. (projects-103)
- **S3** Right after a start, before the renames and deletions are read, the check before publishing accepts an unread copy as approved when its original was deleted. (lifecycle-54)
- **S3** When Git cannot be read at that moment, the check before publishing relies on outdated renames and accepts an unread copy as approved. (lifecycle-74)
- **S3** When few GitHub requests are left, a pull request that the member has just closed or merged in Orbit still shows as open. (projects-86)
- **S3** When the project bindings cannot be read for a moment, for example during a sync, the open issue or pull request closes although nothing has changed. (projects-92)
- **S3** When a published page is deleted and put back, the publish dialog treats it as never published until the next commit is read, and opens a second pull request. (projects-108)
- **S4** When the computer's clock is set back during an outage, background requests to GitHub stop for as long as the clock was set back. (projects-89)
- **S4** When a member deletes a task just created for an item, "Create a task" says for up to a minute that the task already exists. (projects-93)

#### Error handling (1)

- **S3** After a start without a connection, Orbit Projects goes on saying "Offline" although GitHub has answered and refused the login. (projects-84)

#### Performance (1)

- **S4** When the token may not read reactions and review comments, every background check of an open pull request asks for them again in vain. (projects-87)

#### Interface (2)

- **S4** Publishing an approved page that a merge kept after a deletion is always refused with the advice to wait for Orbit Identity, although only a new review helps. (lifecycle-76)
- **S4** When a pull request is opened for the first time and its reviews fail to load, the message speaks of an earlier successful load and does not say that reviews are missing. (projects-88)

### Orbit Split View (3)

#### Undo, interruption and recovery (1)

- **S3** Undo of a batch move that a quit interrupted and Split View recovered leaves a relative link in the note as the move rewrote it, not as it was before. (split-view-40)

#### Wrong logic (2)

- **S3** While Identity still reads its index of moves, a pull without any rename tells the maintainer that a rename could not be verified, and the next drop, Undo or Restore waits up to 5 s. (split-view-42)
- **S3** When a member dissolves a folder with an Agent rule and puts one of its pages into a new folder, one pull can move the rule there: the new pages in it leave the Human section for the whole team. (split-view-46)

### Orbit Cards (3)

#### Wrong logic (3)

- **S3** GitHub cards on a canvas, in a hover preview or in a comment turn into plain addresses that cannot be clicked when Orbit Sync updates Orbit Cards, or when a detection setting changes while they are out of view. (cards-build-29)
- **S3** GitHub cards that were not loaded because few requests were left go on showing an error after the request limit has been reset. (projects-99)
- **S4** In a note that begins with the rule `---` and has no second one, cards in Reading view lose their width and cannot be resized or shown as a link, because the whole note counts as properties. (cards-build-53)

### Suite (7)

#### Wrong logic (4)

- **S3** When the list of enabled plugins still names a plugin of the other edition whose folder was deleted by hand, the installers refuse to update or uninstall either edition and send you from one to the other. (cards-build-27)
- **S3** The copy button of a code block in a list, quote or callout adds an invisible character after each `<` before a letter, so the pasted command does not work. (projects-106)
- **S3** A link whose address or note name contains `![` leads to a wrong address in comments, Board texts, notices and votes. (projects-107)
- **S3** When the first read of Git after the start fails once, Orbit does not try again, and no page that was ever moved is found until somebody commits. (workspace-44)

#### Compatibility (1)

- **S3** The Windows installer stops for every vault when just one vault in Obsidian's list is on a drive whose real path Windows cannot determine, such as some RAM disks. (cards-build-28)

#### Performance (1)

- **S3** Every cycle of Orbit Sync makes the shared watch on Git read the `.git` folder every 2 seconds for half a minute, even when nothing has changed. (notify-view-37)

#### Documents (1)

- **S4** The store catalog in the vault, `catalog.json`, tells agents that the task database holds tasks, blockers and archive flags, although it holds only page settings. (journal-23)

## Documents, tests, build and code structure (58)

### Orbit Sync (5)

#### Documents (3)

- **S3** The contract still says that the start waits up to 1.5 s for the tabs of another device, although the wait has been 0 since dev.20. (sync-config-29)
- **S4** The contract describes several exemptions from the edit rules, and what the optional commit hook lets through, differently from the code. (sync-access-13)
- **S4** The Orbit Sync chapter of the contract names files and constants that no longer exist. (sync-config-34)

#### Tests (1)

- **S4** A test of Orbit Sync's own update fails now and then on a busy computer, because the timer and the test each start a reload of Orbit Sync at the same time. (sync-config-69)

#### Code structure (1)

- **S4** The tests for trusted plugin files check a second copy of the rule that the product never uses, so the code that decides on members' devices is not fully tested. (sync-config-33)

### Orbit Identity (2)

#### Documents (2)

- **S4** The documents promise things of Orbit Identity that do not exist: four operations, votes by agents, permissions stored in page properties, and a wrong list of what the clean-up removes. (identity-21)
- **S4** The Chinese guides name 11 of the 15 Orbit Identity commands by words that the command palette does not show. (identity-30)

### Orbit Board (4)

#### Documents (1)

- **S4** The documents describe Board functions that do not exist: the agent operation `task.migrate`, tasks stored in a database, and a limit of 15 seconds for showing an unsaved change. (board-19)

#### Code structure (3)

- **S4** The Board writes tasks in six separate ways, each with its own rule for whether the task has changed since it was shown, and these differences cause four other defects. (board-24)
- **S4** Five unrelated Board tabs, a dialog and the decision summary share one module of 1950 lines, so opening the task list loads all of them. (board-25)
- **S4** Orbit Board has its own copy of the shared router that opens items across plugins, so the load order decides which copy is used, and three of its routes are never called. (board-38)

### Orbit Decisions (3)

#### Documents (1)

- **S4** The technical contract describes seven things about votes that the code does not do. (decisions-18)

#### Tests (1)

- **S4** The tests of the decision dialog cannot save an edit, because their setup mixes decision formats 2 and 1, and two of them fail when run alone. (decisions-23)

#### Code structure (1)

- **S4** Seven places in the code compute the state of a vote with their own inputs: four leave out unreadable ballots and one leaves out the deadline. (decisions-22)

### Orbit Comments (2)

#### Documents (2)

- **S4** The contract describes how comments follow a note's history differently from the code: the number of versions per step, the order of commits, the folder of the places and the rule for moved text. (comments-data-32)
- **S4** The contract makes 8 statements about comment drafts and the comment interface that do not match the code. (comments-ui-20)

### Orbit Notify (2)

#### Documents (2)

- **S4** Eight statements about Orbit Notify in the contract and the guides no longer match what the code does. (notify-core-28)
- **S4** The contract and the guide describe the statistics differently from the code, among others the score formula, the keyword rules and agents' pages, and name widgets that do not exist. (notify-view-15)

### Orbit Projects (4)

#### Documents (3)

- **S4** The documentation promises that GitHub data saved by older versions is imported once, but the code no longer does this. (projects-74)
- **S4** The guides of Orbit Projects say that merging is not possible, and describe ways to connect and to search that do not exist. (projects-78)
- **S4** The technical contract of Orbit Projects describes outdated cache limits and request reserves, and a source folder that no longer holds the code. (projects-79)

#### Tests (1)

- **S4** The command `npm run check` of Orbit Projects always fails, because it still names a source folder that no longer exists. (projects-101)

### Orbit Split View (2)

#### Documents (1)

- **S4** The contract and the guides describe Split View behaviour that was removed or changed earlier, and a changelog entry claims a repair that is not in the code. (split-view-28)

#### Code structure (1)

- **S4** Two internal functions of Split View share one name and one replaces the other, so the folder switcher is measured too early and with a separate scheduler for each pane; no visible effect is known. (split-view-48)

### Suite (34)

#### Lost or changed content (1)

- **S2** The build leaves Chinese and other non-ASCII characters unescaped in template strings after `await`, `yield` and `of`, although the finished plugin files must contain ASCII only. (cards-build-17)

#### Wrong logic (7)

- **S1** The build tool that removes comments takes some regular expressions and divisions for each other and deletes working code, and it cuts text out of CSS strings that continue after a Windows line end. (cards-build-16)
- **S1** The release check overlooks the versions of 3 of the 8 Personal plugins, and copying the shared core between the editions silently overwrites uncommitted changes and leaves untracked files behind. (cards-build-19)
- **S3** The release check refuses every release of the Team edition because the folder of the new test kit is not registered for any edition. (cards-build-31)
- **S3** After a merge, the Team release contains changes to seven files of the Personal edition, so the check that a release touches only one edition refuses it. (cards-build-32)
- **S3** The release check refuses a Team milestone that a maintainer has approved, because it also asks for a separate approval of Orbit Identity. (cards-build-43)
- **S4** After a failed read of a text file, the test kit reports a file change that Obsidian does not report, so a test can pass although the plugin never reads the file again in real use. (testkit-01)
- **S4** With the test kit's clock installed, code that queues a microtask calls itself without end, and the crash looks like a fault of the plugin under test. (testkit-02)

#### Error handling (1)

- **S2** Tests started from a Git hook, `git rebase --exec` or `git bisect run` work in the developer's own repository instead of their temporary one: they change its author, add a branch and try to push. (cards-build-54)

#### Compatibility (1)

- **S2** A checkout on Windows with Windows line ends builds other plugin files than one on macOS or Linux, so the build check fails there. (cards-build-18)

#### Leaks (1)

- **S4** When one test installs the test kit's clock twice, the false clock stays in place after the test, and later tests can wait for ever. (testkit-04)

#### Documents (11)

- **S3** The README tells Linux users to start the installer with `sh install.sh`, which stops at once with an error on Debian and Ubuntu. (cards-build-37)
- **S4** The contract, the platform notes and the developer guide of Diagrams describe files, diagnostics and structures that the code no longer has. (cards-build-23)
- **S4** The Chinese changelog line about uninstalling the Personal edition reads as if the person's own projects and cards were removed, not the plugins Orbit Projects and Orbit Cards. (cards-build-39)
- **S4** In 19 places of the Chinese guides and changelogs, GitHub shows bare asterisks instead of bold text, and no check of the documents notices it. (docs-03)
- **S4** The contract says that a device which knows no maintainer applies no rules, but such a device does follow the committed rules as far as they restrict something. (docs-04)
- **S4** The changelog of 0.1.0-dev.20 says that members' tasks were moved from their Markdown list into a task database, which no build ever did. (docs-05)
- **S4** The contract still describes the packing, account state and diagnostics of earlier builds in 11 places. (journal-19)
- **S4** The contract says that a closed vote keeps its result while one of its ballots cannot be read, but a closed multiple choice has none in that case. (journal-35)
- **S4** The developer contract still describes modules that no longer exist and the review rules from before the property model. (lifecycle-39)
- **S4** The contract still describes four interface controls that were removed long ago, and it speaks of one timer for the whole app where there is one for each window. (ui-kit-09)
- **S4** Six statements of the contract about task pages, page kinds, the default scope and the index of moved pages describe earlier versions. (workspace-24)

#### Tests (3)

- **S3** The test kit loses typed text that Obsidian keeps: a second tab of the same note does not receive it, and a save bypasses the protection of Orbit Sync and overwrites changes on the disk. (testkit-05)
- **S4** The test that should check the packing of old records and crashes never packs anything, so nothing guards this delicate part. (journal-20)
- **S4** In the test kit, an edit and a pull in different lines of a note with Windows line ends count as a conflict, while the same case with Unix line ends works. (testkit-03)

#### Code structure (9)

- **S3** The Personal edition cannot take over the current shared core: after the copy its build stops, and ten of its test files cannot load. (cards-build-52)
- **S4** The code that reads Git history carries a second Git client and an index of moves that nothing uses, about 170 lines. (comments-data-33)
- **S4** The structure and link checks overlook several violations, among them methods borrowed by name, reads of another plugin's private fields, undeclared names and links with wrong upper or lower case. (docs-01)
- **S4** The structure checks refuse correct code: a test for an inherited feature, an event listed together with a command, and a module that has its own cache. (docs-02)
- **S4** The function that would compact the task database undoes changes of other devices and drops all page permissions; nothing calls it, but the store catalog promises it. (journal-06)
- **S4** Four functions of the shared journal exist twice, and most of its tests check the copy that members never use. (journal-17)
- **S4** The rule for the message about a load that took too long exists in three places in the code, and each has to be changed by itself. (notify-view-28)
- **S4** Two functions, one of the statistics cache and one of the collaboration journal, are used only by tests and by no plugin. (notify-view-38)
- **S4** No plugin uses 569 of the 896 lines of a shared interface module, while Orbit Board and Orbit Notify each maintain their own version of the same list and panes. (ui-kit-10)
