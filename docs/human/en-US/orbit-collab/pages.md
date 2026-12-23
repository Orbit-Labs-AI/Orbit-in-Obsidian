---
added: 2026-12-23
---

# Your name and your pages

English | [简体中文](../../zh-CN/orbit-collab/pages.md) · [Contract](../../../agent/orbit-collab/contract/people-and-pages.md)

> [!CAUTION]
> An agent wrote this guide from the source code. No person has reviewed it yet.

Orbit Identity knows who you are, notes at the top of each page who wrote it and who is in charge, and shows whether you may edit it. This page explains these things, and how to set the width of the text.

## Your name

Orbit takes your GitHub login from the Git settings of the vault. There is no other sign-in, and your e-mail address is not stored. When Orbit knows you, the status bar shows **Orbit · {name}**.

If the status bar shows **Orbit · Set up identity**:

1. Click it, and open **How identity works**.
2. Copy the command. Put in your own address, which ends in `@users.noreply.github.com`; GitHub shows it in your email settings.
3. Run the command in the folder of the vault, and choose **Refresh identity**.

| You want to | Do this |
| --- | --- |
| Change the name that others see | Click your name in the status bar, enter the new one under **Alias** and save |
| See who is in the team | Run **Open identity and collaboration status**. A click on a member shows how many tasks are open and leads to them |
| Know what is wrong | Click **Orbit · Needs attention**. The dialog names each problem and what to do. **Open at the line** leads to a damaged line in a note |

- Others mention you with `@` and your name, or with `@{Alice Chen}` if the name has a space. Your earlier names go on working, and nobody else can take them.
- To mention somebody, type `@` in a page or a comment and choose from the list. `@all` stands for everybody. A click on a name in a page shows this member's tasks on the Board.
- Your folders for tasks and weekly reports get the new name too, and the links to them follow. While **Orbit · {name} · Folders pending** is shown, Orbit still tries.
- You may move these folders within the vault. Leave the file `orbit-member-folder.json` in them: Orbit knows them by it.
- When you change the account in Git, Orbit notices it as soon as you come back to Obsidian. If a dialog with your text is open then, it hides the text and says whose it is. The text shows again when your account is back, as long as the dialog stays open.

### Your first steps

When you are new in a team, **Getting started** opens by itself. It lists a few steps and ticks them when they are done. **Show me around** leads you to the parts of the window; you can stop at any time and go on later. Both are also in the settings, under **New members**.

## The top of a page

| Property | What it says | Who fills it in |
| --- | --- | --- |
| `added`, `updated` | When the page was made and last changed | Orbit |
| `Author` | Who has written on it; `agent` stands for an agent | Orbit, or you |
| `Owner` | Who is in charge of it | Orbit: whoever makes the page |
| `Agent` | Which agents worked on it | The agents |
| `Reviewer` | Who should review it | You; at first it is the one who made the page |
| `Types` | What it is, such as `Plan` or `Meeting` | You |

- When you make a page in Obsidian, these properties are there at once. When you edit the text of a page, you join `Author`, and `updated` becomes today. If you undo your edit, this goes back too.
- Pages from a pull or an import stay as they are until you edit them. In pages for agents Orbit only sets the dates. It writes nothing in the archive, in private folders and in templates.
- To add people, click the + in the field; to take somebody away, click the × at their circle. A click on a circle lets you choose again. In `Owner` you choose one person.
- **Create attributed Markdown note** asks for title, folder and further authors before it makes the page.
- **Normalize document properties** puts the properties of a page in order. It guesses nothing and tells you what is missing.
- If Orbit says that a page got no properties in time, add them by hand. Your text is safe.

## Who is in charge

The person in `Owner` is in charge of a page. This person or a maintainer can hand it to somebody else: click the circle in the field. While a page has no owner, its authors can choose one.

The maintainers name the people who are in charge of a folder. Right-click a file or folder and choose **Owners and permissions…**, or run **Owners and permissions of this note**. You see who is in charge, who may edit, what the duty is, and from which folder this comes. **Edit history** shows who has changed what there; **View changes** opens a change.

To show who is in charge of which folders in one of your pages, write this block. You can leave the folder out:

````md
```orbit-access
Projects/
```
````

## Restrict a page

Right-click your page and choose **Set priority and permission**.

| Choice | Who may edit the page |
| --- | --- |
| **Team can edit** | Everybody who may edit in this folder |
| **Participants only** | You, the people to whom the page is assigned, and the editors that you choose |
| **Only the owner** | You |

- The maintainers and the people in charge of the folder can always edit the text. Everybody can read the page: keep confidential things in the private folder.
- Only the owner and the maintainers can restrict a page. If it has no owner, choose one first. The priority can be changed by everybody who may edit the page.
- The status bar then shows the priority and a lock. A click opens the same dialog.
- If you move the page into the private folder, it is deleted for the team, and nobody learns its new name from Orbit. While it is there, it takes no comments, and no task or vote can link to it. The same holds for a folder that Git ignores. Its restriction and priority come back when you move it back in Obsidian. Obsidian itself may write the new name into notes that link to the page.
- The restriction stays when you rename or move the page and when it gets a new owner. If you hand it over, nobody gets more rights than before; the new owner can choose anew.
- Somebody to whom only the former owner had assigned a restricted page keeps it on the Board, but cannot edit it at first. The new owner finds them in the same dialog under **Waiting for the owner** and chooses **Confirm**, or takes them off.
- If the dialog says that others can still edit, your team only shows its rules and does not enforce them yet.
- If somebody else changed the same settings meanwhile, you see their values. Look at them and save again.

## When you may not edit a page

A bar above the text then says who is in charge.

| The bar shows | What it means |
| --- | --- |
| A lock | The text, the properties and the name are read-only for you |
| **A notice only for now** | Your team only shows its rules. You can edit, but better ask first |

**Ask to edit** gives the first person in charge a task on the Board. It gives you no right: this person changes the rule, or makes the change for you.

- Just after the start a page can be read-only until Orbit has read the rules. That ends by itself.
- If all pages are read-only, Orbit does not know who you are. See [Your name](#your-name).
- What you change in such a page with another program stays on your device and is not shared. Orbit Sync lists it.

## The width of the text

- If your team shows the slider in the status bar, drag it. A click on the number goes back to the default. Every device keeps its own width.
- **Make text wider**, **Make text narrower** and **Reset text width** do the same.
- To give one page its own width, add the property `editor-width` with a number from 0 to 100: 0 is 700 pixels wide, and each step adds 10.

This works while “Readable line length” is on in Obsidian's settings for the editor.

## Commands

| Command | What it does |
| --- | --- |
| **Open identity and collaboration status** | Shows you, the team and what needs attention |
| **Refresh Git identity and collaboration records** | Asks Git who you are, and reads the shared records again |
| **Edit my alias** | Changes your name |
| **Create attributed Markdown note** | Makes a page with title, folder and authors |
| **Normalize document properties** | Puts the properties of this page in order |
| **Normalize all document properties** | Shows what would change in all pages; a maintainer can apply it |
| **Set document priority and permission** | Opens the dialog for this page |
| **Owners and permissions of this note** | Shows who is in charge, and the history |
| **Archive this document with what belongs to it** | Moves the page into the archive, with its tasks, comments and pictures |
| **Restore this archived document with what went with it** | Brings an archived page back, with all of that |
| **Make text wider** | One step of 50 pixels |
| **Make text narrower** | The same in the other direction |
| **Reset text width** | Goes back to the default |
| **Open the getting started guide** | Opens **Getting started** |
| **Show me around: a tour of the interface** | Starts the tour, or goes on with it |
| **Show my reminders** | Lists your reminders |
| **Rebuild caches and clean up** | Removes leftovers on this device after you confirm |

## Settings

In a team most of these come from the maintainers; what you may not change is locked.

| Setting | What it does |
| --- | --- |
| **Identity** | Group |
| **GitHub identity** | Asks Git again; opens the list of members |
| **My alias** | Changes your name |
| **Language** | The language of all Orbit plugins |
| **New notes** | Group |
| **Automatically record document authors** | Fills in the properties of your pages |
| **Attribute new notes from the folder menu** | Adds **New attributed Markdown note** to the menu of folders |
| **Default new-note folder** | Where **Create attributed Markdown note** begins |
| **Reminders** | Group |
| **Enable local reminders** | Shows reminders on this device |
| **Text width** | Group |
| **Show the text width slider** | Shows the slider in the status bar |
| **Team default width** | For devices without a width of their own |
| **Slider length** | In pixels |
| **Member folders** | Group |
| **Member root** | Where a new member folder is made |
| **Weekly folder** | Where a new folder for weekly reports is made |
| **New members** | Group |
| **Getting started** | Opens the guide or the tour |
| **Full guide page** | Your team's own guide, which **Full guide** opens |
| **Privacy** | Group |
| **Additional excluded folders** | Orbit Identity leaves the pages there alone |
| **Save settings** | Saves everything above |
| **Team decisions** | Group |
| **Tie-breaker** | Who decides when a vote is tied |
| **Decision format 2 (editing and links)** | Lets owners change a running vote |
| **Store layout** | Where the shared records are |
| **Move the store** | Moves them; for the tie-breaker |
| **Owners and permissions** | Group |
| **Enforce the rules** | Locks what somebody may not edit; for maintainers |
