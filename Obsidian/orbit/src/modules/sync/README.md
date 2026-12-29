# Sync

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> An agent wrote this page. It awaits human review.

This module says how a device is kept in step. It carries nothing itself: that is the work of [`git-carrier`](../../platform/desktop/git-carrier/README.md) and of Obsidian Sync. The contract is [`src/contracts/sync.ts`](../../contracts/sync.ts).

The status bar shows whether changes are out, waiting or stopped, and how many things wait for a person to decide. If files are out of step, it shows the count instead of a sync time; files that stay here on purpose, such as private ones, don't count. Devices that don't use Git show it only while a conflict needs review. A press opens the page: one sentence on how things stand, or why sync stopped and what can be done now. Below it stands what a person decides: deletions, files that both sides changed, and commits of one's own that can't be shared, with **Follow again** and **Keep my branch**. Files that wait by themselves or stay here on purpose are folded, each with its reason.

- [`ways-out.ts`](ways-out.ts) says for every `StopCause` who gets it going, how, and with which button. Its words are for people who don't know Git. A missing entry fails the type check.
- [`said.ts`](said.ts) puts the state into words and says whose turn it is with each held file: a person's, Orbit's or a rule's.
- `sync.changed` means that `sync.status` and `sync.held` should be read again. A burst of changes is told once.
- `sync.status.ownCommits` is `null` or gives the local `head`, the `reason` sharing stopped, and whether the person `kept` that branch. Pass that `head` to `sync.keep-branch` to stop asking or `sync.follow-again` to save the branch and resume following without editing files. A stale choice returns `accepted: false`.
- [Conflicts](../../contracts/conflict.ts) appear on the Sync page and in the inbox even without Git. The [comparison](conflict/card.ts) shows both versions. A choice applies to one reviewed passage. If it moved or changed, compare again. A manual edit is confirmed against the current note. Opposing offline decisions reopen the comparison.
- The [ledger](conflict/records.ts) follows the registered file, not a reused name. Pages drafts stay on this device. A prior copy is kept before replacement. After an interruption the [save](conflict/choice.ts) checks the bytes again before finishing the decision.
- `sync.choose` does not settle file conflicts. It applies only to the versions that were shown. `accepted: false` means that the file has changed again and needs another look.

Phones and tablets have no Git. `sync.status`, `sync.open` and the page still work there. `sync.now`, `sync.held`, `sync.choose`, `sync.keep-branch` and `sync.follow-again` refuse and point to Obsidian Sync.
