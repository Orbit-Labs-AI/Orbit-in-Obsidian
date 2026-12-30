# Write in one vault

English | [简体中文](together.zh-CN.md)

In a team vault, Orbit shows who is editing a note, names colleagues on conflict cards, tracks who owns each note, locks read-only notes when rules are enforced, and holds unauthorized edits on this device without losing your work. For personal sync and conflict basics, see [When two devices changed the same thing](two-versions.md) and [When something is wrong](trouble.md).

## See who is at work, and how soon you see it

While someone edits a note, Orbit shows who edited which section in the note header and the desktop status bar (**Editing now**) for 3 minutes without locking the note, distinguishing colleagues from another device of your own.

On a computer using Git sync, Orbit commits and pushes store records (comments, votes, tasks and editing presence) 0.4 seconds after they are written, up to 4 times per minute, so team activity reaches others within seconds. Phones and tablets cannot run Git.

## When both of you changed a passage

Beyond [Choose between two versions](two-versions.md#choose-between-two-versions), when Orbit shows **Review sync conflicts** in a team, it names the colleague and timestamp above their words and labels choices by person: **Use my version**, the other person’s version, or **Keep both**.

Orbit checks edit permissions before applying a choice: if you may not edit that note, resolving the conflict is refused and both versions remain untouched until an authorized editor decides.

## Know who is in charge of a note

If your team uses seven properties but has **Auto-record note authors** off, choose **New note**, pick the folder and check **Credit me on this note only**. Orbit lists you as the author, owner and reviewer. The next note starts unchecked, and your team’s setting stays off.

When shared notes use the seven-property scheme, they keep those ordered fields (`added`, `updated`, `Author`, `Owner`, `Agent`, `Reviewer` and `Types`; see [Keep properties tidy](properties.md)). A team can choose fewer fields or write none. In Obsidian’s Properties panel (or the note title bar while Properties is folded), open **Authors** or **Reviewers** to add or remove registered members (former members who left cannot be newly added, and **Authors** also offers the Agent marker), then close the list to save in one step. On an unowned note, adding yourself as an author does not grant handover rights.

Only the current **Owner** or a maintainer (or an author while nobody owns the note) can choose another registered human member as **Owner** and confirm **Hand over**. An agent can never become owner. The handover is recorded in shared history. Editor undo does not reverse a handover; the owner or a maintainer must hand it back.

Run **Show who can edit this note** (or open **Who can edit** from the note menu) to change **Priority** (any editor) and, as owner or maintainer, set **Who can edit** to **Every member**, **Whoever is in charge, and chosen people**, **Only whoever is in charge**, or **Use the parent rule**.

## When you may not edit

Choose **Who can edit** on any note or folder to inspect accumulated **People in charge**, **Responsibility**, **Selected editors**, where the rule is inherited from, and whether the team is in reminder-only mode or enforces edit rules. Any member can inspect these rules, but only a maintainer, or for a note its owner or its folder’s person in charge, can change them or choose **Lock**, **Keep agents out** or **Unlock**. A lock prevents everyone from changing or deleting the note until **Unlock**; **Keep agents out** still lets people edit, and agents cannot lift either restriction. A note keeps its lock across moves and renames.

Hovering a folder in the file list shows its inherited owners and duty on desktop, and folder actions check edit rules before running. On a restricted or locked note, an alert bar at the top names who is in charge and tells reminders apart from enforcement. When rules are enforced or a note is locked, Orbit locks the editor, properties and inline title (you can still read, select and copy text) and hides link-card resize handles, refusing card edits with the names of who may edit. Enforcement and arriving-change holds need Git on a computer; phones and tablets see the results.

## Ask for the right, or offer your change

From a read-only alert bar, **Who can edit**, or a held file on the sync page, press **Ask to edit** to create a linked task for the first named person in charge. If an open request already exists, Orbit opens it instead of creating a duplicate. If no one is in charge, it goes to a maintainer.

On a computer using Git sync, outgoing edits against edit rules stay on this device under **Files for you to decide** on the sync page, and when **Enforce folder edit rules** is on, arriving edits against the commit-time rules are held there too without overwriting your local copy. Both ends of a restricted move or rename, along with any note that reused the old path, are held together as one group. Whoever looks after the place can press **Compare** on an arriving hold and choose **Take it back** or **Keep it** with one press.

If changes arrive just after startup, **Sync** shows how many are waiting for Orbit to confirm the team’s maintainers. After ten minutes, the inbox offers **Open identity and devices**. Check the list or ask a maintainer to confirm this device.

For each held file, press **Ask to edit** or **Use the other version** (which first saves a copy of your local file on this device for 30 days). When multiple permission holds appear on the page, you can request access together or press **Keep local copies and confirm** to take the other versions in batch; the batch stops at the first file whose version changed and reports how many were handled.
