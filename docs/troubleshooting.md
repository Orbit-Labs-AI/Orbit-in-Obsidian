# Troubleshooting

English | [简体中文](troubleshooting.zh-CN.md)

Find what you see, and go to its section. While Orbit holds something back or refuses it, nothing is lost, so there is time to read the reason first.

| What you see | Section |
| --- | --- |
| Orbit is missing under “Community plugins”, or doesn't switch on | [Orbit does not appear](#orbit-does-not-appear-or-does-not-switch-on) |
| **Orbit is asleep. Check the switch**, or a button or command is missing | [Orbit is asleep, or a feature is missing](#orbit-is-asleep-or-a-feature-is-missing) |
| The switch from the earlier plugins stops, or old records need a look | [The switch or the import stops](#the-switch-or-the-import-stops) |
| Orbit asks about a device, or an agent does not answer another device | [Devices and agents on other computers](#devices-and-agents-on-other-computers) |
| AlphainO doesn't answer | [AlphainO does not answer](#alphaino-does-not-answer) |
| Notes arrive on the other device, tasks and comments don't | [Only the notes arrive](#only-the-notes-arrive) |
| Git sync stops, or files wait | [Git sync stops or holds files](#git-sync-stops-or-holds-files) |
| Something private is refused or has moved | [Private content](#private-content-is-refused-or-has-moved) |
| A file can't be attached or replaced | [Files are too large, or there is no room](#files-are-too-large-or-there-is-no-room) |
| An export stops or looks wrong | [Export](#export) |
| Something is cut off on a narrow window or a phone | [Narrow windows and phones](#narrow-windows-and-phones) |
| A warning about unreadable or newer records, or an update that fails | [Unreadable records and updates](#unreadable-records-and-updates) |

Two rules protect your data: don't edit or delete `Orbit-Ob/` by hand, and try a repair on a copy of the vault first. If nothing here helps, [report the problem](#reporting-a-problem).

## Orbit does not appear, or does not switch on

1. Look into the folder `.obsidian/plugins/orbit/` of the vault. `main.js`, `manifest.json` and `styles.css` have to lie directly in it. After unpacking by hand, there is often a second folder `orbit` inside the first; move the three files up. ([How to show hidden folders](install.md#manual-installation).)
2. Check the version of Obsidian in its settings under “About”. Orbit needs `1.15.0` or later.
3. Quit Obsidian completely, open the vault again, make sure under “Settings → Community plugins” that restricted mode is off, and refresh the list of installed plugins.
4. If you used the installer, check that you chose the folder that contains `.obsidian/`, not the one above it.

## Orbit is asleep, or a feature is missing

- **Orbit is asleep. Check the switch** means that an earlier Orbit plugin is still on. Click the message in the status bar, or press **Check** in the lasting notice on a phone, to see how many there are and what keeps you from [switching over](update.md#moving-from-earlier-multi-plugin-setups). If the message asks you to reload Obsidian instead, the list of plugins has changed; do that. If you want to go on with the old plugins, leave Orbit asleep. The plugin Obsidian Git does not put Orbit to sleep, but don't let both sync the same repository by themselves.
- If one feature is missing, open **Features** in Orbit's settings. A feature that needs another one stops together with it; switch the other one on first. A feature that is off has no icon, no command and no view on this device, but its records stay.
- On a phone there is no status bar. Open the views of Orbit from the menu of the page or from Obsidian's left sidebar, and look under **More** for buttons that don't fit into the row.

## The switch or the import stops

The bar at the top of the window **Switch Orbit plugins** says what is in the way; as long as it does, **Switch and reload** is hidden. **Details** shows the earlier plugins, their settings and drafts, and how the list of plugins may be shared.

| What is in the way | What to do |
| --- | --- |
| The list of plugins is shared between devices | In Obsidian Sync, turn off “Active community plugin list”, so that each computer keeps its own list. On a computer, **Update Orbit .gitignore rules** keeps `.obsidian/community-plugins.json` out of new commits. If Git tracks it already, a maintainer has to stop tracking it and leave the files on the devices |
| Unsaved text, or a sync under way | Save or close the open notes, let the sync finish, pause other sync programs, and press **Switch and reload** again |
| The installer finds `orbit-service` or `orbit-core-service` | Orbit cannot migrate this team vault directly. Leave the original vault intact and ask a maintainer to plan the upgrade using a full backup. Do not rename files to bypass the check. |
| The installer finds an old Personal store (`Orbit/store-v1.json` or `.orbit-personal-v1`) | Upgrade to the version of Orbit Personal named by the installer, open the vault once in Obsidian, then run the installer again. Do not rename files to bypass the check. |
| Items under **Needs review** | Find the file and the line that are named, and compare them with the reason beside them. Press **Reviewed, leave unchanged** once you have looked at it |

You can stop an import with **Stop import** and run it again later. It skips what is there already, lists what it can't take over cleanly, and never replaces a draft on this device.

If imported entries carry the wrong name, run **Open identity and devices**. Answer the question at the top with **I wrote that** or **Not me**, or do it later under **Advanced**, where **Take it back** undoes it. This changes only the name that is shown. It gives no rights, and an old approval doesn't extend to text written later.

## Devices and agents on other computers

Run **Open identity and devices**; on a phone, open **Identity and devices** in Orbit's settings.

- A device waits to be confirmed. Compare the comparison code on both devices. Press **It’s mine** for a device of your own, and **Not mine** if the codes differ. **Confirm as their device** appears only when you open the page from an entry of that one device and it belongs to somebody else; press it only when that person has shown or told you the same code. Until then it can write, and its own agents work, but requests between its agents and other devices are refused.
- An agent on another computer isn't listed or doesn't answer. Both devices have to have confirmed each other, the agent has to be on, and somebody has to have pressed **Allow requests** in its row under **Agents here** on the computer where it runs. Check with **Show the state of sync** that both computers are in step.
- **Paused for other devices** stands beside an agent. This device was removed on another one, or an old backup was put back; the bar at the top of the page says which. If the device is still yours, press **Confirm this device** there. Agents that are off stay off until you allow them again. A device that has removed this one lets it in again only after **Start anew…**, which gives it a new code that the others have to confirm. After that, **I wrote that** only puts your name on what you wrote before and gives no rights.
- The comments of your notes are missing in a team after a restored backup or a copied vault. Orbit has started this device anew by itself. Choose **Yes, confirm** at the top of the page: what you wrote counts as yours again, your earlier rules apply, and the comments return.
- A removed device still gets answers. Under **My devices**, Orbit names the devices that still let it in. Open Orbit there, so that they learn of it, and withdraw the access of the removed device to GitHub or Obsidian Sync.
- Orbit asks who uses this device. The local storage of Obsidian was cleared. You can read shared records while you decide. Your earlier name links your past work to you again, but private records, keys and drafts don't come back.
- `@Pi`, Claude Code or Codex doesn't work on a phone. These programs run on a computer. Ask from there, or ask the agent of your computer.
- Pi isn't signed in. On the computer, open **Other agent programs**, press **Check again**, run the command that is shown for your profile in a terminal, and press **Check sign-in**.

## AlphainO does not answer

Open **Agents** in Orbit's settings. The first sentence under **Model and accounts** says what is missing, with the button for it beside it.

| What it says | What to do |
| --- | --- |
| No account, no key, or a key that is refused | Press **Connect an account** or **Enter another key**; if the key only waits to be checked, press **Check again**. If the key storage of the system is locked, unlock it first. After a new key, Orbit asks for your consent again |
| You have not agreed yet | Press **Read and decide**. Each purpose has a consent of its own, and a new key, address, model or price needs a new one |
| No model, or a thinking level that it doesn't offer | Press **Choose a model** and take a level that is offered. Orbit never replaces it silently |
| The monthly limit is reached (`month-limit`) | Press **Change limit**, choose another model, or use a model server of your own, which the limit doesn't stop. The amount beside **This month’s usage** opens the single requests; those that broke off count with their highest estimate |
| The answer has no room | Raise **Maximum tokens per answer**, or set it to `0` so that the model decides. The thinking of the model counts as well. If a model can't keep to a limit, nothing is sent |
| Your model server doesn't answer (`unreachable`, `refused`, `no-list`) | Check that it runs and that the address is right, for example `http://localhost:11434`. If the list of models arrives but no answer, compare the name of the model letter by letter, and enter a key only if the server wants one |

## Only the notes arrive

This happens with Obsidian Sync when it carries Markdown files only.

1. Open **Sync and backup** in Orbit's settings on every device and press **Turn on “Sync all other types”** where Orbit offers it. Orbit's records are `.jsonl` files. Press **Save a separate copy on conflict** too. An agent can't do either for you.
2. Look at the excluded folders in Obsidian's Sync settings on every device. `Orbit-Ob/` must not be among them.
3. On a new device, let the first download finish before you write anything.
4. A single file that stays away may be too large: the Standard plan of Obsidian Sync carries files up to 5 MB. The program of Orbit itself is larger, so a phone needs [another way to get it](install.md#install-on-iphone-and-ipad).

## Git sync stops or holds files

On the computer, run **Show the state of sync** from the command palette. The page names the reason, and **Files that aren't in step** shows one for each file.

| Reason | What to do |
| --- | --- |
| Obsidian Sync is connected to this vault | In a team space, disconnect it. In a personal vault, turn Git sync off and use **Live backup with Git** beside Obsidian Sync |
| The repository isn't ready | The vault folder itself has to be the root of the repository, with a name and an email address, a remote, and a branch that has been pushed once. A clone needs the complete history |
| `Orbit-Ob` is ignored by Git | Remove the rule for the whole folder from `.gitignore` and keep the one for `/Orbit-Ob/private/` |
| A file is left out on purpose | Hidden files, private folders, files that Git ignores, files above 50 MB and files converted by Git LFS or a filter stay on this computer |
| You may not edit this folder | Press **Ask to edit**. The change waits here and is sent when the person in charge allows it, or you take the version of the others |
| Many files were deleted or put back to an older state | Look at the list, then press **Restore the files** or **Confirm the deletion**; for older states, **Use the server's version** or **Send these changes**. Only a person can do this. If files change while you read, look again |
| Your commits and those of the server have parted | **Keep my branch** leaves yours where they are. **Follow again** puts them on a branch whose name begins with `orbit-kept-` and goes on with the server; your files don't change |
| Sync is paused | Press **Resume sync** |

### Git converts line endings

Git for Windows changes line endings unless told otherwise. The files on the disk then differ from those in Git, and Orbit does not share them. Clone with `git clone --config core.autocrlf=false URL`. In a folder that is already cloned, close Obsidian and make sure that `git status` lists no modified file. Then run `git config --local core.autocrlf false` and `git checkout -- .`; without the second command every note looks changed.

## Private content is refused or has moved

In a team that uses Git, Orbit writes nothing private as long as it can't make sure that Git leaves the private folders out ([what it checks](privacy.md#private-work-in-a-team-that-uses-git)). On a phone or tablet this is always so. On a computer, it depends on the reason:

| Reason | What to do |
| --- | --- |
| The rule that ignores the folders is missing, and Orbit could not add it | Look whether `.git/info/exclude` can be changed, and whether a line such as `!Orbit-Ob/private/` in `.gitignore` brings the folders back |
| The clone lacks part of the history | Run `git fetch --unshallow` and reload Orbit |
| Git tracks private files now | A maintainer has to take them out of Git and leave the files themselves alone |
| The history contains private files | As long as it does, nothing private can be written in this repository. Don't delete files of Git by hand |

In other cases:

- Private and shared changes are refused together. Save the private change first, then the shared one without a link to anything private.
- An agent can't read a private file. Others could see its answer. Ask in a private chat, and don't move the file into a shared folder for it.
- A file that Git ignores has moved. **Sort Git-ignored files** has put it into the private folder, under the same path.

## Files are too large, or there is no room

- A private attachment can have 20 MB at most. With Obsidian Sync's Standard plan, files above 5 MB may stay on this device; Orbit tells you when a private file is that large.
- Before sync replaces a file, Orbit keeps the old version for 30 days, up to [a fixed amount](privacy.md#what-is-stored-where). If there is no room for another, it does not replace the file, and yours stays as it is. The oldest versions go by themselves after 30 days; there is no page yet to look through them or delete them. Make room if the disk is full, and don't delete Orbit's storage by hand.

## Export

| What you see | What to do |
| --- | --- |
| Obsidian's own PDF window opens | Turn on **Replace built-in PDF export** under **Writing and export**, or choose **Export…** in the menu of the note |
| The export stops because something is private or can't be checked | In a vault that you share with others, private notes are not exported; take the private note or attachment out. For Markdown, look at what goes along and press **Leave them out** if text of other notes is included |
| A warning about links to other notes | A link that opens in Obsidian contains the name of your vault and the path of the note. Press **Keep the text only**, or look first with **Preview linked notes**. Other forms are under **Links and saving**, in the row **Links to other notes** |
| Chinese, Japanese or Korean characters look wrong on Windows or Linux | Choose a font under **Fonts**, in the row **Chinese, Japanese, Korean** |
| A table or a line of code is cut off | Under **Page breaks**, make sure that **Shrink wide tables and formulas** and **Wrap long lines of code** are still on, or choose **Landscape** or **One long page** |
| The PDF looks different from the note | This is intended. Turn on **Print styles of the theme** if you want the look of your theme |

On a computer, unfold **Further choices** and **Options** to find these settings. On a phone or tablet, a PDF needs Obsidian `1.16` or later, contains one note with all its pages, and has no headers, footers or bookmarks. Word and Markdown files are saved in the top folder of the vault, and the copy of a private note in a private folder; a file of the same name is never replaced.

## Narrow windows and phones

- Make the sidebar or the window wider, or look under **More**. The export shows **Preview** and **Options** one at a time when there is little room.
- On a touch screen, press and hold instead of right-clicking. What a computer shows when the pointer rests on a folder, such as who may edit it, stands in the menu of the folder.
- To move a file on a phone, hold it and choose **Move to a folder…**.
- To change the width of the text, run **Make text wider**, **Make text narrower** or **Reset text width**, or set **Default text width** (700 to 1,700 pixels) under **General**.
- If a button still can't be reached, take a picture in a test vault and report it with the size of the window and the model of the device.

## Unreadable records and updates

Open **Maintenance** in Orbit's settings and press **Review problem**.

- **Update Orbit on this device** means that a newer version has written records which this one can't read. Your changes are safe. Under **Version and updates**, press **Check for updates**, install the new version, and press **Restart when idle**. Orbit then waits for running work and unsent drafts and restarts Obsidian. Never replace only one or two of the three program files. In a team, update all devices on the same day: **Decision format 2** is refused until every member has a compatible device, and **Store format** until every member and every device that was used lately can read it.
- For other unreadable records, update Orbit on the computer that wrote them. If that doesn't help, unfold **Advanced settings** and press **Rebuild** beside **Rebuild device caches**. This does not touch notes, drafts, settings or changes that have not been sent.
- To take back a change, press **Undo** in the notice, or undo it in the note. A value that somebody has changed since then stays. An agent can undo only its own changes, and what was erased for good doesn't come back.

## Reporting a problem

1. In Orbit's settings, open **Maintenance**, unfold **Advanced settings**, and press **Show** beside **Device log**.
2. Find the time of the problem and read the entries. They contain steps, times and counts, and no text, file names, addresses or keys.
3. Press **Copy for a report**. Orbit copies the entries and sends nothing.
4. [Support](../SUPPORT.md#before-opening-a-bug-report) says where to report it and what else to write. Report anything about private data or lost data to the security address there, not in public.
