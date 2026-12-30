# Chapter 7: Interface, settings and first steps

English | [简体中文](07-ui-design-layout-onboarding.zh-CN.md)

Run **Open the guide** from the command palette to learn your way around Orbit. To change the language, text width or file list, use **Find in settings**. You can enter the problem you see, even if you don’t know the setting’s name.

<!-- markdownlint-disable MD033 -->
<!-- picture: everywhere -->
<p align="center">
  <img src="../assets/readme/plate-everywhere-en.png" alt="Three windows. Top left: the settings search with “Link cards don’t appear”; it says that this device stays offline for link cards and offers the button “Go online”. Bottom left: the page Today with the guide card “New task”, step 1 of 2, which points at the button of the same name. Right: the same tasks on a phone." width="100%"><br>
  <em>Here the link card feature is on, but this device is offline for cards. Searching for the symptom reveals the setting to check.</em>
</p>
<!-- markdownlint-enable MD033 -->

## The modules of this chapter

| Module | What it does | Can it be switched off | Read more |
| --- | --- | --- | --- |
| [UI kit (`ui`)](#ui-kit-ui) | Provides shared controls, language and appearance. | No; every view needs it | [Make Orbit fit you](../guide/settings.md#language-look-and-text-width) |
| [Window layout (`layout`)](#window-layout-layout) | Controls text width, the ribbon, status bar, startup views and tabs. | Yes | [Make Orbit fit you](../guide/settings.md#what-opens-at-the-start-and-what-stands-around) |
| [Split view (`split`)](#split-view-split) | Separates your files from agents’ files without moving them. | Yes | [Arrange the file list](../guide/panes.md) |
| [Settings (`config`)](#settings-config) | Finds settings and explains whose choices apply. | No; every module keeps its settings here | [Make Orbit fit you](../guide/settings.md) |
| [Diagnostics and maintenance (`system`)](#diagnostics-and-maintenance-system) | Provides guides, checks for problems and manages updates and cleanup. | Yes | [Start with Orbit](../guide/start.md) |

## How they work together

He Yu keeps the station’s survey notes on a laptop. From the Orbit control at the bottom right she can open the board, Inbox or settings. On a tablet, the board and Inbox are in the left sidebar. On a phone, they’re in the bottom-right menu.

On her first visit to the board, a guide card highlights the layout controls. She skips it to finish the report. Later, in **Module guides**, she can replay the board guide from the beginning without resetting any other guide.

The report is hard to read in a narrow column. She clicks the text width control in the status bar and drags the slider in the panel. The note widens on her laptop. The setting stays on that device, so nothing changes on her phone.

```mermaid
sequenceDiagram
    participant Yu as He Yu
    participant Board as Board
    participant Guide as Guide
    participant Layout as Window layout
    Yu->>Board: Open the board on the laptop
    Board->>Guide: Show the layout controls on first entry
    Yu->>Guide: Skip the card
    Guide-->>Board: Remember this guide as seen here
    Yu->>Guide: Replay the board guide
    Guide-->>Board: Highlight the first control again
    Yu->>Layout: Open the width panel and drag the slider
    Layout-->>Yu: Adjust the report on this device only
```

## UI kit (`ui`)

Orbit views share buttons, menus, dialogs, tables, timelines, segmented controls and pickers for dates, people and tasks. The UI kit has no page of its own. Its language and appearance settings are under **General**.

**Interface language** follows Obsidian by default. Choose **Simplified Chinese** or **English** to switch Orbit immediately, including the guide. Open views, dialogs and drafts stay in place. Orbit does not translate notes or existing exports.

Orbit keeps your theme on installation and update. A one-time prompt offers **Try it** and **Undo**. Later, use **Look of the window**, **Use Orbit's own look** or **Go back to my own theme**. Orbit’s light and dark styles follow Obsidian. Orbit leaves theme files you’ve edited intact.

### Loading, drafts and keyboard controls

Orbit views can display their controls while content loads. If loading fails or times out, use **Retry**. An error in a single row can appear in place without hiding its neighbors. If a save is refused, look for the prompt offering to recover the unsent text after the window closes.

Orbit’s shared views retain filters, searches, open details and drafts when you move or reopen a tab or switch languages. Escape closes the top overlay. On a phone, pull a sheet down to close it. Comments and quotes display Markdown, escape inline HTML and block remote images and unsafe addresses. The date picker accepts plain words, shortcuts or a calendar selection and waits for you to confirm.

### Navigate in the same tab

The page header groups views, search and tools. Going back restores the page and filter without replacing notes or pinned tabs. Controls normally fit in two lines, one on a phone. Look under **More** for actions that don’t fit. Computers also provide shortcuts in the status bar.

### What an agent can do

An agent can suggest a change of appearance. You confirm it. Only a person can use **Go to the newest message** to focus the latest message and act on it with the keyboard.

| Purpose | Operations |
| --- | --- |
| Change the look of the window | `ui.set-look` |
| Remember the theme to go back to | `ui.update-look` |

Input, results and refusals are in the [UI kit reference](../reference/ui.md).

### Alone and on a phone

A personal workspace has no team roster, assignment controls or team sign-in prompts. Optional services and agent programs may require their own accounts. A phone has one window, so tabs can’t move between windows. Pages can still reopen after a restart or language change.

## Window layout (`layout`)

Find **Window layout and tabs** under **General** in **Advanced settings**. On a computer, the status bar also provides a text width control and, in a personal workspace, a shortcut to this dialog.

<!-- markdownlint-disable MD033 -->
<!-- picture: layout -->
<p align="center">
  <img src="../assets/readme/plate-layout-en.png" alt="Three windows. Left: the file list in two parts; the upper one shows the folder “Autumn survey” with its notes, the lower one, Agent, shows the folder “Agent files” with 7 notes. Top right: “Notes open on Station desktop” with the 3 notes that were left open there and the buttons “Open alongside” and “Replace open tabs”. Bottom right: three settings, the look of the window, set to Orbit, the default text width set to 700 px, and the default due date of new tasks set to 7 days." width="100%"><br>
  <em>A personal workspace can offer eligible notes from another device. Opening them alongside your current tabs keeps your work in view.</em>
</p>
<!-- markdownlint-enable MD033 -->

**Default text width** sets a maximum of 700 to 1700 px on this device. Narrow windows still constrain the text. A note with `editor-width` keeps its own width. The status bar panel previews changes and shows the current value. You can also use **Make text wider**, **Make text narrower** and **Reset text width**. A reset takes effect even if the slider is still saving.

### Status bar, ribbon and startup

The status bar lists enabled modules’ actions in order and puts overflow under **More**. In **General**, use the advanced **Status bar items** setting to hide entries on this device. Their commands remain available in the command palette. Disabling a module removes its ribbon icons. The status bar still works with a keyboard if Window layout is off.

In **General**, expand **Advanced settings** and find **Window**. Under **My startup views and notes**, choose which notes and views open at startup, in what order and where. In a team workspace, your list stays on this device.

Only maintainers can edit **Team startup recommendation**. Your personal startup list still opens independently. The team list opens automatically only on first use if Obsidian has not saved a layout for the vault. Otherwise, open the team list in **Window**, alongside **Window layout and tabs**.

On a computer without a saved layout, Orbit also adds right sidebar views that need no input once. **Default right sidebar tabs** lets you review and reset the default tabs. You can undo this reset without applying a previous layout.

### Team layouts and personal tabs

A team maintainer can publish or delete a sidebar layout. A new suggestion appears in a single prompt, **Window layout and tabs** and the command palette. Nothing changes unless you accept. Applying a layout saves open editors, preserves local sizes and collapsed sections, and can be undone. **Keep current personal sidebar layout** dismisses the offer. Before deleting a layout, Orbit checks that it hasn’t changed.

When a personal workspace syncs private records, **Window layout and tabs** can offer up to 40 Markdown tabs from another device. It skips private notes, notes of unknown sharing status and notes missing here. **Open alongside** adds tabs; **Undo** removes the additions. **Replace open tabs** first checks for active drags and unsaved drafts and refuses if either is present. Team workspaces don’t hand off tabs, since the record could expose your open notes to other members.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Text width | `layout.set-text-width`, `layout.reset-text-width` |
| Start-up views and notes | `layout.set-startup-views`, `layout.open-startup-views` |
| Ribbon, status bar and the state of the window | `layout.set-ribbon-prefs`, `layout.status`, `layout.save-device-state` |
| Share and apply team layouts | `layout.publish-team-layout`, `layout.list-team-layouts`, `layout.apply-team-layout` |
| Tabs from another device | `layout.save-tab-handoff`, `layout.list-device-tabs`, `layout.open-device-tabs` |
| Default side tabs and the dialog | `layout.reset-sidebar-defaults`, `layout.open-offers` |

Input, results and refusals are in the [window layout reference](../reference/layout.md).

### On a phone or tablet

Phones and tablets have no default sidebar tabs, team layouts or status bar. Adjust text width in settings or the command palette.

## Split view (`split`)

The split view is the file list of Orbit. It stacks Obsidian's own file lists in the sidebar as panes: pinned folders, your files and the agents' files. No file moves on disk to appear in one pane or another. **How files are listed** in the settings of **Files** chooses three panes, two lists one above the other, or Obsidian's own single list. The header of the sidebar and the command palette switch between panes and one list without losing the pane heights. A pane without files is not shown, except the one that receives what no other pane holds.

### Human and Agent file sections

Every file belongs to one of two sections, **Human section** or **Agent section**, and the panes and the sidebar use the same assignment. The commands **Put this file into the Agent file section** and **Put this file into the Human file section** change it without moving the file. Several selected items change in one step, which can be undone. Agent logs and Agent notes stay collapsed in the Human panes until **Show or hide Agent logs** or **Show or hide Agent notes** reveals them, for a pane or for a folder.

Choose **Why this file section?** in the Orbit menu of a file or folder to see the section and the reason that applies to this item. The explanation distinguishes a choice or rule on this device from one for the entire vault. It leaves the item and the rules unchanged.

Rules decide the rest. **Device section rules** sends matching paths to the Agent section; a leading `!` sends them to the Human section. `AGENTS.md` is the rule a new device starts with. Rules only control where a path is listed; they do not move files. **Where file section moves save** decides whether a change becomes a vault rule that every device follows or stays on this device. A path that is not confirmed as shareable stays on this device in any case.

Files that begin with a dot start in the Agent section because programs write most of them. They appear only when you ask, and only on a computer. Even then, protected folders such as `.git`, `.obsidian` and `.trash` stay hidden.

### Panes, moves and history

A pane can be created, renamed, reordered or hidden in **Manage panes**, and top-level folders can be assigned to it; a folder that is reassigned takes its contents along. Folder icons beside the name of a pane limit it to one folder. A pane collapses to one row, and dragging a divider saves both heights on this device. With a keyboard the dividers can be focused and resized, and a screen reader is told what changed.

When files are moved, Orbit checks rights for the destination and every item inside before starting and at each step. It updates links to the moved files and never overwrites an existing file. If a move is interrupted, Orbit does not decide on its own after a restart: it asks whether to finish the remaining moves, undo those already made or leave things as they are. Dragging between panes behaves the same way. On a phone, hold an item and choose **Move to a folder…**.

**Undo the last action in Files** reverses an eligible move, section change, mark or device-rule edit. It leaves files in place if moving them back would overwrite another file. The history of this device keeps named snapshots that can be restored.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Open and read the file list | `split.open-files`, `split.status`, `split.list-panes`, `split.inspect-path` |
| Panes | `split.update-pane`, `split.scope-pane`, `split.toggle-pane`, `split.set-sort`, `split.expand-all`, `split.toggle-unified` |
| Sections and marks | `split.switch-section`, `split.mark-kind`, `split.toggle-kind-visibility`, `split.follow-paths` |
| Rules | `split.update-rules`, `split.apply-local-rules`, `split.move-device-rules-to-vault`, `split.undo-device-change` |
| Move and copy files | `split.move`, `split.copy`, `split.open-folder-picker`, `split.continue-move`, `split.undo-move`, `split.undo-last`, `split.reveal`, `split.create-in-pane` |
| History and snapshots | `split.list-history`, `split.open-history`, `split.create-snapshot`, `split.restore-snapshot`, `split.restore-step`, `split.undo-last-change` |
| Take over what the old Split View kept | `split.import-rules`, `split.keep-previous` |

Input, results and refusals are in the [split view reference](../reference/split.md).

### Alone and in a team

In a team workspace, a maintainer can save a section change for paths confirmed as shareable to the vault so every device uses it. Device-only changes stay here, as do private or unclassified paths. The signed-in member’s folder opens automatically. A personal workspace applies the same rules without member folders. On a phone, drag dividers with a finger. Put files into the vault folder with the Files app instead of dragging between panes.

## Settings (`config`)

Orbit has one entry in Obsidian’s settings. It contains **General**, **Features**, **Sync and backup**, **Files**, **Writing and export**, **Notifications**, **Maintenance**, **Agents**, **GitHub** and **Identity and devices**. Team workspaces also have a **Team** page. On the home page, **Agents** is under **Models and automation**. Section headings use a heavier weight than setting names. Each setting has an explanation below its name. On narrow desktop windows, a page uses the full settings pane. The back button returns to the list.

Changes are saved in place. Search opens settings even under **Advanced settings** at the end of a page. You can re-enable a disabled module here. Each installed module defines the location, order and wording of its settings. Unconfirmed changes remain drafts for the same person and are not applied automatically.

### Search settings or describe a problem

**Find in settings** in the command palette opens settings with the cursor in **Find**. It accepts a name or phrase in either language, pinyin, a former name or a typo, and lists settings, pages, features and the actions available now. An available, unlocked setting shows its value and scope and can be changed there. A result that belongs to another device explains where to use it. Obsidian’s own settings search finds setting names and aliases, but not every Orbit action.

Describe the problem in **Find**, such as **I can't see the comments** or **A file is missing from the file list**. Orbit checks the declared causes in order, names the first one that holds and offers its fix. A matching setting name still comes first and its settings remain available. Complaints and their causes are declared in one place.

### Layers, locks and the first page

A setting can have a team, personal and device value. Its row names which value applies, who set it and when, who locked it, and offers to restore your own value. A locked team value overrides device and personal choices. Otherwise, where allowed, the order is device, personal, team, then default. Members see team-only settings as read-only; maintainers can change them and lock or unlock supported settings. When two maintainers change settings together, Orbit merges key by key and reports only conflicting keys. Settings whose names refer to secrets or executables, and settings holding a device path, are never shared.

On a new device, Orbit can show a first-start page that says where to find Orbit and links to the guide. It does not show the welcome page after an upgrade from an earlier Orbit or when module guides are off. Later, settings marked for the first page can bring it back once, or once more if Obsidian ends before you close it.

In builds with usage reporting, reporting is off by default. Orbit records that you have closed the page that explains it, and sends data only if you turn reporting on.

If device settings are damaged, Orbit tries a verified backup. If a read fails or no usable copy remains, reopen the workspace before changing those settings. A damaged entry is set aside; the last valid value in each layer stays until you reset it.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Change a setting for the team, for a person or for this device | `config.update` |
| See which settings the first page still has to show | `config.begin-start` |
| Share Obsidian settings with the team, keep or give up this device's own appearance | `config.share-obsidian`, `config.save-appearance-state`, `config.revert-appearance` |

Recording that the first page was shown is the person's: `config.finish-start` refuses an agent when settings stood on the page. Switching a module on or off is described in [Chapter 1](01-architecture-kernel-store.md#switching-a-module-off).

Input, results and refusals are in the [settings reference](../reference/config.md).

### Alone and on a phone

In a personal workspace the team pages and their search words are not there. Personal settings can follow the synced workspace to your other devices. On a phone, the actions of an account stand under **More**, and the choice of how this device stays in step is kept on the device itself.

## Diagnostics and maintenance (`system`)

This module handles two kinds of work. One is the guide: the pages you read inside Orbit, the first steps above its first page, the tour of the interface and the card that shows the controls of a module the first time it opens. The other is the check: what needs your attention, the log of this device, updates and clean-up. You meet the first in the **Guide** view and on the first page, the second in the status bar and under **Maintenance**.

<!-- markdownlint-disable MD033 -->
<!-- picture: first-steps -->
<p align="center">
  <img src="../assets/readme/plate-first-steps-en.png" alt="Two windows of Orbit. Left: the Guide page. One of the four first steps is done, the next one is “Comment on a note” with the button “Write a comment”, and the chapters of the guide stand below. Right: the task list with the guide card “Search and filter”, step 2 of 5, which points at the search button and offers a back arrow and “Next”." width="100%"><br>
  <em>The guide works offline, and the module guides explain each place on your own tasks, as often as you like.</em>
</p>
<!-- markdownlint-enable MD033 -->

### The guide, the first steps and the tour

Run **Open the guide** to read the built-in guide offline in Orbit’s interface language, which follows Obsidian by default. **Search the guide** looks through titles, questions, headings and text. Links lead to another page or back. In a personal workspace team pages are not shown, and a link to one leads to the common page it adds to. In a team workspace **Team guide** opens the team’s own guide note when a maintainer has set **Guide note**.

**First steps** stands at the top of the guide home: write down a task, comment on a note, find a setting and look around. In a team workspace, entering your name and keeping in step with the team come first. Only the next step explains itself and has its button; **Read how** appears only where a related guide is available. A step counts as done from your records, not from a tick. The list stays expanded until the available task and comment steps are complete.

Under **Look around**, choose **Start the tour**. Its card points at **The board**, **The inbox**, **Comments** and **Decisions** one after another, and stays open while you try the place. It skips what cannot be opened here: a module that is off or a team-only place. Closing the card stops the tour; start it again to continue where you stopped. Progress stays on this device and survives restarts.

### The card on first entry

On supported screens, the first time a module opens on this device, a floating card points at its main controls one at a time and explains each one. You can move through the steps and go back to an earlier one. Skipping closes the card at once. A button on the card opens the guide page that explains the step. You can turn module guide cards off on this device in one step; **Module guides on first entry** under **General** → **Advanced settings** turns them on and off at any time.

A step whose control is not on the screen is passed over, and so is a step that only applies to a team. Finishing or skipping the guide marks the module as seen on this device; closing the window may not. Some dialogs have guides of their own. **Module guides** on the guide page replays any of them, and **Reset all guides** clears the record, so each card comes back the next time its module opens. A running tour or another blocking overlay can delay a card.

<!-- markdownlint-disable MD033 -->
<!-- picture: onboarding-trigger-flow -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/onboarding-trigger-flow-en-dark.svg">
    <img src="../assets/readme/onboarding-trigger-flow-en-light.svg" alt="The first time the board is opened, a frame marks the layout buttons and a card explains the board controls step by step. After you finish or skip it, the card does not return on that device; start it again from the guide." width="100%">
  </picture><br>
  <em>A guide card appears on its own only the first time you enter a place, and you can finish or skip it at any time.</em>
</p>
<!-- markdownlint-enable MD033 -->

| Where it opens | What the guide shows | Guide page |
| --- | --- | --- |
| The board | switch the layout, search and filter tasks, arrange and sort them, create a task and keep the views you use | [Arrange the board](../guide/board.md) |
| The dialog of a task | edit the title, state and priority, set a due date and repeat, add subtasks and prerequisites, link notes, and finish or archive the task | [Keep track of tasks](../guide/tasks.md) |
| The dependency graph of the board | open the dependency graph, inspect a node, link prerequisites and subtasks, and move and zoom the plane | [See what holds up what](../guide/plan.md) |
| The comments sidebar | select words to comment, write and mention with @, switch between the margin and the sidebar, and resolve a thread | [Comment on a note](../guide/comment.md) |
| The list of reviews | see the review status, see what changed, approve or request changes, and ask for a review in a team | [Have a note approved](../guide/review.md) |
| The list of decisions | write the question and its options, add the reason, vote in a team and decide | [Settle a question](../guide/decide.md) |
| The calendar | switch between month and week, open an item or add one on an empty day, move an item to another day and follow reminders | [See your days](../guide/calendar.md) |
| The export dialog | choose the format, look at the preview, set how links are handled and export | [Make a PDF, Word or Markdown file](../guide/export.md) |
| The chat with AlphainO | ask a question, name what it should read with @, see what the answer rests on, manage the chat and its model, and undo what one answer changed | [Talk with AlphainO](../guide/chat.md) |
| Search | search in your own words, narrow the results, jump to the matching passage and read the status of the semantic index | [Find something again](../guide/find.md) |
| The memory page | browse what is remembered, filter by what a memory is about, correct or forget an entry and see where a memory may go | [See what agents remember](../guide/memory.md) |
| The inbox and the message board | see what waits for you, deal with one item, snooze it and write a message | [See what waits for you](../guide/waiting.md) |
| The file list | work with panes and drag and drop, show or hide the agents' files, manage panes and insert blocks into a note | [Arrange the file list](../guide/panes.md) |
| The settings | find a setting in your own words, switch modules on or off, open the advanced settings and choose how devices stay in step | [Make Orbit fit you](../guide/settings.md) |

### What needs attention

When records cannot be read or an update is needed, a mark in the status bar of a computer and under **Maintenance** stays until the problem is gone; on a phone the same problems appear under **Maintenance**. **Device log** keeps up to 500 validated events of this device, each with a known step, a kind, counts, durations and the device time, and nothing else. **Copy for a report** copies recent entries with the version of Orbit and the exact times, without note content or personal details.

A new version is offered only when the release is verified. An offline check is kept separate from a confirmed build that has no newer release. A restart waits for running work and unsaved drafts, can be cancelled, pauses after a minute and checks files again once tabs are saved. After two failed starts, Orbit can offer a previously saved, verified older build when one is available; it does not overwrite later changes to the installation files.

**Rebuild device caches** rebuilds the record indexes of this device in one step and reports how many entries it handled and how long it took; notes, drafts, settings and unsynced work stay as they are. In a team workspace that uses Git, a maintainer can preview obsolete shared files with their sizes, then remove the approved set in one commit. The preview covers only retired indexes and silent device markers, and Git history keeps a copy. Orbit refuses while the branches are apart or sync is not settled. Notes, records, settings and unsynced changes are not removed; local copies may remain.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Look up the target page or section in the guide | `system.open-guide` |
| Check tour progress | `system.start-tour` |
| Check a module guide’s status | `system.start-module-guide` |
| Mark a tour stop as seen on this device | `system.note-seen` |
| Reset module guide records on this device | `system.reset-module-guides` |
| Read and save the device log | `system.recent`, `system.stats`, `system.flush` |
| Check for updates, open the release notes and the update guide | `system.check-build`, `system.release-notes`, `system.update-guide` |
| Rebuild device caches | `system.clean-device` |

Only a person can open the guide or start the on-screen tour or a module guide. Copying a report and restarting are for a person: `system.copy-report` and `system.restart` refuse an agent. Previewing and removing obsolete shared files is a maintainer’s work on a computer, and an agent cannot call it. Input, results and refusals are in the [diagnostics and maintenance reference](../reference/system.md).

## Related pages

- [Chapter 1: How Orbit is built](01-architecture-kernel-store.md): what a module is, and what happens when one is switched off.
- [Chapter 2: Devices, history and access](02-sync-history-security.md): how settings and records reach your other devices, and what stays on this one.
- [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md): the board and the decisions that the tour points at.
- [Chapter 6: AlphainO, search and memory](06-alphaino-agent-search-memory.md): what an agent may do in the places whose cards this chapter lists.
- [Reference index](../reference/README.md): every declared operation, field, setting and refusal code, generated from the code.
