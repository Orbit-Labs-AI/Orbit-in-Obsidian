# Keep properties tidy

English | [简体中文](properties.zh-CN.md)

Orbit fills missing properties when you create a note locally. It keeps existing values and can add an agent’s name to `Agent`. To standardize older notes, preview the proposed changes before tidying a folder or the whole vault.

## What Orbit writes, and when

By default, a personal workspace maintains `added`, `updated`, `Agent` and `Types`, and a team workspace maintains seven ordered properties: `added`, `updated`, `Author`, `Owner`, `Agent`, `Reviewer` and `Types`. The workspace property setting chooses the set for notes Orbit does not skip, such as excluded folders and template folders. In this build, automatic property maintenance does not give agent notes a separate dates-only scheme. Orbit preserves properties a new note already carries and previews every change before tidying older notes.

Only text you type yourself on this device triggers automatic updates (not agent or synced edits). After about a 1.5-second pause, Orbit refreshes `updated` on a note that already has properties. In a team workspace with the seven-property scheme, a brand-new note with no frontmatter gets its initial properties filled in, while an existing note without frontmatter is left alone. After Orbit writes once during a 30-minute editing session, later edits in that same session do not keep rewriting it. Undoing back to your original body text reverses Orbit’s change.

To skip a folder, add it to **Excluded folders** in file settings. To stop automatic writes, set **Properties of notes** to **none** in a personal workspace, or **Properties of shared notes** to **none** for shared notes. Other features keep working.

## Correct which agent is named

Open **Agents that worked on it** in Obsidian’s Properties panel or, when it’s folded, in the note title bar. Use the mouse, touch or keyboard to select, clear or type a name. Removing a name returns focus to the field. Close the list to save all changes at once.

## Tidy one note

Run **Tidy the properties of this note** from the command palette. Orbit updates old names, order and formatting, preserves past credits and lists changes, ambiguous values left alone and missing fields. If properties are malformed, Orbit reports the problem and line number without changing the note.

## Tidy all notes

In Orbit settings open **Maintenance**, find the **Tidy the properties of notes…** section and press **Tidy** on its **Tidy the properties of notes** row. In the window that opens, press **Preview notes** to scan (after setting **Limit to folder** in the advanced section if you only want one folder). Grouped changes appear under **Notes that change**; nothing is written until you press Tidy N.

Under **What to remove**, choose redundant tags or custom properties. Orbit preselects only tags repeated in the title, folder or other properties and unused in the body, queries or Bases.

Start tidying. Press **Stop** to pause and **Go on** to resume. Unsaved notes and those edited after the scan appear under **Notes left unchanged**.

Orbit saves a record on this device before the first edit and keeps up to 50 runs. Press **Undo** in the notice or results, or run **Undo property tidying…** to inspect and reverse a past run. Notes edited or tidied again since then stay unchanged, grouped by reason.
