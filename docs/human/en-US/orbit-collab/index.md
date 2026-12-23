---
added: 2026-11-15
updated: 2026-12-23
---

# Start with Orbit in Obsidian

English | [简体中文](../../zh-CN/orbit-collab/index.md) · [All documents](../../../README.md)

> [!CAUTION]
> An agent wrote this guide from the source code. No person has reviewed it yet.

Orbit in Obsidian Team makes an Obsidian vault the common workplace of a team. Everybody has the whole vault on their own computer, and Git carries the changes from one computer to the others; Orbit needs no server of its own. The notes stay ordinary Markdown files. Agents can work in the same vault, with the rights of the member who runs them.

## What you need

- A computer with macOS, Windows or Linux, and Obsidian 1.14 or newer.
- Git 2.38 or newer. Orbit Sync shares the vault with it.
- An account on GitHub. Orbit knows you by your login there, so you need it also when you work alone.

## Join a team

The vault of your team already holds Orbit and its settings. You install nothing.

1. Ask a maintainer for access to the vault's repository on GitHub, and clone it to your computer.
2. In the folder of the vault, tell Git who you are. GitHub shows this address in your email settings:

```sh
git config user.email "<id>+<login>@users.noreply.github.com"
```

3. In Obsidian, choose “Open folder as vault” and then “Trust author and enable plugins”.

If the status bar then shows **Orbit · Set up identity**, [Your name](pages.md#your-name) says what is missing. [New versions of Orbit](updates.md) and changes of the team's settings come with the sync.

## Install Orbit in your own vault

1. Orbit knows you only in a vault that is a Git repository. Open a terminal in the folder of the vault, run `git init` if it is not one yet, and tell Git who you are, with the same command as [above](#join-a-team).
2. Open the vault in Obsidian once, so that the installer can find it. Then quit Obsidian.
3. On the [releases page](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases), open the newest entry named “Orbit in Obsidian Team”. Download `orbit-installer-macos-linux.zip`, or for Windows `orbit-installer-windows.zip`, and unpack it.
4. Start the installer and choose your vault. How you start it depends on the entry: GitHub marks a development build as “Pre-release”.

| System | A full release | A “Pre-release” |
| --- | --- | --- |
| macOS | Double-click `Install-Orbit.command` | Run `bash install.sh --pre` |
| Windows | Double-click `Install-Orbit.cmd` | Run `.\Install-Orbit.cmd -Pre` |
| Linux | Run `bash install.sh` | Run `bash install.sh --pre` |

“Run” means: open a terminal in the unpacked folder and enter the command. On Linux the installer needs `curl` and `python3`.

5. Open the vault in Obsidian. If it asks, choose “Trust author and enable plugins”. If it does not ask, look in Obsidian's settings whether “Community plugins” are turned on.

- If the installer says that there is no release, you have started it without `--pre`. Then it looks only for full releases.
- It compares every download with the checksums of the release. Your settings and your other plugins stay as they are. If a step fails, it puts everything back.
- To update, run it again. To remove the plugins, run it with `--uninstall`. Their settings and your notes stay.
- If the repository is private, sign in first with `gh auth login`, or put a token into `GITHUB_TOKEN`.
- It refuses the vault of a team, where the plugins come with Orbit Sync, and a vault that runs the Personal edition.

To share the vault with others, go on with [Set up a team vault](maintainers.md#set-up-a-team-vault).

### Options of the installer

| macOS and Linux | Windows | What it does |
| --- | --- | --- |
| `--vault <folder>` | `-Vault <folder>` | Takes this vault without asking |
| `--pre` | `-Pre` | Takes development builds too |
| `--version <version>` | `-Version <version>` | Takes exactly this version |
| `--dry-run` | `-DryRun` | Checks the downloads and shows what would change, but changes nothing |
| `--downgrade` | `-Downgrade` | Allows an older version than the one in the vault |
| `--offline <folder>` | `-Offline <folder>` | Takes the files of a release from this folder, not from GitHub |
| `--yes` | `-Yes` | Asks nothing. If you have several vaults, name one with `--vault` |
| `--uninstall` | `-Uninstall` | Removes the plugins |
| `--team-vault` | `-TeamVault` | For [maintainers](maintainers.md#release-a-plugin): replaces the plugins of the whole team |

## The first day

When you are new, **Getting started** opens by itself shortly after the start; in a team it waits until the first sync is done. It lists the first steps and ticks each one that is done. **Show me around** leads you through the window. If you do not want to share your own vault yet, choose **Work alone for now**.

Orbit speaks Chinese at first. For English, open the settings of Orbit Identity and change **Language**, which is called 语言 there.

| Where | What you find |
| --- | --- |
| Left sidebar | The files, in panes: files for people above, files of agents and plugins below |
| Ribbon at the left edge | Buttons for the Board, the notifications, the comments and GitHub |
| Right sidebar | The notification inbox, and the comments on the page in front. Obsidian's own tabs, such as “Backlinks” and “Outline”, are closed at first. Open one and click in it, and it stays |
| Top of a page | Who wrote it, who is in charge of it, and who reviews it |
| Right edge of a page | Its comments and its edit history |
| Status bar at the bottom | Your name, how much waits for you, and when the vault was last synced |

Things to try:

| Try this | Read more |
| --- | --- |
| Write in a page. A few seconds later the others have it; you need not save or send anything | [Your name and your pages](pages.md), [Sync](sync.md) |
| Click the bell and see what waits for you | [Notifications](notifications.md) |
| Select a passage and comment on it | [Comments and edit history](comments.md) |
| Open the Board and click **New task** | [Tasks and the Board](tasks.md) |
| Type `/vote` in a page when the team has to decide something | [Decisions and page reviews](decisions.md) |

Good to know:

- Everybody who has the vault can read everything in it. What is for you alone belongs in the folder `私有` at the top of the vault. It never leaves your computer.
- If you may not edit a page, a bar above the text says who is in charge: see [When you may not edit a page](pages.md#when-you-may-not-edit-a-page).
- Before you use Git yourself in the vault, [pause the sync](sync.md#pause).
- If things that you have already read look unread again, check the date and time of your computer. The marks come back when its clock is right.

## What each plugin is for

| Plugin | What it does | Guide |
| --- | --- | --- |
| **Orbit Identity** | Knows who you are. Notes who wrote a page and who is in charge of it, and shows whether you may edit it | [Your name and your pages](pages.md) |
| **Orbit Sync** | Sends your changes to the others and fetches theirs. Joins both when two people edit one page | [Sync](sync.md) |
| **Orbit Split View** | Divides the file list into panes. Moves, archives and brings back files | [Files and folders](files.md) |
| **Orbit Board** | Shows the tasks from all notes as a list, a table, a board or a whiteboard | [Tasks and the Board](tasks.md) |
| **Orbit Comments** | Holds discussions beside the text, and shows who changed a page | [Comments and edit history](comments.md) |
| **Orbit Decisions** | Lets the team vote in a page | [Decisions and page reviews](decisions.md) |
| **Orbit Notify** | Tells you what waits for you and what is new, and shows what the whole team did | [Notifications](notifications.md), [Team activity and statistics](activity.md) |
| **Orbit Projects** | Shows issues and pull requests from GitHub beside your notes, and publishes pages there | [Projects and GitHub](projects.md) |
| **Orbit Cards** | Shows links as cards: posts on X, items on GitHub, web pages | [Cards and diagrams](cards-and-diagrams.md) |
| **Diagrams** | Gives diagrams the colours of your theme, and draws heatmaps and folder maps | [Cards and diagrams](cards-and-diagrams.md#diagrams) |

Orbit Board, Orbit Comments, Orbit Decisions and Orbit Notify need Orbit Identity. Each of the other 5 can also work alone, in a vault that is not a team's.

## Where to go from here

- You look after the vault of a team: [For maintainers](maintainers.md).
- An agent works with you: the [bridge reference](../../../agent/orbit-collab/agent-bridge-reference.md) lists what it can ask Orbit to do.
- You work alone and want neither Git nor an account: the [Personal edition](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.md).
- You look for something else: [all documents](../../../README.md).
