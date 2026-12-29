# Component framework (`component`)

English | [简体中文](README.zh-CN.md)

Turns readable `orbit` fenced blocks in a note into live views, error explanations with one-click repairs, and frozen Markdown for exports and agents. Also lays out callouts inside a `multi-column` callout side by side when there is room.

## Contract

Declared in `Obsidian/orbit/src/contracts/component.ts`:

- Contribution points:
  - `kinds` (`component.kind`): block kinds declared by modules, with their lines, queries and drawings.
  - `acts` (`component.act`): operations open to note buttons and forms, validated and bound against the note and workspace.
  - `nameSources` (`component.names`): named choices for projects, people, labels, metrics and other spaces.
- Operations:
  - `listKinds` (`component.list-kinds`): lists active kinds, their lines, examples and open note acts; hides team-only kinds when working alone.
  - `checkBlocks` (`component.check`): checks every `orbit` block in a note or one standalone block, returning `docmodel` places and actionable repairs.
  - `getBlock` (`component.get`): reads one block in a note under the caller's own permissions and renders its current state as frozen Markdown with its day.
- Surface:
  - `orbitFence` (`component.orbit`): mounts interactive `orbit` blocks in Reading view, Live Preview, hover popovers and Canvas cards.

## Behaviour

- Offscreen gating and height retention: a block asks for no data and draws nothing until it is within one screen of the viewport. When it leaves the viewport, its subscription closes and its last measured height is held so the note does not jump.
- Shared subscriptions and frame batching: blocks asking the same question share one subscription, coalesce answers to one animation frame, renew on declared signals, and release the subscription when the last reader leaves.
- Quiet note updates: `filesChanged` re-checks only the tables and headings a block actually depends on; prose typed elsewhere in the note triggers zero redraws.
- One midnight alarm: all mounted blocks share a single kernel midnight alarm (plus wake refresh in `alarms()`) to update `today`; when no blocks are mounted, zero timers remain scheduled.
- Note place and archive safety: uses `screen.stands` (`NotePlace`) to track the live path, surrounding text, `archived()` state (both folder paths and Obsidian's excluded files), and real user presses. If `archived()` changes after drawing, any press is refused as `stale`. In Canvas cards where `around()` is null, freshness checks the block's own text.
- Errors and repairs: syntax, binding and table mistakes show the source lines with wavy marks, plain explanations and one-click repair buttons that patch the note via `docmodel.patch` with Undo. `skipped` (appearance-only) mistakes fold into a disclosure below the drawn block. Kinds from switched-off modules explain which switch turns them on. Throws in `place`, `wants` or `shows` are isolated per block and reported to the host.
- One centre and responsive columns: a block has no outer box or nested frame; list ticks execute actions with Undo while clicks elsewhere on a row open detail; `multi-column` callouts arrange child callouts side by side where wide enough and stack into one column on narrow screens.

## Writing a block as an agent

Call `component.list-kinds` in the current workspace. Choose a returned example and put it inside an `orbit` code fence. For a chart under a table, start with `chart: Birds seen each month` and add `as: bars` on the next line. Run `component.check` against the note and correct any findings. Use the returned place and revision with `component.get` to read the snapshot. Two identical blocks may refer to different tables. Word export resolves each one by its place in the containing note, including embedded notes.

## Limits

- `component.add-row` and `component.drafts` are added by `block-press` (piece 2); form/button kinds and drawers by `block-form` (piece 5); numbers/chart/outline by `block-figures` (piece 4); task/decision kinds and legacy fences by pieces 6 and 7; insert/edit/to-text/skill by piece 8.
