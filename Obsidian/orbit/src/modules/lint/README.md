# Note checks (`lint`)

English | [简体中文](README.zh-CN.md)

Lists what is broken in a note, a folder or the whole vault, marks problems in open notes and applies repairs on request through `docmodel.patch`.

## Contract

Declared in `Obsidian/orbit/src/contracts/lint.ts`:

- `lint.check`: checks one note (by path or lasting key), a folder or the whole vault, or unsaved Markdown text. For a task title or description, pass `task` with `text` to resolve names using that task’s saved choices. Changes nothing. Returns repairs for single notes and unsaved text; folder checks list findings first so a note can be inspected on demand.
- `lint.open`: opens the Note checks side view for the active note, a named note or folder, or the vault.
- `lint.set-aside`: records device-local findings in `lint.aside` that a person chooses not to see, or restores them.
- `lint.rule`: contribution point for other modules (`cite`, `component`, `mention`, `property`) to contribute their own rules.
- `lint.mark-in-notes` and `lint.quiet-rules`: personal settings controlling inline underlines and disabled rules. Merge conflicts (`lint.conflict`) are always checked and cannot be switched off.

## Files

| File | What it does |
| --- | --- |
| `desk.ts` | Shared live watcher, 8 ms time-sliced folder scanner, privacy-checked link surroundings, guest rule runner and batched `docmodel.patch` repair |
| `edits.ts` | Converts character-range repairs into exact `docmodel.patch` edits |
| `rules/structure.ts` | Merge conflicts, open code/formula/comment blocks, duplicate block IDs, uneven tables and skipped heading levels |
| `rules/links.ts` | Broken links, broken embeds, future-note hints, missing image descriptions and up to three destination suggestions |
| `marks.ts` | `editor.note-marks` provider underlining `wrong` findings with dotted marks and a click popover |
| `choose.ts` | Popover to toggle rules and restore set-aside findings |
| `view.ts` | Side view grouping broken findings above suggestions, with single and batch repairs, Undo toast and folder progress |
| `index.ts` | Wires operations, view, inline marks and built-in rules |
