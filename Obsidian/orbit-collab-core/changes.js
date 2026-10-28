"use strict";
// Document changes (Orbit Collab 0.0.6): what other members changed in a note, the net diff of a change, and the
// temporary highlight of changed passages. The contract between Orbit Notify (edit rows), Orbit Comments (the changes
// button beside the comment chip, and the diff view) and Orbit Identity.
//
// A change, as Notify's edit rows carry it (`row.change`) and as the functions below take it:
//   { path, base, head, editor, at }
//   path    the note's vault path at `head`
//   base    the commit before the editor's first change of this editing episode ("" when the editor created the note)
//   head    the newest commit of the episode
//   editor  the editor's GitHub login
//   at      the ISO time of `head`
//
// revealChange(app, change, options?) → Promise<boolean>
//   Opens `change.path` (reusing a leaf that shows it) and flashes the passages that base → head added or changed for a
//   few seconds, the first one scrolled into view. Resolves false, after opening the note at `options.line` (else its
//   top), when the note or the commits are unavailable.
// openChanges(app, path, options?) → Promise<void>
//   Opens the diff view of a note: its changes by editor and time, newest first, and the net diff of the selected one.
//   `options.change` selects a change first.
async function revealChange() { return false; }
async function openChanges() {}

module.exports = { revealChange, openChanges };
