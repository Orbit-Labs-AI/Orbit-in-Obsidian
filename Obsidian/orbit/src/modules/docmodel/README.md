# Document model (`docmodel`)

English | [简体中文](README.zh-CN.md)

Reads a note as blocks and is the only module that writes into notes. Whoever wants to change a note, an agent, the interface or another module, goes through it.

## Contract

Declared in `Obsidian/orbit/src/contracts/docmodel.ts`:

- `getOutline` (`docmodel.get-outline`): the headings of a note with the size of each section.
- `getExcerpt` (`docmodel.excerpt`): pass `file`, `line` and optionally `endLine` (inclusive, counting from zero) and `budget` (default 4,000). `passage` is null between blocks. Otherwise its offsets cover the full blocks in the editor, even when `cut` is true. The quotation hides Orbit markers and closes fences and formulas. It does not give a place for writing.
- `getBlocks` (`docmodel.get`): blocks with their places, page by page from one version. Text that is not saved yet counts. If `cut` is present, use `words` for text you saw or read that block alone with a larger `budget`. To replace or remove a whole section, read it by its outline place and pass the returned `section` as `at`. An outline alone or a single page of a longer section does not suffice.
- `patchNote` (`docmodel.patch`): `pin`, `unpin`, `replace`, `remove`, `words`, `insert` and `move`, all edits or none, one step of undo. It returns the new version and the edits that take the change back. Undoing the first data row of a table preserves the header and alignment row.
- `growingAnswers` (`docmodel.growing`): an answer that is shown beside its block while it grows and enters the text once, with `push`, `finish` and `drop`.
- A `pin` edit takes a complete block as `at` and the requested ID as `text`, without `^`. Use 1–128 English letters, digits or hyphens. Orbit verifies that the ID names just that block. It refuses duplicate IDs and never overwrites a different ID. `unpin` removes only the exact matching marker. Both follow ordinary write permissions and undo rules.
- `managedNotes` (`docmodel.managed`): for modules that work out by themselves what to write. A module gives a function and is handed notes of its own through it: `read` gives the text of the moment, `write` takes changes with offsets in it, `create` makes a whole new note where none is. Such a module has `needs: [docmodelModule]`.
- For an undo after restart, keep `rawBack` from a managed write and pass it unchanged to the inverse `write`. `make` still supplies the authorized text edit. Each `from` and `to` counts positions in the normalized result of the original write; `insert` keeps the deleted line endings. A mismatch, invalid range or oversize input is refused as `changed`. The receipt omits `rawBack` when nothing changed or its JSON exceeds `rawBackLimit` (1,000,000 UTF-16 code units). Repeating the same work key after a crash returns it while the note still matches the write. The file host preserves the byte order mark even on an empty note.
- `blocksChanged` (`docmodel.blocks-changed`): one signal when typing rests. `changes` gives the earlier and current ranges and indexes of blocks added, removed, changed or moved. `moved` also records a move during an edit. The signal contains no note text and confers no permission to read or write. A shifted offset alone is not a move.
- `noteMoments` (`docmodel.moments`): says at once what a note is at this moment, as something to compare. Whoever has read a note can tell without waiting whether it still reads the same. A read operation passes its own `Eye` to `readAs({ file }, eye)` to read the current text and version under the same access checks as `docmodel.get`, including unsaved edits.
- `noteRegions` (`docmodel.region`): a module names the parts of a note that it writes by itself. Everybody else is told which operation to use.
- `intents` (`docmodel.intents`): on this device only, the last 300 writes that had a key. A run whose answer others read never sees them. The same key in a private and in a shared answer of one agent is two pieces of work, for writes and for drafts.

Notes are reached only through `Pages` of the host. Without it the operations answer that notes cannot be read or written here.

## Behaviour

- Failures during setup or rendering of a Markdown code block are reported against its contribution, not the whole note. The other blocks still render.
- For GitHub comments, web pages or other outside text, use `editor.fields.show` with `external: true`. It uses the shared Markdown parser, never the vault, Obsidian’s renderer or another plugin. Only HTTPS links are active. Pictures become links, checkboxes are disabled, and HTML, formulas and unsupported constructs stay text. Very large inputs display as text without truncation.
- A repair may fix an unclosed block, a duplicate ID or a broken table. The inverse may restore that otherwise invalid Markdown only if the just-repaired version is still current and the entire result matches the original text exactly. Permissions and protected regions are still checked.
- With a merge conflict in a note, Orbit refuses a write with `in-conflict` unless it resolves at least one conflict. This includes agent patches, checkboxes, property edits and answers. Typing in Obsidian is unaffected. Markers inside fenced examples and quoted text do not count. Old task records still contribute both versions.

- Whoever may not know a note is answered as if it weren't there: with the same `no-note` in the same words, whether he asks by key, path or name, for a place, a preview or an undo. This is asked before the note is read and again before anything of it is told, also for `managedNotes` and for how a growing answer stands. An agent whose answer others may read knows only the notes that are certainly shared. The person knows all of them, and so does his agent in a conversation that only he reads.
- What a run has read in private stays private. After that it writes only into notes that the same person alone reads, whichever way it takes, and is refused with `private` everywhere else. The kernel is asked at every write, because a note can leave the private folder, and a run can read something private, while an answer grows. After such a refusal the answer still stands beside its block, and its `text` can be placed elsewhere.
- Obsidian’s commands for checkboxes, bullet and numbered lists, quotes and comments preserve places elsewhere in the note. A sync or a disk replacement is not a local command.
- What looks alike may be shown, it is never written. A place may be written if every edit since the reading was seen, or if its author's `^id` stands in the note exactly once. Everything else is refused with the text that stands there now, its place and the version to pass next.
- Keys pressed in an editor are seen, in whichever editor of the note they were pressed. A change that arrives from the disk is a comparison of two texts and proves nothing, however alike the note looks: from there on only an `^id` that stands once leads to a block. The same holds for changes of other plugins that don't say what a person did. In a closed note nothing is seen.
- A block is what is left of its words. One edit that replaces or deletes all of them makes a new block, whatever it writes there, also the same words; bullets, numbers, `#`, fences and an `^id` don't count as words. After it only the `^id` leads to the block. Words typed into it and a part that is replaced leave it what it is.
- An `^id` is the block that carries it, as in Obsidian. If somebody copies a block with its `^id` and deletes the first one, the copy is meant.
- A version names one moment of a note. A note that comes back to an old text gets a new version.
- Everything is checked before the first byte moves: overlapping edits, open code blocks, formulas and comments, repeated `^id`s, blocks that were not named, the regions of other modules, characters cut in two.
- Reading many notes keeps up to 64 recent notes and 8,000,000 characters of their versions. Open notes, growing answers, calls in progress and writes awaiting save stay even above those limits. The least recently used notes go first. If a page has expired, start a fresh read; its old place does not authorize a write.
- A write keeps the byte order mark and each existing line ending, even when they differ. New lines follow their neighbours. Undo restores even the deleted line endings while the original version is kept and the text still matches the write. The editor also keeps the deleted line endings on its undo step and restores them on save only if the resulting text matches. Unrelated changes to line endings on disk are left alone.
- What is given is written as it was given. Only line ends, the blank lines around a block, the spaces around a cell and the prefix of the quote or list may differ. No list is numbered anew, and an open code block, formula or comment isn't closed: what can't be written as given is refused.
- Whoever writes is asked for at every turn, also after the changes have been worked out: a caller that has ended, or has lost a right, writes nothing more. The end of the operation counts until the file is replaced; what already stands in an open note is taken out again then, as if it had never been. The receipt of what is written is finished all the same. A dialog that closes ends nothing that a person has sent.
- A module writes for one of its own operations. Its caller has to be allowed to read the note and to call that operation. Within the module's own regions that is enough; what it changes outside them is asked for as the same edits of `docmodel.patch`, and refused if they can't say it, for example across the region of another module. The regions of other modules can be neither changed nor made.
- With a `key` the text before and after is kept on the device before the note is touched, also if the note reads as wanted already. If it is certain that nothing was written, what was kept is taken away again. After a crash the same key finds the one (nothing was written) or the other (it was). If the note reads otherwise by then, the answer is `conflict`, and nothing is written twice.
- One key is one call: the note, the version, the places, the texts. Calls with the same key wait for each other. The same call again never writes twice; any other one is refused with `reused`.
- `saved` says whether the file got the words. `false` means that they stand in the open note and are saved with it. Until the file is known to have them, the same call again has them saved, if they still stand whole in the open note, and is a `conflict` otherwise.
- Only the file proves that a write with a `key` is `saved`: it reads as the write left it, or as one of the later texts in which the write stood whole. For that `docmodel` follows a write that isn't saved yet, letter by letter, through every edit that the editor reports, also those of other devices, and looks at the file whenever it changes. A change that it hasn't seen, such as one while the note was closed, ends this, and equal words elsewhere prove nothing.
- A dry run (`dryRun`) with the same request and `key` tells what became of the write and changes nothing. `kept` is what was noted, `meant`, `pending` or `saved`; it is missing if nothing was begun. `already` as false means that nothing was written. `conflict` means that it was `meant` and nobody can tell what became of it. Only the last 300 writes are kept, so a missing one says nothing about an older write.
- `already` means that it was written once before, not that it still stands: a person may have undone it. `wrote` is the version right after that write. If it is another one than `version`, the note has changed since, and `back` is empty.
- Line ends, a byte order mark and everything outside the change stay as they are, byte for byte.

## An answer that grows

The box hangs in the editor at the beginning of a line and is no part of the text. New text is drawn into the box directly, at most every 32 ms, without a transaction, so it disturbs neither typing nor the composing of a character. If its block is deleted, or can't be told any more after a change from the disk, the box says so, and `finish` is refused with the blocks that may be meant. The place where the box hangs then is a guess and never written to. Only two things bring it home: the undo of exactly the edit that deleted it or wrote over it, as the history of the editor reports it, and its `^id`, once it stands in the note again. The same words pasted or typed are a new paragraph.

An answer has one owner. While it grows, `begin` refuses its key as `busy`, also for the same request. Once it is over, the key is answered from what was kept: the same request with the same text was written `already`, also after a restart and when its paragraph has given way to the answer; another one is `reused`.

An answer ends with its caller until `finish` is called. From then on it is written, or refused, whatever becomes of the caller. While its caller lives, an answer that was refused, also by the disk, is shown again as it was.

## Limits

- In Obsidian the guard still refuses every write into a private folder with `forbidden`, also one that the person or his own agent asks for.
- The box is drawn in the editor, not in Reading view.
- `docmodel.changed`, which tells other modules what has changed in a note, comes with the first module that listens.
- Obsidian 1.16.2 was used for the check `test/modules/docmodel/docmodel.app.check.ts`, whose phone is the one that Obsidian emulates; a real phone has not been checked.
