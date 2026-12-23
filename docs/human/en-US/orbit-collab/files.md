---
added: 2026-12-23
---

# Files and folders

English | [简体中文](../../zh-CN/orbit-collab/files.md) · [Contract](../../../agent/orbit-collab/contract/split-view.md)

> [!CAUTION]
> An agent wrote this guide from the source code. No person has reviewed it yet.

Orbit Split View divides the file list in the left sidebar into panes: people's files stand above, the files of agents and plugins below. This page shows how to find, move, archive, delete and bring back files. When a page goes to the archive or the trash, Orbit Identity looks after its tasks, comments and pictures.

## The panes

The upper pane holds the folders that everybody needs, the middle pane the other folders with files for people. The maintainers choose them. The Agent pane is folded at first; its row has only the mark and the button for new notes.

| In the row of a pane | What it does |
| --- | --- |
| The mark at the left end | Folds or unfolds the pane. On an open pane it appears when the pointer comes near |
| The icon of a folder | A click shows this folder alone, a second click all folders of the pane. A right-click opens the folder's menu |
| **New note (right-click: new folder)** | Makes a note in the folder that you clicked last in this pane, or else in the folder that the pane shows. If it shows several, you choose one |
| The tray, with a number | Lists the pages in the pane's folders that wait for your review |
| **Logs**, **Agent docs** | Show the logs or the agent docs in this pane until you restart Obsidian. At first the pane leaves them out |

- To change the heights, drag the line between two panes, or go to it with Tab and use the arrow keys.
- Right-click an empty place in a list for the sort order, **Collapse all**, **Expand all** and **Auto-reveal current file**.
- **Unified view**, beside the tabs at the top of the sidebar, puts all files into one list. **Split view** brings the panes back.
- If the panes are gone, click **Split view** or run **Show Agent section**.
- This device remembers the heights, the folded panes and the folder that each pane shows.
- Icons that you set with the plugin Iconic show in the panes, too.

## When you cannot find a file

| The file | What to do |
| --- | --- |
| Is for agents or plugins | Unfold the Agent pane |
| Is a log or an agent doc | Click **Logs** or **Agent docs**. **Show the logs here** in a folder's menu keeps its logs visible on this device |
| Is in a folder that the pane does not show | Click the icon of that folder |
| Has a hidden type | Look at **Hidden file types** in the settings |

**Check an item** in the settings says for any path in which section it is, and why.

## New notes and folders

- The menu of a file or folder also makes a new note or folder in that place. It stays in the list where you made it.
- A link such as `[[Work/Meetings/retro]]` makes the note in `Work/Meetings`, and the folders that are missing.
- While you are in a note, Obsidian's own command for a new note uses the place that you set in Obsidian. If you may not write there, the note goes to the folder of the upper pane, or else to your own folder.
- Just after the start of Obsidian, a new note can take up to 5 seconds, until Orbit knows your rights.

## Move files

Drag one or more files and folders, cut and paste them in the list, or choose **Move to…** in the menu. While you drag, the label at the pointer says what will happen, or why it is not possible.

| Drop on | What happens |
| --- | --- |
| A folder or its icon | The file goes into this folder |
| Another file | It goes into the folder of that file |
| The empty part of a list | It goes into the folder that the pane shows. If the pane shows several, the file stays where it is, and only its section changes |

- Obsidian updates the links in other notes. Relative links in the moved note keep their targets.
- If the name is taken, a file gets a number, such as `Launch plan 1.md`. A folder is not moved.
- You can change only capital and small letters in a name: everybody gets the new name, and the page keeps its comments, tasks and rights. Do it in Obsidian: a change made elsewhere, for example in Finder, also reaches everybody, but a spelling that the name had before is turned back into the team's. If two people choose names that differ only in this, the name that arrived first stays.
- Do this to a folder only when every computer of the team has the newest version of Orbit. One with an older version can stop syncing until the folder has its old name again.
- Drop files from another program on a folder or a file, not on the empty part.

## Human or Agent

Rules, usually for whole folders, say what belongs to the Agent section. **Move to Agent section** and **Move to Human section** in the menu change these rules: the file stays in its folder, and its text does not change. You see them only if you may change the rules, as maintainers usually do. Without that right, move the file into a folder of the other section.

**Set as log** and **Set as agent doc** in the menu of a page change its type. The panes for people then leave it out until somebody shows it.

## Undo

| To take back | Do this |
| --- | --- |
| What you just did | Click **Undo** in the notice, or run **Undo the last section change** |
| An older change, or somebody else's | Run **Show the history of section changes** and choose **Undo** at the change |
| A change and all newer ones | Choose **Restore…** at the change. You first see what it will do |
| Many changes of sections | Run **Save the current split** before you begin. **Restore…** at that entry brings the rules back, but moves no files |

- The history holds the moves, archives and section changes of the whole team for 3 months. It does not list copies and renames.
- What you move into the folder `私有`, or into another place that stays on your device, is not in the history that the team sees. You can still undo it on this device. Folders and files in there take no section of their own.
- If somebody has moved one of the files again since, Undo changes nothing and names this file.
- If Obsidian quits during a move, the rest is not moved after the restart, and you can undo what had moved. **Partially completed** at an Undo means that you choose the same Undo again.

## Archive or delete a page

To archive, choose **Archive (keep the folder path)** in the menu, or drop the file on the archive folder. Delete as usual in Obsidian. If nothing depends on the page, that is all: the archived `Work/Launch plan.md` is then `Archive/Work/Launch plan.md`.

If a task, a decision, a comment or a picture would lose its only page, a dialog lists these items in groups. For each you choose:

| Choice | What happens to the item |
| --- | --- |
| **Keep** | It stays, and a vote stays open without the page. An open mention becomes a task. A review has no **Keep**, because it cannot go on without its page |
| **Archive** | It goes to the archive and comes back with the page. This is chosen at first, also when you delete |
| **Delete** | It is deleted. Only for a deletion, and only where you may delete the item |

- **Whole group** sets a group; **Keep all**, **Archive all** and **Delete all** set everything.
- Checkboxes written in the page go with it.
- Tasks, votes, comments and settings belong to the page, not to its name. If `report.md` was renamed to `report W50.md` and you archive the next `report.md`, what belongs to the page of week 50 stays with it.
- What also belongs to another page stays. You find it under **Still linked to other documents**.
- What only somebody else may change is kept, and the dialog names this person.
- **Cancel** changes nothing.

After the dialog, an archived page is in a folder with the date, such as `Archive/2026-12-23-Launch plan/Work/Launch plan.md`. **Archive with what belongs to it…** in the menu always uses such a folder.

Links to the page then show **Archive** or **Deleted**. This mark is not written into your notes, and it goes when the page comes back.

If a file changes after you have confirmed, it stays, and a message names it. If Obsidian quits, the next start goes on. If a message asks you to try again, run **Rebuild caches and clean up** and choose **Try again ({count})** under **Document lifecycle**. There you also find the items of pages that were archived or deleted outside Obsidian.

## Bring a page back

| Where it is | How it comes back |
| --- | --- |
| In the archive, such as `Archive/Work/Launch plan.md` | Undo the archive as described above, or drag the page out of the archive |
| In an archive folder with a date | Choose **Restore with what went with it…** in its menu |
| In the trash | Put it back in its old place, from Obsidian's trash, the system's trash or Git. What went with it follows by itself; in any other place nothing follows |

- The restore dialog shows where each page goes and what comes with it. If another file has the old place, the page comes back beside it, for example as `Launch plan 2.md`.
- A task or decision of several pages that have all gone comes back with the first of them. The other pages stay where they are.
- Orbit knows a page by its text, not by its name. If a page comes back with other words, Orbit tells you and waits. Choose **Restore with what went with it…** if it is the same page.

## What you may not change

Orbit checks your rights before it changes anything. If you may not do something, nothing changes, and the message names whom to ask. If your team's folder rules only remind, you see one reminder and the change is made.

- Only maintainers make, rename, move and delete the folders at the top of the vault, and put files there.
- Point at a folder to see who is in charge. **Owners and permissions…** in the menu shows more.
- **This change was not made because permissions are not ready. Try again shortly.** means that Orbit is still starting.

## Commands

| Command | What it does |
| --- | --- |
| **Show Agent section** | Brings the panes back |
| **Move current file to Agent section** | Changes the section of the open file |
| **Move current file to Human section** | The same in the other direction |
| **Show logs** | Shows or hides the logs in the pane that you used last |
| **Show agent docs** | The same for the agent docs |
| **Switch between split and unified view** | Changes between the panes and one list |
| **Move the current file to…** | Lets you choose a folder for the open file |
| **Fold/unfold upper pane** | Folds or unfolds this pane |
| **Fold/unfold middle pane** | The same for the middle pane |
| **Fold/unfold Agent pane** | The same for the Agent pane |
| **Undo the last section change** | Takes back the newest change made on this device |
| **Show the history of section changes** | Opens the history |
| **Save the current split** | Saves the rules and section properties, under a name if you like |
| **Show the pages waiting for my review** | Lists them in the pane that you used last |

## Settings

Settings marked **Team** are the same for everybody. Only maintainers change them.

| Setting | What it does |
| --- | --- |
| **Split the file explorer** | Turns the panes on or off on this device |
| **Layout** | **Panes**, or **Two lists**: one for people, one for agents |
| **Newest first** | Among names that begin with a date, the newest stands first |
| **Hidden file types** | File endings that the lists leave out, such as `json` |
| **Keep a change history** | Records the changes made on this device. Undo and Restore need it |
| **Folders of the panes** | One folder on each line, with an icon if you like. The middle pane begins after the first empty line |
| **Member root** | The folder that holds the members' own folders. Yours opens by itself |
| **Property** | The property that names the section in older notes |
| **Save moves in** | Whether a new rule is for everybody or for this device |
| **Archive folder** | Where archived files go |
| **Agent rules for this vault** | The rules for everybody, one on each line |
| **Agent rules on this device** | Rules for this device alone. They win over the others |
| **Move device rules to vault** | Turns the rules of this device into rules for everybody |
| **Check an item** | Says in which section a path is, and why |
| **Your name in the history** | Your login; without Orbit Identity, a name that you choose |
| **Show the history** | Opens the history |
| **Save the current split** | The same as the command |
| **Merge .split-explorer line by line** | For Git without Orbit Sync: keeps the rules of both sides |
| **Language** | The language of Orbit Identity. Without that plugin you choose it here |

Files and folders whose name begins with a dot are in the Agent pane. **Show hidden items** hides them or puts them into the other section, and **Hidden item patterns** holds exceptions. `.git`, `.trash` and the folder with Obsidian's settings are never shown. With **Two lists** you also find **Agent section position** and **Section labels**.
