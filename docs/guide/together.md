# Write in one vault

English | [简体中文](together.zh-CN.md)

In a team vault you see who is editing a note, who wrote which version in a conflict and who is in charge of a note. If you may not edit a note, Orbit opens it read-only or keeps your change on this device, so that no work is lost. For personal sync and conflict basics, see [When two devices changed the same thing](two-versions.md) and [When something is wrong](trouble.md).

## See who is at work, and how soon you see it

While someone edits a note, its header and the desktop status bar (**Editing now**) show who edited which section in the last 3 minutes. The note isn’t locked. If the edits come from another device of your own, Orbit says so.

With Git sync on a computer, comments, votes, tasks and who is editing reach the others within seconds. Phones and tablets cannot run Git.

## When both of you changed a passage

The steps are the same as in [Choose between two versions](two-versions.md#choose-between-two-versions). In the sync view, press the button showing the number of conflicts. In a team, **Review sync conflicts** also names the colleague and the time above their words, and the choices name the person: **Use my version**, the other person’s version, or **Keep both**.

If you may not edit that note, Orbit refuses your choice. Both versions stay untouched until somebody who may edit it decides.

## Know who is in charge of a note

Shared notes can carry seven properties in a fixed order: `added`, `updated`, `Author`, `Owner`, `Agent`, `Reviewer` and `Types` (see [Keep properties tidy](properties.md)). A team can choose fewer or write none. To change the people, open **Authors** or **Reviewers** in Obsidian’s Properties panel, or in the note title bar while Properties is folded. Add or remove registered members, then close the list to save in one step. Members who have left cannot be added. **Authors** also offers the Agent marker.

Only the current **Owner** or a maintainer can choose another registered member as **Owner** and confirm **Hand over**. While nobody owns the note, an author can do so too, but adding yourself as an author does not give you this right. An agent can never become owner. The handover is recorded in shared history. Undo in the editor does not reverse it; the owner or a maintainer must hand the note back.

If your team uses the seven properties but has **Auto-record note authors** off, you can still sign a single note: choose **New note**, pick the folder and check **Credit me on this note only**. Orbit lists you as the author, owner and reviewer. The next note starts unchecked, and your team’s setting stays off.

Run **Show who can edit this note** (or open **Who can edit** from the note menu). Expand **More rules** and press the value beside **Priority** to change it. Any editor can do this. Owners and maintainers can press the current rule in the opening sentence and choose **Every member**, **Whoever is in charge, and chosen people**, **Only whoever is in charge**, or **Use the parent rule**.

## When you may not edit

On a restricted or locked note, a bar at the top names who is in charge and says whether this is only a reminder. If the team enforces its rules or the note is locked, the note opens read-only. You can still read, select and copy text, but not change the text, properties, title or link cards.

Choose **Who can edit** on a note or folder to see the **People in charge**, their **Responsibility**, the selected **Members**, where the rule comes from and whether the team only reminds or enforces. On a computer, you can also point at a folder in the file list.

Everybody can look at these rules. Only a maintainer, the note’s owner or the person in charge of its folder can change them. In **More rules**, press the current lock state to choose **Lock** or **Unlock**. Press the words describing what your agents can do to choose **Keep agents out**. A lock prevents everyone from changing or deleting the note until **Unlock**. Blocking agents alone still lets people edit. Agents cannot lift either restriction. A note keeps its lock when it is moved or renamed.

Enforcing the rules and holding back arriving changes need Git on a computer. Phones and tablets see the results.

## Ask for the right, or offer your change

From a read-only alert bar, **Who can edit**, or a held file on the sync page, press **Ask to edit** to create a linked task for the first named person in charge. If an open request already exists, Orbit opens it instead of creating a duplicate. If no one is in charge, it goes to a maintainer.

On a computer using Git sync, a change of yours that breaks an edit rule stays on this device under **Files for you to decide** on the sync page. If **Enforce folder edit rules** is on, an arriving change that broke the rules of its time is held there too, and your local copy stays as it is. Both ends of a restricted move or rename are held together, along with any note that took the old path. Whoever looks after the place can press **Compare** on an arriving change and choose **Take it back** or **Keep it**.

If changes arrive just after startup, **Sync** shows how many are waiting for Orbit to confirm the team’s maintainers. After ten minutes, an inbox reminder lets you open the device list. Check the list or ask a maintainer to confirm this device.

For each held file, press **Ask to edit** or **Use the other version** (which first saves a copy of your local file on this device for 30 days). With several held files, you can ask for all of them together, or press **Keep local copies and confirm** to take the other versions in one go. Orbit stops at the first file whose version has changed and says how many were handled.
