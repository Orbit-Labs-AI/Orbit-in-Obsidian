# Keep properties tidy

English | [简体中文](properties.zh-CN.md)

Orbit fills missing properties when you create a note locally. It keeps existing values and can add an agent’s name to `Agent`. To standardize older notes, preview the proposed changes before tidying a folder or the whole vault.

## What Orbit writes, and when

By default, a personal workspace maintains `added`, `updated`, `Agent` and `Types`. A team workspace maintains seven properties in this order: `added`, `updated`, `Author`, `Owner`, `Agent`, `Reviewer` and `Types`. The property setting of the workspace decides which set applies, for notes by agents too. Orbit skips excluded folders and template folders, keeps the properties a new note already carries and previews every change before tidying older notes.

Only text you type yourself on this device starts an automatic update; edits by agents or from sync don’t. Shortly after you pause, Orbit refreshes `updated` on a note that already has properties, once in an editing session of 30 minutes. With the seven properties of a team workspace, a brand-new note gets its initial ones, while an existing note without any is left alone. If you undo back to your original text, Orbit’s change is reversed too.

To skip a folder, add it to **Excluded folders** in file settings. To stop automatic writes, set **Properties of notes** to **none** in a personal workspace, or **Properties of shared notes** to **none** for shared notes. Other features keep working.

## Correct which agent is named

Open **Agents that worked on it** in Obsidian’s Properties panel or, when it’s folded, in the note title bar. Use the mouse, touch or keyboard to select, clear or type a name. Removing a name returns focus to the field. Close the list to save all changes at once.

## Tidy one note

Run **Tidy the properties of this note** from the command palette. Orbit updates old names, order and formatting, preserves past credits and lists changes, ambiguous values left alone and missing fields. If properties are malformed, Orbit reports the problem and line number without changing the note.

## Tidy all notes

1. In Orbit settings, open **Maintenance** and press **Tidy** in the row **Tidy the properties of notes**.
2. Orbit scans the vault automatically. Expand a group of proposed changes to see which notes it covers.
3. To tidy just one folder, expand **Advanced settings**, enter its path in **Limit to folder** and press **Preview selection**.
4. Expand the row that counts redundant tags or custom properties to choose which to remove. Orbit preselects only tags repeated in the title, folder or other properties and unused in the body, queries or Bases.
5. Press Tidy N to begin; nothing is written before that. Press **Stop** to pause and **Go on** to resume. The results list unsaved notes and those edited after the scan by the reason they were skipped.

Orbit saves a record on this device before the first edit and keeps up to 50 runs. Press **Undo** in the notice or results, or run **Undo property tidying…** to inspect and reverse a past run. Notes edited or tidied again since then stay unchanged, grouped by reason.
