# Writing into notes (`Pages`)

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

`Pages` (`host.pages`, only for `docmodel`) is the one door through which Orbit writes into a person's notes. All work on one note runs one after the other, also when the note gets another name meanwhile. The queue belongs to the file: when the file is deleted, it ends at once, and nothing of it is written into a new file at the same path.

## What it promises

- A closed note is read, given to `work` and replaced in one step (`Vault.process`). If the file changed in between, `work` runs again with the new text.
- An open note:
  1. `turn` waits while somebody composes (Chinese input, for example).
  2. A change of the file is first joined into all editors. If it clashes with unsaved words, the turn answers `null` and changes nothing.
  3. `now.raw` holds the unsaved words, in the line endings of the file. A byte order mark isn't part of it, as in Obsidian's own reading; every write puts it back. The change goes into the editors as small transactions that stay out of the person's undo history.
  4. The file is replaced only if it still is what the turn began with. Otherwise it stays, the change remains in the editors, and `then(false)` runs.
  5. If the turn is cancelled, the write fails or `work` throws, only Orbit's own change is taken back, as soon as no character is being composed. What the person typed meanwhile stays, and undo and redo of the editor know nothing of the turn.
- Saving and closing never refuse because of a clash. The person's text is saved with every line that joins. Before that, the other version of the passage is kept on this device as one record, in the form of the earlier conflict records. The person is told once for as long as the note is open. The operation “Show both versions of a passage” shows them; the later module `conflict` reads the same records. They follow the note when it is renamed.
- Properties join by themselves only if a key holds one plain value or a list of plain values, or two valid times on days that exist. Quotes, block text, comments, anchors and nesting are a clash that keeps both blocks as they are.
- If a note is deleted under unsaved words, or can't be written when it closes, its last text is kept in the same place. After a deletion the person is told once. The note isn't made again, and a new note at the same path never receives the text.
- Orbit's own carriers write through the same queue with `note(path, isSeen, bytes)`, which only the host has. It answers `false` and changes nothing if the file isn't as the carrier last saw it, clashes with unsaved words, or would be deleted under them. A program that writes the file without asking Orbit can still hit the moment between comparing and writing, and then one of the two versions is lost.
- What counts as open: every editor of the note in every window and a card of a canvas that shows the whole note. A card that shows one section has no editor of the whole page, so it isn't in `panes(path)`, but its unsaved words are joined all the same. A field in a dialog never counts.
- What counts as gone: only a file that doesn't exist. Any other failed read rejects the turn and keeps what is known.
- `host.pageChanged` comes once the text rests. Orbit's words are told as Orbit's when the editors get them, and marked as saved after the file is written. `typed` never contains a letter from Orbit, a paste, another plugin or the disk, and a word that is being composed is told once, after its end. `carrier` comes from the tracker of the file service. The text of a closed note isn't kept, so its next change from outside has `before: null`.

Before replacing a note, Pages records its path, previous contents and intended contents in this device’s IndexedDB under `private/pages-recovery/<id>.json`. It writes no temporary file in the vault. Obsidian’s `vault.process` can still leave a file briefly empty. Pages checks the file before clearing the record; it also clears a record if the write was refused before the file changed.

On startup, Pages waits for the [guard](../../modules/guard/README.md). If a pending write left a file missing, empty or cut off at a prefix of either version, Pages restores the previous bytes. A complete version, including an intentional empty result, or different text from another edit is left alone. A protected file is not rewritten; the record stays on this device for a later start.

## Where things are

| File | Holds |
| --- | --- |
| `engine.ts` | One state for each note; turns, saves and what comes from outside |
| `journal.ts` | Device-only recovery records and byte comparisons for interrupted writes |
| `join.ts` | Joining by lines, words and properties, with the place of each clash. The seam for the new merge library |
| `clash.ts` | The record of a clash, its storage and the operation that shows it |
| `rest.ts` | `pageChanged` with an honest origin |
| `adapter.ts` | Facts from Obsidian and its guarded methods |

Records of clashes lie in the storage of the device under `private/conflicts/<id>.json`, never in the vault, because the passage may come from a page that isn't shared. The [guard](../../modules/guard/README.md) keeps whole files in the same device database before replacement and handles the space limit independently of passage resolution.

The adapter guards `save`, `writeData` and `loadFileInternal` of `MarkdownView`, `writeData` and `loadFileInternal` of an embedded note, and the maker of embedded notes in `app.embedRegistry`. `close()` finishes the saves under way and puts everything back.

## Tests

`test/kit/pages` replaces Obsidian in tests. It hands over facts as the adapter does: a read fails or finds nothing, and the engine decides what that means. In the isolated Obsidian, on desktop and in phone emulation, run `obsidian.mjs`, `judge.mjs` and `clashes.mjs` in `test/platform/pages`; the last two take `--phone` and `--only=`, followed by the names of cases.

Run `node Obsidian/orbit/test/platform/pages/recovery.app.check.mjs` from the repository root to observe an uninterrupted batch and check recovery after killing the isolated app during ten batches and two streamed answers, one in a closed note and one in an open note.
