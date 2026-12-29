# Chapter 7: Interface, settings and first steps

English | [简体中文](07-ui-design-layout-onboarding.zh-CN.md)

Five modules decide what a person sees in Orbit and how the first hour goes. The interface kit draws every view and owns the language and the look of the window. Window layout arranges the width of the text, the ribbon, the status bar and the tabs. The split view lists the files of the vault, those of people and those of agents apart. Settings hold every option with its layers and its search. Diagnostics and maintenance carry the guide, the first steps and the checks. After this chapter you can change the language and the look, arrange the window and keep human and agent files apart. You can also find any setting by typing what you want, switch modules off and find your way through the guides.

<!-- PLATE: everywhere -->

## The modules of this chapter

| Module | What it does | Can it be switched off | Read more |
| --- | --- | --- | --- |
| [UI kit (`ui`)](#ui-kit-ui) | Supplies the controls that every view is drawn with, and sets the language and the look of the window. | No; every view needs it | [Make Orbit fit you](../guide/settings.md#language-look-and-text-width) |
| [Window layout (`layout`)](#window-layout-layout) | Sets the width of note text and arranges the ribbon, the status bar, the start-up views and the tabs. | Yes | [Make Orbit fit you](../guide/settings.md#what-opens-at-the-start-and-what-stands-around) |
| [Split view (`split`)](#split-view-split) | Lists the files of the vault in panes, with the files of people and of agents in separate sections. | Yes | [Arrange the file list](../guide/panes.md) |
| [Settings (`config`)](#settings-config) | Holds every setting with its layers, explains each one in a sentence and finds it by what you type. | No; every module keeps its settings here | [Make Orbit fit you](../guide/settings.md) |
| [Diagnostics and maintenance (`system`)](#diagnostics-and-maintenance-system) | Shows what needs attention, keeps the guide with its first steps and its cards, and looks after updates and clean-up. | Yes | [Start with Orbit](../guide/start.md) |

## How they work together

He Yu keeps the quadrat records of the intertidal station on a laptop of her own and has never used Orbit. After the installation Orbit starts at once and leaves her theme alone. One page, **Orbit is ready**, tells her that the Orbit sign at the bottom right opens the board, the inbox and the settings. It asks the one question that has no default: whether to **Send usage data**. She presses **Take the first steps**, and the guide opens with **First steps** at its top. A quiet prompt in the corner offers Orbit's own look; **Try it** puts it on, and **Undo** would bring her theme back.

She reads the list, then opens the board from the Orbit sign, as the first page told her. The board has not been open on this device before, so a floating card points at the row of layouts under its title. It begins with **Switch the layout**, then **Search and filter**, **Display, group and sort**, **New task** and **Keep the views you use**. She is in a hurry and presses **Skip**. The card closes, and the board counts as seen on this device. In the afternoon she opens the guide again, expands **Module guides** and starts the guide of the board once more. The same card returns at its first step.

Later she types "status bar too crowded" into the search box at the top of the settings. The result is **Status bar items**, which she changes in place: the entry she does not need leaves the bar and stays in the command palette. On the **Features** page she switches off GitHub and the split view, because she has no repository and prefers Obsidian's own file list. Their views and commands disappear, and her notes and records stay. Before she closes the laptop she drags the text width sign in the status bar and sets a wider text. That width belongs to this device, so her phone keeps the default.

```mermaid
sequenceDiagram
    participant P as He Yu
    participant F as First page
    participant G as Guide
    participant B as Board
    participant C as Guide card
    participant S as Settings
    participant L as Window layout

    P->>F: Orbit starts and asks what has no default
    F-->>P: Where Orbit is, usage data, the first steps
    P->>G: Take the first steps
    G-->>P: The list of first steps
    P->>B: Open the board
    B->>C: First time on this device
    C-->>P: One control after another
    P->>C: Skip
    C-->>G: The board counts as seen
    P->>G: Start the guide of the board again
    G->>C: The card returns at its first step
    P->>S: Search in her own words
    S-->>P: The setting, changed in the result
    P->>S: Switch two modules off
    S-->>P: Views and commands go, records stay
    P->>L: Drag the text width sign
    L-->>P: The width stays on this device
```

## UI kit (`ui`)

The interface kit is the stock of controls that every Orbit view is drawn with: buttons, segmented controls, menus, dialogs, tables, timelines, and pickers for dates, people and tasks. It also owns the two things a person chooses for the whole window, the language of the interface and the look of the window. It has no page of its own; you meet it in every view and on the **General** page of the settings.

**Interface language** follows Obsidian by default, and **Simplified Chinese** and **English** are the other choices. The window changes at once. Open views, dialogs and drafts stay as they are, and notes and exported files are never translated. **Look of the window** switches between Orbit's own look, light and dark, and the theme you had before. Orbit keeps your theme when it is installed or updated and offers its own look once, in a quiet prompt that goes away by itself. The commands **Use Orbit's own look** and **Go back to my own theme** do the same at any time, and files of the look that you have changed are never overwritten.

### What every view inherits

A view paints its shell at once and replaces it with live content; if loading fails or takes too long, it says so and offers **Retry**. Where one item fails to render, an error note stands in its place and the rows around it stay. A save that was refused is not lost with its window: the view closes, the prompt stays, and it offers the unsent text again.

Moving a tab to another window, reopening it or changing the language keeps the filter, the unfinished search, the open details and the unsaved draft. Escape closes the topmost overlay, and a sheet on a phone closes when it is pulled down. Markdown in comments and quotes is drawn with inline HTML escaped and remote images and unsafe addresses blocked. The shared date picker takes a date in plain words, a quick choice or a day in the calendar, and takes it only when you choose it.

### Places under the page title

Under the title of a page stand the places you can go to in the same tab: its views, its search and its tools. Going back restores the page and its filter, and a pinned tab and a note stay open. A page keeps at most two lines above its content, one on a phone, and what has no room there waits under **More**. The status bar of a computer holds the same places.

### What an agent can do

Nobody's window changes unasked, so an agent may ask for a new look and a person presses. **Go to the newest message** moves the keyboard focus to the newest message in the window, so that its action can be used from the keyboard; only a person can call it.

| Purpose | Operations |
| --- | --- |
| Change the look of the window | `ui.set-look` |
| Remember the theme to go back to | `ui.update-look` |

Input, results and refusals are in the [UI kit reference](../reference/ui.md).

### Alone and on a phone

In a personal workspace the pickers for members are not shown, and no wording about colleagues, rosters, assigning or signing in appears in settings, commands or dialogs. A phone has one window, so there is nothing to move a tab to; a restart and a change of language keep the page as well.

## Window layout (`layout`)

Window layout decides how wide the text of a note is, which icons stand in the ribbon, which entries stand in the status bar, what opens at every start and which tabs wait for you on another device. It has one dialog of its own, **Window layout and tabs**, in the advanced settings of **General**. The status bar carries its text width sign, and in a personal workspace an entry that opens that dialog.

<!-- PLATE: layout -->

**Default text width** sets the widest line of a note on this device, from 700 to 1700 px; a narrower window narrows the text with it. A quiet sign in the status bar opens a small panel with the slider, the number and the way back to the default, and the open note follows your hand. The commands **Make text wider**, **Make text narrower** and **Reset text width** change it in steps. A note with its own `editor-width` property keeps its width, and a reset that arrives while the slider is still saving takes effect last.

### The bar, the ribbon and the start

The status bar shows entries from the modules that are on, in their declared order: as many as fit, and the rest under **More**. **Status bar items** in the advanced settings of **General** keeps chosen entries out of the bar on this device; a hidden entry is still in the command palette. The ribbon shows the actions of the modules that are on and adds no icons of its own, so a module that is switched off leaves no icon behind. The window keeps one bar that can be used from the keyboard even when this module is off.

The views and notes that open at every start form a list of their own. In a personal workspace it is your list. In a team vault your list stays on this device, and the team's list opens by itself only in a vault without a stored workspace; elsewhere it waits in **Window layout and tabs** beside the team's layouts. On a new vault without a stored workspace Orbit also opens its side views that need no input once in the right sidebar, and a reset can be undone.

### Offers from a team, tabs from your devices

In a team workspace a published sidebar layout arrives as an offer and never as a change: one quiet prompt, the newest first, and the same offers in **Window layout and tabs** and in the command palette. Applying one saves the editors, keeps the sizes of this device and what you had collapsed, and can be undone; **Keep current personal sidebar layout** dismisses it. Publishing, applying and deleting take effect at once, and a deletion still checks that the offer is what it was.

In a personal workspace **Window layout and tabs** shows the notes you left open on another device and offers to open them here. They are added to the open tabs, and **Undo** takes that back. **Replace open tabs** is refused while you drag something or have an unsaved draft. In a team vault nothing is handed on yet, because the record would reach every member.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Text width | `layout.set-text-width`, `layout.reset-text-width` |
| Start-up views and notes | `layout.set-startup-views`, `layout.open-startup-views` |
| Ribbon, status bar and the state of the window | `layout.set-ribbon-prefs`, `layout.status`, `layout.save-device-state` |
| Team layouts | `layout.publish-team-layout`, `layout.list-team-layouts`, `layout.apply-team-layout`, `layout.dismiss-team-layout`, `layout.restore-previous-sidebars`, `layout.delete-team-layout` |
| Tabs from another device | `layout.save-tab-handoff`, `layout.list-device-tabs`, `layout.open-device-tabs` |
| Default side tabs and the dialog | `layout.reset-sidebar-defaults`, `layout.open-offers` |

Input, results and refusals are in the [window layout reference](../reference/layout.md).

### Alone and on a phone

A personal workspace has no team layouts, and tabs are handed on only among your own devices. A phone or tablet gets no default sidebar tabs, no team layouts and no status bar; there the text width is changed from the command palette or the settings.

## Split view (`split`)

The split view is the file list of Orbit. It stacks Obsidian's own file lists in the sidebar as panes: pinned folders, your files and the agents' files. No file moves on disk to appear in one pane or another. **How files are listed** in the settings of **Files** chooses three panes, two lists one above the other, or Obsidian's own single list. The header of the sidebar and the command palette switch between panes and one list without losing the pane heights. A pane without files is not shown, except the one that receives what no other pane holds.

### Human and Agent file sections

Every file belongs to one of two sections, **Human section** or **Agent section**, and the panes, the sidebar and the inspector all use the same assignment. The commands **Put this file into the Agent file section** and **Put this file into the Human file section** change it without moving the file. Several selected items change in one step, which can be undone. Agent logs and Agent notes stay collapsed in the Human panes until **Show or hide Agent logs** or **Show or hide Agent notes** reveals them, for a pane or for a folder.

Rules decide the rest. **Device section rules** sends what matches to the Agent section, or with `!` in front to the Human section, and `AGENTS.md` is the rule a new device starts with. **Where file section moves save** decides whether a change becomes a vault rule that every device follows or stays on this device; a path that is not confirmed as shareable stays on this device in any case. Files that begin with a dot go to the Agent section at first, because programs write most of them, and they are listed only on request and only on a computer.

### Panes, moves and history

A pane can be created, renamed, reordered or hidden in **Manage panes**, and top-level folders can be assigned to it; a folder that is reassigned takes its contents along. Folder icons beside the name of a pane limit it to one folder. A pane collapses to one row, and dragging a divider saves both heights on this device. With a keyboard the dividers can be focused and resized, and a screen reader is told what changed.

Moving files is one operation, `split.move`. It checks the rights of everything inside before it starts and at every step, updates the links that point to the moved files, and never replaces a file. If a move is interrupted, Orbit does not decide by itself what to do after a restart: it asks whether to move the rest, to take back what was moved or to leave it as it is. Dragging between panes does the same; on a phone you hold an item and choose **Move to a folder…**. **Undo the last action in Files** takes back the last step in the file list, whatever it was, and the history of this device keeps named snapshots that can be restored.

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

In a team workspace a path that is confirmed as shared is written to shared records, and a private or unconfirmed path stays on this device; the folder of the signed-in member opens by itself. In a personal workspace the same rules apply without the member folders. On a phone the dividers are dragged with a finger, and files are put into the vault folder with the Files app instead of being dropped into the list.

## Settings (`config`)

Orbit has one entry in Obsidian's settings. Its pages are **General**, **Features**, **Sync and backup**, **Files**, **Writing and export**, **Notifications**, **Maintenance**, **Agents**, **GitHub** and **Identity and devices**, and a team workspace adds the team pages. Each row says in a sentence what its setting does and saves in place when you change it. Less common settings stand under **Advanced settings** at the end of a page, and a setting that you found by search opens even when it sits there. A module that is switched off can be switched on again here, and every installed module owns its settings: their page, their order and their sentences. A value that was not confirmed comes back as a draft for the same person and is never applied by itself.

### Find a setting, or say what is wrong

**Find in settings** in the command palette opens the settings with the cursor in **Find**. The box takes a name or a phrase in either language, pinyin, a former name or a typo, and it lists settings, pages, features and the actions that are available now. A setting in the result shows what it is set to and where it stands, and can be changed there. The same words lead to the same place from the search of Obsidian's own settings.

When no name matches, the sentence is read as a complaint, such as **I can't see the comments** or **A file is missing from the file list**. Orbit checks the declared causes in their order, names the first one that holds and offers its fix. A name that matches still comes first, and its settings stay available. The complaints and their causes are declared in one place.

### Layers, locks and the first page

A setting can carry a value for the team, for you and for this device. Its row says which of them is in force, who wrote it and when, and who has locked it, and it offers to take your own value back. A maintainer sees read-only marks on team settings and two lock signs, open and closed. When two maintainers change settings at the same time, both changes are merged key by key, and only the keys where they contradict each other are reported. A setting whose name denotes a secret or an executable, and a setting whose value is a path on this device, are never shared.

Orbit opens no dialog when it starts. Only a setting that has no good default and is marked for the first page appears there, once, on one page; if Obsidian ends before the page is closed, it comes once more. Usage data is sent only after that page has been shown. If the settings of this device cannot be read, Orbit recovers them from the backup copy, says so, and blocks edits until the workspace is opened again. A damaged entry is set aside, and the last valid value of each layer is kept until you reset it.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Change a setting for the team, for a person or for this device | `config.update` |
| See which settings the first page still has to show | `config.begin-start` |
| Share Obsidian settings with the team, keep or give up this device's own appearance | `config.share-obsidian`, `config.save-appearance-state`, `config.revert-appearance` |

Recording that the first page was shown is the person's: `config.finish-start` refuses an agent when settings stood on the page. Switching a module on or off is described in [Chapter 1](01-architecture-kernel-store.md#switching-a-module-off).

Input, results and refusals are in the [settings reference](../reference/config.md).

### Alone and on a phone

In a personal workspace the team pages and their search words are not there, and the settings of a person follow the synced workspace to the other devices. On a phone the actions of an account stand under **More**, and the choice of how this device stays in step is kept on the device itself.

## Diagnostics and maintenance (`system`)

This module has two faces. One is the guide: the pages you read inside Orbit, the first steps above its first page, the tour of the interface and the card that shows the controls of a module the first time it opens. The other is the check: what needs your attention, the log of this device, updates and clean-up. You meet the first in the **Guide** view and on the first page, the second in the status bar and under **Maintenance**.

<!-- PLATE: first-steps -->

### The guide, the first steps and the tour

**Guide** opens the built-in guide inside Orbit, offline and in the language of Obsidian. **Search the guide** looks through titles, questions, headings and text. A link in a page leads to another page or back. In a personal workspace the team pages are not shown, and a link to one leads to the common page it adds to. In a team workspace **Team guide** opens the team's own guide note when a maintainer has set **Guide note**.

**First steps** stands above the first page of the guide: write down a task, comment on a note, find a setting, look around. In a team workspace your name and keeping in step with the team come first. Only the next step explains itself and carries its button, and **Read how** opens the page that explains it. A step is done when the records say so, not when it is ticked, and the list folds once you have begun.

**Look around** starts the tour. Its card points at **The board**, **The inbox**, **Comments** and **Decisions**, one after another, and stays open while you try the place. Whatever cannot be opened here is passed over: a module that is off, or a place that belongs to a team. Close the card and the tour stops; it goes on from there when you start it again, on this device, also after a restart.

### The card on first entry

The first time a module opens on this device, a floating card points at its main controls, one at a time. It shows the badge of the module, the count of the steps, the title, the words of the control it points at, and what the feature is for. **Next** and **Back** move through the steps and **Done** ends them. **Skip** or Escape closes the card, **Open guide** opens the page that explains the step, and **Turn off auto-guides** switches the cards off for this device.

A step whose control is not on the screen is passed over, and so is a step that only applies to a team. When the card closes, the module counts as seen on this device. **Module guides** on the guide page starts any of them again, and **Reset all guides** clears the record, so that each card comes back the next time its module opens. The card does not start while the tour runs or a dialog is open.

<!-- markdownlint-disable MD033 -->
<!-- picture: onboarding-trigger-flow -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/onboarding-trigger-flow-en-dark.svg">
    <img src="../assets/readme/onboarding-trigger-flow-en-light.svg" alt="The first time the board is opened, a frame marks the layout buttons and a small card below says Switch the layout, with Next, Skip and an option not to show guides again. Every later time only the tasks are shown; the card can be opened again from the guide." width="100%">
  </picture><br>
  <em>A guide card appears only the first time you enter a place, and you can skip it at any time.</em>
</p>
<!-- markdownlint-enable MD033 -->

| Where it opens | What the card points at | Guide page |
| --- | --- | --- |
| The board | **Switch the layout**, **Search and filter**, **Display, group and sort**, **New task**, **Keep the views you use** | [Arrange the board](../guide/board.md) |
| The dialog of a task | **Title, state and priority**, **Due date and repeat**, **Subtasks and relations**, **Linked notes and links**, **Finish and archive** | [Keep track of tasks](../guide/tasks.md) |
| The dependency graph of the board | **Open the dependency graph**, **Inspect one node**, **Link a prerequisite or subtask**, **Free arrangement and zoom** | [See what holds up what](../guide/plan.md) |
| The comments sidebar | **Select words to comment**, **Write and mention with @**, **Margin and sidebar**, **Resolve a thread** | [Comment on a note](../guide/comment.md) |
| The list of reviews | **See the review status**, **See what changed**, **Approve**, **Request changes**, **Ask for a review** in a team | [Have a note approved](../guide/review.md) |
| The list of decisions | **Write the question and its options**, **Write the reason**, **Vote** in a team, **Decide** | [Settle a question](../guide/decide.md) |
| The calendar | **Month and week**, **What is due**, **Move it to another day**, **Reminders** | [See your days](../guide/calendar.md) |
| The export dialog | **Choose the format**, **Look at the preview**, **Link privacy**, **Export** | [Make a PDF, Word or Markdown file](../guide/export.md) |
| The chat with AlphainO | **Ask**, **Name what it should read with @**, **See what the answer rests on**, **Model and length of answers**, **Undo what one answer changed** | [Talk with AlphainO](../guide/chat.md) |
| Search | **Search in your own words**, **Narrow the results**, **Jump to the matching block**, **Status of the semantic index** | [Find something again](../guide/find.md) |
| The memory page | **Browse what is remembered**, **Filter by dimension**, **Correct or forget**, **Where a memory may go** | [See what agents remember](../guide/memory.md) |
| The inbox and the message board | **What waits for you**, **Deal with one item**, **Snooze and filter**, **Message board** | [See what waits for you](../guide/waiting.md) |
| The file list | **Panes and drag and drop**, **Show or hide the agents' files**, **Manage panes**, **Insert blocks into a note** | [Arrange the file list](../guide/panes.md) |
| The settings | **Find a setting in your own words**, **Switch modules on or off**, **Advanced options**, **Choose how devices stay in step** | [Make Orbit fit you](../guide/settings.md) |

### What needs attention

When records cannot be read or an update is needed, a sign in the status bar of a computer and a mark under **Maintenance** stay until the problem is gone; on a phone the same problems are under **Maintenance**. **Device log** keeps the latest events of this device, each with a known step, a kind, counts, durations and the device time, and nothing else. **Copy for a report** copies recent entries with the version of Orbit and the exact times, without note content or personal details.

A new version is offered only when the release is verified, and an offline check is kept apart from a confirmed build that has no newer release. A restart waits for running work and unsaved drafts, can be cancelled, pauses after a minute and checks the files again once the tabs are saved. If Orbit fails to start twice, it offers the build that ran for 30 seconds on this device, and later edits are not replaced.

**Rebuild device caches** rebuilds the record indexes of this device in one step and reports how many entries it took and how long; notes, drafts, settings and unsynced work stay as they are. In a team workspace a maintainer previews obsolete shared files with their sizes and removes the approved set in one commit, and Orbit refuses while the branches are apart.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Open the guide | `system.open-guide` |
| Start the tour and note what was seen | `system.start-tour`, `system.note-seen` |
| Start a module guide, or reset them all | `system.start-module-guide`, `system.reset-module-guides` |
| Read and save the device log | `system.recent`, `system.stats`, `system.flush` |
| Check for updates, open the release notes and the update guide | `system.check-build`, `system.release-notes`, `system.update-guide` |
| Rebuild device caches | `system.clean-device` |

Copying a report and restarting are for a person: `system.copy-report` and `system.restart` refuse an agent. Previewing and removing obsolete shared files is a maintainer's work on a computer, and an agent cannot call it. Input, results and refusals are in the [diagnostics and maintenance reference](../reference/system.md).

## Related pages

- [Chapter 1: How Orbit is built](01-architecture-kernel-store.md): what a module is, and what happens when one is switched off.
- [Chapter 2: Sync, history, identity and security](02-sync-history-security.md): how settings and records reach your other devices, and what stays on this one.
- [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md): the board and the decisions that the tour points at.
- [Chapter 6: AlphainO, search and memory](06-alphaino-agent-search-memory.md): what an agent may do in the places whose cards this chapter lists.
- [Reference index](../reference/README.md): every declared operation, field, setting and refusal code, generated from the code.
