# Templates (`template`)

English | [简体中文](README.zh-CN.md)

Makes notes or inserts structured passages from ordinary Markdown templates with `{{…}}` blanks, dates, forms and tasks, and takes everything back in one step.

## Contract

Declared in `Obsidian/orbit/src/contracts/template.ts`:

- `template.list`: lists templates in the configured, Obsidian or Templater template folder with counts of blanks, tasks and left-out parts.
- `template.get`: previews the filled note, blanks, planned tasks and skipped Templater parts without writing. Above 500,000 characters, the preview omits the text and keeps the blanks editable. Creation and insertion refuse the whole result rather than cutting it short.
- `template.create-note`: creates a note and links each selected `{{task}}` checkbox to its task. Ticking the line submits the task for review; finishing the task ticks its line. If Orbit cannot identify one editable checkbox without changing its wording or signs, the task links to the note instead and the line stays as written. For creation and insertion, if the template or any nested include is private or its sharing status is unknown, choose a private destination and deselect all team tasks.
- `template.insert`: inserts a template at a block or end of an existing note, adding only missing frontmatter properties.
- `template.undo`: reverses a template run in one step (tasks first, then note if unchanged since).
- `template.create`: saves an existing note as a template or writes one of the 5 ready-made examples. If the source is private or its sharing status is unknown, the template folder must be private.
- `template.open`: opens the template picker, questions, preview and save dialog.
- `template.keep-run`: records device-local run state for interruption recovery and undo.

Under **Writing and export**, **Advanced settings**, pair a folder with a template (`template.for-folders`). Creating an empty note there opens the closest matching template for preview. Nothing is inserted until you confirm.

## Files

| File | What it does |
| --- | --- |
| `templater.ts` | Static Templater expression reader and `tp.file.include` expansion up to depth 5 |
| `read.ts` | Parses template metadata, blanks, code-safe tokens, `orbit` forms and checkbox tasks |
| `fill.ts` | Evaluates date offsets, fills blanks into YAML and Markdown, strips `{{cursor}}` and merges properties |
| `examples.ts` | Bilingual ready-made templates (`meeting`, `design`, `decision`, `weekly`, `log`) |
| `list.ts` | Resolves template folders, checks note privacy and runs Pinyin-aware search |
| `make.ts` | Resumable `template.create-note` and `template.insert` with task creation |
| `undo.ts` | One-step `template.undo` keeping externally modified notes or tasks |
| `save.ts` | Implements `template.create` from notes or examples |
| `dialog.ts` | Marks the chosen template with a check, shows blank counts and task choices, and previews plain text without changing the Markdown used for insertion |
| `typing.ts` | Slash trigger `/` contribution for inserting templates |
| `for-folder.ts` | Folder default template watcher and interrupted-run recovery prompt |
| `index.ts` | Wires operations and contributions |
