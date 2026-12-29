# Keep properties tidy

English | [简体中文](properties.zh-CN.md)

Orbit keeps a fixed set of short properties at the top of your notes: `added`, `updated`, `Agent` and `Types` in a personal workspace, and seven ordered properties (`added`, `updated`, `Author`, `Owner`, `Agent`, `Reviewer` and `Types`) on shared human notes and board notes. Agent notes require only dates. Orbit preserves properties a new note already carries, and previews every change before tidying older notes.

## What Orbit writes, and when

In a personal workspace, Orbit uses `added`, `updated`, `Agent` and `Types` while keeping all other metadata in its own store. When you create a note locally, Orbit fills only missing fields and adds an agent name to `Agent` without overwriting values the note already carries. After 1.5 seconds of net edits to a note's body (when the note already has properties), Orbit refreshes `updated`; undoing back to the original text reverses Orbit's change.

To keep a folder out of automatic updates, add it to **Excluded folders** in the settings for files. To stop writing properties at all, set **Properties of notes** to **none** in a personal workspace, or **Properties of shared notes** to **none** for shared notes; other Orbit features keep working.

## Correct which agent is named

In Obsidian's Properties panel (and in the note title bar while Properties is folded), Orbit shows **Agents that worked on it** as chips. Open the picker with a mouse, finger or keyboard to tick, untick or type an agent name, then close the list to save once. Removing an entry returns keyboard focus to the field.

## Tidy one note

Run **Tidy the properties of this note** from the command palette to update legacy property names, order and formatting while preserving historical credits. Orbit never guesses missing values: it reports what changed, what stayed because the value was unclear, and what is still missing. If malformed properties are in the way, Orbit leaves the note untouched and names the issue and line number.

## Tidy all notes

In Orbit settings under **Maintenance**, choose **Tidy the properties of notes…** to scan the vault (or set **Limit to folder** under the advanced section) and preview grouped edits under **Notes that change** before anything is written.

Open **What to remove** to pick redundant tags or custom properties to drop; Orbit pre-selects only tags already stated in the title, folder or another property and unused in body text, queries or bases. Start tidying, or press **Stop** to pause (paused runs offer **Go on**). Unsaved notes or notes edited since the scan stay untouched under **Notes left unchanged**.

Orbit saves up to 50 tidying runs on this device before touching the first note. Press **Undo** in the notice or result view, or run **Undo property tidying…** from the command palette to inspect past runs and restore one; notes modified or tidied again since are left untouched and grouped by reason.
