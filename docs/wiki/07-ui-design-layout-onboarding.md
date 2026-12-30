# Chapter 7: Interface, settings and first steps

English | [简体中文](07-ui-design-layout-onboarding.zh-CN.md)

Run **Open the guide** from the command palette to learn your way around Orbit. To change the language, text width or file list, use **Find in settings**. You can enter the problem you see, even if you don’t know the setting’s name.

<!-- markdownlint-disable MD033 -->
<!-- picture: everywhere -->
<p align="center">
  <img src="../assets/readme/plate-everywhere-en.png" alt="Three windows. Top left: the settings search with “Link cards don’t appear”; it says that this device stays offline for link cards and offers the button “Go online”. Bottom left: the page Today with the guide card “Switch the layout”, step 1 of 4, which points at the views below the title. Right: the same tasks on a phone." width="100%"><br>
  <em>Here the link card feature is on, but this device is offline for cards. Searching for the symptom reveals the setting to check.</em>
</p>
<!-- markdownlint-enable MD033 -->

## The modules of this chapter

| Module | What it does | Can you turn it off? | Guide |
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

A view can show its controls while the content is still loading. If loading fails or takes too long, use **Retry**. An error in a single row appears in that row, and the others stay readable. If a save is refused and the window has already closed, a prompt offers to recover the unsent text.

Filters, searches, open details and drafts stay when you move or reopen a tab or switch languages. In a search field that can close, use the cross or press Escape to clear the words, then repeat to close it. Otherwise Escape closes the topmost overlay; on a phone, pull a sheet down to close it. For a date, type it in plain words, use a shortcut or pick it in the calendar, then confirm.

Comments and quotes display Markdown. For safety, HTML inside them appears as text, and remote images and unsafe addresses are blocked.

### Navigate in the same tab

The page header groups views, search and tools. Going back restores the page and filter without replacing notes or pinned tabs. Actions that don’t fit are under **More**. Computers also provide shortcuts in the status bar.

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
  <img src="../assets/readme/plate-layout-en.png" alt="Three windows. Left: the file list in two parts; the upper one shows the folder “Autumn survey” with its notes, the lower one, Agent, shows the folder “Agent files” with 7 notes. Top right: “Notes open on Station desktop” with the 3 notes that were left open there and the buttons “Open alongside” and “Replace open tabs”. Bottom right: the General settings with the personal workspace, the interface language, the look of the window, set to Orbit, and the default text width of 700 px." width="100%"><br>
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

When agents write notes and logs in your vault, their files soon outnumber yours in the file list. The split view shows them apart: it stacks Obsidian's own file lists in the sidebar as panes, for pinned folders, your files and the agents' files. Files stay where they are on disk.

Under **Files** in the settings, **How files are listed** offers three panes, two lists one above the other, or Obsidian's own single list. You can also switch between panes and a single list in the sidebar header or the command palette; the pane heights are kept. An empty pane is hidden, except the one that receives everything no other pane holds.

### Human and Agent file sections

Every file belongs to either the **Human section** or the **Agent section**. To change this, use **Put this file into the Agent file section** or **Put this file into the Human file section**. The file itself does not move. You can change several selected items in one step and undo it. Agent logs and Agent notes that lie among your own files stay collapsed until you choose **Show or hide Agent logs** or **Show or hide Agent notes** for a pane or folder.

For files you have not assigned yourself, rules decide. **Device section rules** lists the paths that belong to the Agent section; a leading `!` puts a path into the Human section. A new device starts with `AGENTS.md` as its only rule. **Where file section moves save** decides whether a change becomes a vault rule that every device follows or stays on this device. A path that is not confirmed as shareable always stays on this device.

If a file is not where you expect it, choose **Why this file section?** in the Orbit menu of the file or folder. Orbit names the section and the reason, and says whether the choice or rule holds on this device or in the entire vault.

Files whose names begin with a dot start in the Agent section, because programs write most of them. They appear only when you ask, and only on a computer. Even then, protected folders such as `.git`, `.obsidian` and `.trash` stay hidden.

### Panes, moves and history

In **Manage panes** you can create, rename, reorder or hide panes and assign top-level folders to them; a folder takes its contents along. Choose a folder icon beside the pane name to see just that folder. Point at the row or focus it to reveal folders without icons. On a phone or tablet, choose **Show one folder** from **Pane options**. A pane collapses to one row. Drag a divider to change the heights, which are saved on this device. Dividers also work with the keyboard, and a screen reader announces the change.

You can move files by dragging them between panes or, on a phone, by holding an item and choosing **Move to a folder…**. Before it starts and at each step, Orbit checks your rights for the destination and every item. It updates links to the moved files and never overwrites an existing file. If a move is interrupted, Orbit asks after the restart whether to finish it, undo what was already moved or leave things as they are.

**Undo the last action in Files** reverses a move, a section change, a mark or a change to the device rules where possible. If moving a file back would overwrite another one, it stays where it is. The history on this device also keeps named snapshots that you can restore.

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

In a team workspace, a maintainer can save a section change to the vault so that every device uses it, provided the paths are confirmed as shareable. Changes for this device only, and those for private or unclassified paths, stay here. The folder of the signed-in member opens automatically. A personal workspace follows the same rules without member folders. On a phone, drag dividers with a finger. Files cannot be dragged between panes there; to add files to the vault folder, use the Files app.

## Settings (`config`)

Orbit has one entry in Obsidian’s settings. It contains **General**, **Features**, **Sync and backup**, **Files**, **Writing and export**, **Notifications**, **Maintenance**, **Agents**, **GitHub** and **Identity and devices**. Team workspaces also have a **Team** page. On the home page, **Agents** is under **Models and automation**. In a narrow window, a page fills the whole settings pane, and the back button returns to the list.

A change is saved as soon as you make it. A value that still needs your confirmation stays as your draft and does not apply yet. Less common settings are under **Advanced settings** at the end of a page; search finds them as well. A module that is switched off can be switched on again under **Features**.

### Search settings or describe a problem

**Find in settings** in the command palette opens the settings with the cursor in **Find**. Type a name or phrase in either language, pinyin or a former name; small typing errors do not matter. The results contain settings, pages, features and the actions available now. If a setting can be changed on this device, its value and scope are shown and you can change it right there. If it belongs to another device, the result says where to go. Obsidian’s own settings search finds the names of Orbit's settings, but not every action.

You can also describe a problem, such as **I can't see the comments** or **A file is missing from the file list**. Orbit checks the possible causes in order, names the first that applies and offers the repair. If your words also match the name of a setting, that setting comes first.

### Whose value applies

A setting can have a value for the team, for you and for this device. The row of the setting says which one applies, who set it and when, and who locked it, and offers to restore your own value.

```mermaid
flowchart TD
    A{Locked by the team?} -->|Yes| B[Team value]
    A -->|No| C{Value for this device?}
    C -->|Yes| D[Device value]
    C -->|No| E{Value of your own?}
    E -->|Yes| F[Personal value]
    E -->|No| G[Team value, or the default]
```

Members can read team-only settings; maintainers can change them, and can lock or unlock settings that support it. If two maintainers change settings at the same time, Orbit merges them one by one and reports only those that conflict. Settings that refer to secrets or programs, and settings that hold a path on a device, are never shared.

### The first-start page

On a new device, Orbit can show a page that says where to find Orbit and links to the guide. It does not appear after an upgrade from an earlier Orbit or when module guides are off. If a later version brings a setting you should know about, the page can return once, or once more if Obsidian closes while it is open.

In versions that can send usage data, sending is off by default. Orbit sends nothing until you have seen the page that explains it and have turned sending on yourself.

### If settings are damaged

If the settings of this device are damaged, Orbit tries a verified backup. A damaged entry is set aside, and the last valid value stays until you reset it. If the settings cannot be read or no usable copy is left, reopen the workspace before you change them.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Change a setting for the team, for a person or for this device | `config.update` |
| See which settings the first page still has to show | `config.begin-start` |
| Share Obsidian settings with the team, keep or give up this device's own appearance | `config.share-obsidian`, `config.save-appearance-state`, `config.revert-appearance` |

Only a person can confirm having seen the first page: `config.finish-start` refuses an agent if the page showed any settings. Switching a module on or off is described in [Chapter 1](01-architecture-kernel-store.md#switching-a-module-off).

Input, results and refusals are in the [settings reference](../reference/config.md).

### Alone and on a phone

A personal workspace has no team pages, and search does not mention them. Your personal settings can follow the synced workspace to your other devices, but how a device syncs is always set on that device. On a phone, the actions for an account are under **More**.

## Diagnostics and maintenance (`system`)

This module helps you learn Orbit and keeps it in working order. The **Guide** view holds the guide pages, the first steps and the tour, and a guide card explains each module when you first open it. Under **Maintenance** and in the status bar you see what needs your attention, the log of this device, updates and clean-up.

<!-- markdownlint-disable MD033 -->
<!-- picture: first-steps -->
<p align="center">
  <img src="../assets/readme/plate-first-steps-en.png" alt="Two windows of Orbit. Left: the Guide page. One of the four first steps is done, the next one is “Comment on a note” with the button “Write a comment”, and the chapters of the guide stand below. Right: the task list with the guide card “Search and filter”, step 2 of 5, which points at the search button and offers a back arrow and “Next”." width="100%"><br>
  <em>The guide works offline, and the module guides explain each place on your own tasks, as often as you like.</em>
</p>
<!-- markdownlint-enable MD033 -->

### The guide, the first steps and the tour

Run **Open the guide** to read the built-in guide offline in Orbit’s interface language, which follows Obsidian by default. **Search the guide** looks through titles, questions, headings and text. In a personal workspace, team pages are not shown, and a link to one leads to the general page on the same subject. In a team workspace **Team guide** opens the team’s own guide note when a maintainer has set **Guide note**.

**First steps** is at the top of the guide: write down a task, comment on a note, find a setting and look around. In a team workspace, entering your name and keeping in step with the team come first. The next step shows an explanation and a button to begin, and **Read how** where a guide page exists. You don't tick anything off: Orbit marks a step as done once you have done it. The list stays open until the task and comment steps are complete.

Under **Look around**, choose **Start the tour**. A card leads you to **The board**, **The inbox**, **Comments** and **Decisions** one after another and stays open while you try each of them. Modules that are off and places only a team has are skipped. Close the card to stop the tour. When you start it again, even after a restart, it continues where you stopped. Progress is kept on this device.

### The card on first entry

When you open a module for the first time on this device, a floating card points at its main controls one by one and explains them. You can go forward and back, skip the rest or open the guide page for the step. Steps whose control is not on the screen, and steps that only concern a team, are left out. If a tour is running or something else covers the controls, the card waits.

Once you finish or skip a guide, it does not appear again on this device. If you only close the window, it may return. **Module guides** on the guide page replays any guide, and **Reset all guides** lets every card appear again the next time its module opens. To turn the cards off or on, use **Module guides on first entry** under **General** → **Advanced settings**.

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

If records cannot be read or an update is needed, a mark appears under **Maintenance** and, on a computer, in the status bar. It stays until the problem is gone.

**Device log** keeps the last 500 events on this device. Each entry holds only which step ran, its kind, counts, durations and the time. **Copy for a report** copies recent entries with the version of Orbit and the exact times, without note content or personal details.

### Updates and restarts

Orbit offers a new version only after the release has been verified, and it tells you whether there is no newer version or whether it could not check. A restart waits for running work and unsaved drafts, and you can cancel it. If the waiting takes longer than a minute, the restart pauses. After two failed starts, Orbit can offer an older version that it saved and verified earlier. It does not overwrite changes made to the installation files since then.

### Clean up

**Rebuild device caches** builds the record indexes of this device anew and reports how many entries it handled and how long it took. Notes, drafts, settings and unsynced work stay as they are.

In a team workspace that uses Git, a maintainer can remove shared files that are no longer needed. The preview lists them with their sizes; they can only be old indexes and markers of devices that have long been silent. After approval, Orbit removes them in one commit. It refuses while the branches differ or sync has not settled. The Git history keeps a copy, and copies may remain on devices. Notes, records, settings and unsynced changes are never removed.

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

Only a person can open the guide, start the tour or a module guide, copy a report or restart: `system.copy-report` and `system.restart` refuse an agent. Only a maintainer, on a computer, can preview and remove shared files that are no longer needed. Input, results and refusals are in the [diagnostics and maintenance reference](../reference/system.md).

## Related pages

- [Chapter 1: How Orbit is built](01-architecture-kernel-store.md): what a module is, and what happens when one is switched off.
- [Chapter 2: Devices, history and access](02-sync-history-security.md): how settings and records reach your other devices, and what stays on this one.
- [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md): the board and the decisions that the tour leads to.
- [Chapter 6: AlphainO, search and memory](06-alphaino-agent-search-memory.md): what AlphainO and other agents can do, and what needs your permission.
- [Reference index](../reference/README.md): every declared operation, field, setting and refusal code, generated from the code.
