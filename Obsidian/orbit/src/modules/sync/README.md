# Sync

English | [简体中文](README.zh-CN.md)

This module says how a device is kept in step. It carries nothing itself: that is the work of [`git-carrier`](../../platform/desktop/git-carrier/README.md) and of Obsidian Sync. The contract is [`src/contracts/sync.ts`](../../contracts/sync.ts).

The status bar shows whether changes are out, waiting or stopped, and how many things wait for a person to decide. If files are out of step, it shows the count instead of a sync time; files that stay here on purpose, such as private ones, don't count. Devices that don't use Git show it when a conflict or a device setting needs review. A press opens the page: one sentence on how things stand, or why sync stopped and what can be done now. Below it stands what a person decides: deletions, files that both sides changed, and commits of one's own that can't be shared, with **Follow again** and **Keep my branch**. Files that wait by themselves or stay here on purpose are folded, each with its reason.

A shared workspace needs Git. Personal Obsidian Sync cannot report team delivery. In a personal vault you can use either service, neither, or Obsidian Sync with Git for backup only. If Orbit cannot read this device’s old sync settings, Git stays off. Choose **Keep sync off** or **Sync this vault with Git**; Orbit keeps a local copy of the unreadable bytes before saving your choice.

When Git is set to back up a personal vault, **Backup** shows the branch and last save. **Back up now** starts a save. Expand **Files not backed up** to see what was left out and why. A computer’s backup receipt is not a sync receipt for this device.

Use **Pause** or **Pause for an hour** on the Sync page. After a day without an end time, the page reminds you. A batch such as an archive has its own hold. A restart shows the interrupted operation by name. Repeat it or choose **Resume with the changes so far**. Resuming a personal pause does not release a batch. Before a move, `sync.settle` checks whether changes have arrived.

The note header and status bar name recent editors and sections for up to three minutes. This is not a lock. A personal vault shows only your other device or agent.

- [`ways-out.ts`](ways-out.ts) says for every `StopCause` who gets it going, how, and with which button. Its words are for people who don't know Git. A missing entry fails the type check.
- [`said.ts`](said.ts) puts the state into words and says whose turn it is with each held file: a person's, Orbit's or a rule's.
- `sync.changed` means that `sync.status` and `sync.held` should be read again. A burst of changes is told once.
- After a restart, `rights-pending` changes wait until Orbit can verify the team’s edit rules. `sync.status` reports their count as `rightsPending`. Sync shows the count immediately. After ten minutes, one private inbox entry offers **Open identity and devices**.
- `sync.status.ownCommits` is `null` or gives the local `head`, the `reason` sharing stopped, and whether the person `kept` that branch. Pass that `head` to `sync.keep-branch` to stop asking or `sync.follow-again` to save the branch and resume following without editing files. A stale choice returns `accepted: false`.
- [Conflicts](../../contracts/conflict.ts) appear on the Sync page and in the inbox even without Git. The “Review 1 conflict” button opens the [comparison](conflict/card.ts) directly. If neither version has an author or device name, the unique match appears first as **In the file now**. For whole files the match includes the byte order mark and line endings. A choice normally applies to one reviewed passage. If there are more than 100 conflicts or a passage exceeds 20 KiB, Orbit keeps the first original version in the file and offers both originals in one comparison instead. If it moved or changed, compare again. A manual edit is confirmed against the current note. Opposing offline decisions reopen the comparison.
- The [ledger](conflict/records.ts) follows the registered file, not a reused name. Shared conflicts go to each named author's inbox. If neither author is known, teammates who can edit the file see the request. Pages drafts stay on this device. A prior copy is kept before replacement. After an interruption the [save](conflict/choice.ts) checks the bytes again before finishing the decision.
- `sync.choose` does not settle file conflicts. It applies only to the versions that were shown. `accepted: false` means that the file has changed again and needs another look. For arriving edits held for `incoming-rights`, `sync.compare-held` returns the local, arriving and base text with proven authorship and rule details; only a human who looks after every affected place (or a maintainer) can choose **Take it back** (`send`) or **Keep it** (`take`, which saves a local copy and writes a signed `access.approve-incoming` record so all devices accept it).

Phones and tablets have no Git. `sync.status`, `sync.open` and the page still work there. `sync.now`, `sync.held`, `sync.choose`, `sync.keep-branch` and `sync.follow-again` refuse and point to Obsidian Sync.
