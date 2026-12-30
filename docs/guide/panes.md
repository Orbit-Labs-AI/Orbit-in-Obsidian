# Arrange the file list

English | [简体中文](panes.zh-CN.md)

Orbit splits Obsidian's Files sidebar into collapsible Human and Agent panes without moving files on disk, lets you group folders into your own panes, and switches back to one list whenever you like.

## Keep your files and the agents' files apart

Splitting files between the Human and Agent sections changes only how Orbit lists them; nothing moves on disk. **Split view status** in Orbit settings shows current counts for each section, Agent logs, Agent notes and hidden items.

To check a single file or folder, open its menu and choose **Why this section?** under **Orbit**. The explanation shows which rule, property, folder or default decided its section. It does not move the item or change its section.

To move files or folders between sections, open their menu and choose **Switch to Agent file section** or **Switch to Human file section**, or run **Put this file into the Agent file section** or **Put this file into the Human file section**. **Where file section moves save** chooses between **Shared vault rules** and **This device only**. Choose **This device only** to keep the rule local. You can switch the same note back immediately without reopening it.

From a file or folder menu, you can mark items as Agent logs or Agent notes, clear a mark, or return to inherited rules as one undoable step. Agent logs and Agent notes stay folded in Human panes until you turn on **Show Agent logs** or **Show Agent notes** under **Pane options**, reveal them from a folder's menu, or run **Show or hide Agent logs** or **Show or hide Agent notes**.

## Make your own panes

**How files are listed** defaults to **Three panes** stacked inside Files. You can choose **Two lists** instead. Empty panes stay hidden except the catch-all pane, and Orbit shows a notice if Obsidian's Files plugin is turned off.

Open **Manage panes** from **Pane options** or settings to **Add pane**, rename, reorder, **Hide on this device**, **Remove pane**, or choose which top-level folders belong in a pane. Orbit always keeps one visible Human pane marked **Everything else goes here** so unassigned folders, root files and items from hidden panes never disappear.

## Set heights, order and what is shown

Press a pane's title to collapse it to a single row while neighboring panes use the space, or run **Collapse or expand the upper pane**, **Collapse or expand the middle pane** or **Collapse or expand the Agent pane**. Resize dividers by dragging with a mouse or finger, or focus a divider with the keyboard and press Up, Down, PageUp, PageDown, Home or End (hold Shift for larger steps); heights and collapsed states are saved per device.

Use the folder strip beside a pane’s title to show just one folder or drop items into it. Under **Pane options**, choose **Sort by**, **Expand all** or **Collapse all**. In settings, **Hidden file extensions** hides listed extensions across every pane without touching the files, and **Newest dates first** places date-prefixed items at the top.

**Show Orbit's folder of records** keeps `Orbit-Ob` and the older `Collaboration` folder out of split view until you turn it on.

## Make new notes in the right place

Run Orbit’s **New note** command. Enter a title, choose an existing **Folder** and check the path. Press **Create** or Enter to make the note. Orbit will not overwrite an existing file. Press Escape to leave a draft on this device.

Choose **New note here** or **New folder here** from a folder menu to create an item in that folder.

Revealing a file in the file explorer opens the pane that contains it. Orbit expands a folded pane and switches its folder when needed. In the unified tree, Obsidian handles the reveal. If you use Iconic, its file and folder icons appear in each pane.

## Handle several files at once

Select several files or folders in split view to run **Move to a folder…**, section switches (**Switch to Agent file section**, **Switch to Human file section**) or Agent log and Agent note marks across the outermost selected items as one undoable step. Run **Undo the last action in Files** to reverse it.

## Go back to one list

Choose **Use one list** under **Pane options**, run **Switch between panes and one list**, or set **How files are listed** to **One list** in Orbit settings to return to Obsidian's single file tree without losing saved pane heights.
