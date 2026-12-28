# Writing into notes (`Pages`)

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

`Pages` (`host.pages`, restricted to `docmodel`) is the single door through which Orbit writes into a person's notes. Every open or closed write goes through `Pages.turn`, serialized per normalized vault path, so nothing slips in between reading a note and replacing it.

## Contract and guarantees

- **Closed notes (`Vault.process`)**: `turn` reads the file, runs `work`, checks `signal.aborted` immediately before writing, and compares-and-replaces in one atomic `Vault.process` step. If disk bytes changed meanwhile, disk stays untouched and `work` runs again with the fresh text.
- **Open notes**:
  1. `turn` waits while any open pane of the note is composing (IME input such as Chinese Pinyin), waking immediately on `compositionend` or returning `null` cleanly when `signal` aborts.
  2. Before `work` runs, any disk change since the note's last known `diskBase` is joined into all open panes via `joinPages` (`join.ts`); if panes and disk cannot be joined cleanly, `turn` returns `null` without modifying disk or panes.
  3. `now.raw` carries the unsaved editor text encoded in the file's exact BOM and line-ending style (preserving untouched mixed endings). Changes applied by `Pages` use minimal CodeMirror transactions with `Transaction.addToHistory.of(false)` so cursor position and the person's undo stack stay intact; if `docmodel` already dispatched into `now.panes` inside `work`, `Pages` skips duplicate dispatch, and if a sibling pane refuses or `signal` aborts before writing, `Pages` rolls back its own pane edits.
  4. The file is replaced atomically only if `signal` is not aborted and disk bytes still match what was read at turn start. If disk changed meanwhile, disk stays untouched, `then(false)` runs, and `diskBase` remains at the previous base.
  5. Every later save (`MarkdownView.prototype.writeData`) and pane close (`onClose` / switching files) compares disk against `diskBase` and joins intervening changes instead of overwriting them, clearing `diskBase` once the last pane closes cleanly.
- **Multi-window panes (`panes(path)`)**: returns all connected `MarkdownView` CodeMirror editors showing `path` across every window (most recently focused first), excludes dialog/modal text fields even when mounted with a note behind them, and recognizes cross-window editor mirrors without losing `typed` origin.
- **Rested notifications (`host.pageChanged`)**: emits once per logical change after the text rests, with `before`, `after`, `saved`, and an honest `origin`. A burst or unsaved revision that mixes pasted or plugin-inserted text with typed characters is never marked `typed`.

## Merge seam and borrowed Obsidian internals

- **Three-way join seam**: `joinPages(path, base, ours, theirs)` in `join.ts` wraps a compact TypeScript port of the previous line/word/frontmatter three-way merge (zero Node APIs, works on phones). Callers and tests can supply a custom `JoinFn`, and the default swaps in one line once `src/shared/merge` lands.
- **Borrowed internals**: `adapter.ts` probes `MarkdownView.prototype.{writeData, loadFileInternal, onClose}` via `probePageInternals`, degrades gracefully when absent, and restores every wrapped method on `dispose()`.
- **Test kit replacement**: `test/kit/pages/index.ts` (`MemoryPages`, `MemoryPane`) runs on real `@codemirror/state` with undo/redo history, composing, multiple windows, dialog fields, deterministic `Clock`, and disk race/fault hooks.
