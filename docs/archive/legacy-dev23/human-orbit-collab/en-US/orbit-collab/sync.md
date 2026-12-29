---
added: 2026-12-23
---

# Sync

English | [简体中文](../../zh-CN/orbit-collab/sync.md) · [Contract](../../../agent/orbit-collab/contract/sync.md)

> [!CAUTION]
> An agent wrote this guide from the source code. No person has reviewed it yet.

Orbit Sync keeps your copy of the vault and the team's copy the same. You write; it sends your changes and fetches those of the others through Git, every few seconds. When two people change the same note, it joins both texts. It asks you only when it cannot decide.

## The status bar

The item at the bottom of the window shows the time of the last sync. A number behind the time counts what needs a look, for example conflicts and files that do not sync. Click the item, or run **Show sync status**, to see everything.

| It shows | What it means |
| --- | --- |
| A time | What you wrote until then is with the team, apart from what the number counts |
| **Offline** | There is no connection. Go on writing: your changes go out later by themselves |
| **Sync paused** | You have paused, or Orbit is changing many files: see [Pause](#pause) |
| **Waiting for Git** | Another program is using the repository, or your editor is still saving a change or saved it too late for the last commit. Sync continues automatically |
| **Sign in to GitHub again** | GitHub refused your login. Sign in with the program that you use for Git, for example with `gh auth login` in a terminal, then choose **Sync now** |
| **Git unavailable**, **Update Git** | Install Git, version 2.38 or newer |
| **Sync stopped** | Somebody has to act: see [When sync stops](#when-sync-stops) |
| **Sync failed** | Something else went wrong. Sync tries again every minute. **Last error** in the status says more |
| **Sync off** | This device does not sync: see [Settings](#settings) |

## How soon the others see a change

- What you write leaves your device about 5 seconds after you stop typing: Obsidian saves it first, then sync waits a moment for more. If you go on writing, it leaves about every 15 seconds. Comments and votes leave at once.
- While the others work in Obsidian, their devices look for changes every 10 seconds, and every 5 seconds while somebody is editing. In the background they look once a minute, after a long time only every 5 minutes, and at once when somebody comes back to the window.
- **Sync now** does both at once: it sends and fetches.
- What has not gone out when you quit Obsidian goes out at the next start. A sync that was cut off is finished then, no page is left half written, and your plugins and settings are complete.

## Two people in one note

**@{name} is editing** at the top of a note tells you that somebody else is writing there. It can be some seconds late.

You can both go on. Changes in different sentences are joined, also while the note is open. Your cursor stays where it is, and Undo takes back only what you typed. If the other person renames or moves the note, your tab and your words go along. If you rename it yourself, their words arrive under the new name.

If you both changed the same words, one text stays in the note and a card keeps the other. You find the card in the sync status and among your to-dos in Orbit Notify. It shows both texts side by side and says which one is yours.

| Choose | The note then holds |
| --- | --- |
| **Keep mine** | Your text |
| **Use @{login}'s** | The text of the other person |
| **Keep both** | Both, one below the other |

- The card is the same for everybody. When one person has chosen, it is gone for all. Only people who may edit the note can choose. When the note is renamed or moved, the card goes along.
- If one of you moved a sentence into a paragraph that the other one changed, too, the sentence stays at its old place. Unless the two places are neighbours, there are two cards then. Choose the same person's text on both: otherwise the sentence stands in the note twice, or not at all.
- If somebody has changed the passage since, no button overwrites it. Open the note, put it right by hand, then choose the text that stands in the note.
- Between two devices of your own, the card offers **Keep current** and **Use the other device's**.
- Pictures, PDFs and drawings cannot be joined. Both versions stay, one of them as a copy with “conflict” and the date in its name, and the card asks which one you keep.
- If somebody deleted what you changed, the file stays, and the card offers **Keep the file** and **Delete the file**. If you keep it, the votes and tasks that went with it come back. If there is a new page under its name by now, that one keeps the name. Yours stands beside it, with “conflict” in its name. The same card comes when you delete a page while a colleague's change of it is arriving: the page is back then, and you choose again.
- If you both gave a file a new name, it is there under both names. Compare the two, delete one, then choose **Got it**. If one of you had archived it instead, the votes and tasks that went with it come back to the page under its new name.
- A canvas works the same way: what you both draw, move or write stays. The text of one canvas card counts as a whole, though. If you both wrote in it, one text stays, and you choose between **Keep mine** and **Use @{login}'s**.
- If another program on your computer changes the words that you are typing, yours stay. A notice tells you where the other version is saved.

## Files that stay on your device

The status lists them under **Not synced**, with the reason. Everything else syncs.

| Reason | What to do |
| --- | --- |
| **name has characters Windows does not allow**, **name ends with a dot or space**, **name is reserved on Windows** | Choose another name. Windows cannot store a file with this one |
| **name differs from another file only in letter case** | Choose another name. Mac and Windows take the two for one file |
| **larger than 50 MB**, **executable program** | Keep the file outside the vault and put a link into your note |
| **in a folder that is a link on this device; the team keeps it** | Connect the disk on which the folder lies. If the files still stay, put a real folder in the place of the link |
| **a Git repository of its own** | Sync this folder with its own repository |
| **new top-level entry; only the maintainers add these**, **inside a new hidden folder** | Move the file into a folder of the team, or ask a maintainer |
| **renamed to a name that is not synced** | The others keep the page under this old name. Give the page a name, or a place, that syncs |
| **waits for another page that had this name or took it; once that one can be synced, both go out by themselves** | Look in the same list for the other page and do what its line says. Until then the others keep both pages as they were |
| **the new letter case waits, because a file here is not synced yet or you may not rename it; the text syncs as usual** | You changed only capital and small letters in this name. Look in the status whether a file in the folder waits for you. If one belongs to somebody else, ask them to rename the folder, or give it its old name |
| **the team writes this name in another letter case, but another program holds it here; Orbit Sync tries again, and the text syncs as usual** | Close the program that has the file or folder open, for example a terminal or an editor. Your device then takes over the team's name by itself |
| **inside the private folder** | Nothing. What lies in the folder `私有` at the top of the vault never leaves your device |

If another program has a file open, such as a Word document, that file waits. It syncs by itself when you close it there. A file that your virus scanner removes waits too, and the rest syncs as usual.

**Set aside as copies** lists files of yours that did not sync and stood where the team has now put a file. Yours is still there, with “conflict” in its name, and a notice tells you.

**Not synced: no permission** lists files that only others may change. Your version stays on your device. **Ask to edit** sends the owner a task, and **Discard my change** brings the team's version back. If you get the right, your version goes out by itself. If the owner renames the page, your version goes along and still waits. When you rename a page that you may not edit and give its old name to another page, both wait, and the line names the page they wait for. Give the page its old name back, and the others go out.

**Kept aside (managed by the maintainers)** means that you changed a file of the team's settings, or another file that only maintainers change. The team's version is back, and yours was saved in `.git/orbit-sync/kept/`.

## Many deletions at once

If more than 100 files vanish from your device at once, or even one shared record of Orbit, such as a comment or a decision, the others keep them until you decide in the sync status:

- **Restore the files** brings them back. If one cannot be written just now, it follows by itself, and nobody loses it meanwhile.
- **Confirm deletion** deletes them for everybody. Never choose it for shared records, unless somebody deleted them on purpose.

What Orbit removes itself, such as an old notice or a settled conflict, goes to the others without a question. So does a page that you move or rename, except a task page that leaves its folder.

## Files that came back empty

**Emptied files waiting for you** lists files that were empty or full of zeros after a start, as after a power cut. The others still have the text. **Restore the file** brings it back. **Publish as it is** sends the file as it is now. A page that comes out empty right after you renamed it is listed too, and the others keep it under its old name until you decide. A new page that you give the old name waits until then too. If you write in such a file and somebody else changes it before you have decided, their version takes its place. Yours stays beside it, with “conflict” in its name.

## Pause

- **Pause sync** stops sync until you run **Resume sync**. **Pause 1 hour** in the sync status ends by itself.
- Pause before you or an agent use Git in a terminal, and resume afterwards. If you only save files, you need no pause.
- While Orbit archives, deletes or restores pages, sync waits by itself, so that the others get the whole change at once.
- If such work stops half way, the status names it, and sync goes on waiting. Orbit finishes an archive or a deletion by itself within minutes. **Resume** shares what is there now.

## When sync stops

Your notes stay on your device in all these cases, and you can go on writing.

| You read | What to do |
| --- | --- |
| **Another branch is checked out. Orbit Sync syncs only its own branch on this device; switch back to sync.** | Switch back with `git switch`. The name of the branch is in the settings, under **Synced branch** |
| **A stale Git lock stops sync** | Choose **Remove stale lock** in the sync status |
| **A merge is in progress outside Orbit Sync. Finish or abort it, then sync again.** | Finish or abort it in the terminal |
| **A commit to push has a file name that Windows cannot use. Rename the file, then sync again.** | Rename the file that is named under **Last error** |
| **The upstream branch is missing, so your changes stay here until a maintainer checks the remote.** | Tell a maintainer |
| **The remote history was rewritten. Orbit Sync does not merge the old history back; ask a maintainer how to move this device to the new history.** | Ask a maintainer before you do anything |
| **Two names for one file** | A maintainer removes one of the two names |
| **The note about an unfinished pull is damaged, so Orbit Sync commits nothing on this device. Your files stay as they are; ask a maintainer to look at the file named below.** | Ask a maintainer. Do not delete the file |
| **Sync found no shared history with the team repository; your notes are safe here, so clone the repository into a new folder and copy your changes there.** | Do that. In a new team, only one person sends the first note; the others clone after that |

If the settings of this device are damaged, for example after a power cut, sync is off. Turn on **Sync this vault with Git** again, or choose **Keep sync off**.

## Sidebars and tabs

The maintainers arrange the sidebars. A new arrangement comes at the next start of Obsidian, or at once with **Apply team layout**. Widths and folded sidebars are your own. If another computer of yours has newer tabs, the sync status offers **Open those tabs**. Pages that stay on one device, such as those in `私有`, are not among them.

## Obsidian Git

Orbit Sync does the work of the plugin Obsidian Git. On your computer it turns the timers of Obsidian Git off. They come back when you switch Orbit Sync off or turn on **Let Obsidian Git sync this device**. Orbit Sync does not run on phones; Obsidian Git goes on there.

## Commands

| Command | What it does |
| --- | --- |
| **Sync now** | Sends and fetches at once |
| **Pause sync** | Stops sync until you resume |
| **Resume sync** | Goes on after a pause |
| **Show sync status** | Opens the sync status |
| **Clean up Orbit Sync's files on this device** | Shows, then removes, what sync no longer needs, such as versions that were kept aside more than 30 days ago |
| **Apply team layout** | Arranges the sidebars as the maintainers have them |

## Settings

| Setting | What it does |
| --- | --- |
| **Git sync** | The settings of this device |
| **Sync this vault with Git** | Turns Orbit Sync on or off |
| **Status** | What sync is doing. **Details** opens the sync status |
| **Check for changes every (seconds)** | How often this device looks for changes while you use it: 5 to 120 seconds, at first 10 |
| **Git program** | Where Git is. Empty: Orbit Sync finds it |
| **Synced branch** | The branch of this device, set at the first sync. Empty the field to accept another one |
| **Let Obsidian Git sync this device** | Hands the work back to Obsidian Git |
| **Ask GitHub before each check** | A team setting, for maintainers: this device notices changes within seconds. Needs Orbit Projects with a GitHub account |
| **Team settings** | Says who maintains the shared settings, and what is wrong with them. **Apply team settings now** brings them to this device again. **Use the team's appearance** gives up your own look |
| **Maintainer key** | Which key of the maintainers this device trusts. If it asks you, compare the fingerprint with your maintainer, then choose **Trust this key** |
| **Pin a fingerprint in advance** | Enter the fingerprint that a maintainer gave you |
