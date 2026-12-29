# Templates (`template`)

English | [简体中文](README.zh-CN.md)

Makes notes or inserts structured passages from ordinary Markdown templates with `{{…}}` blanks, dates, forms and tasks, and takes everything back in one step.

## Contract

Declared in `Obsidian/orbit/src/contracts/template.ts`:

- `template.list`: lists templates in the configured, Obsidian or Templater template folder with counts of blanks, tasks and left-out parts.
- `template.get`: parses a template and previews the filled note text, blanks, planned tasks and left-out Templater parts without writing.
- `template.create-note`: creates a note and its `{{task}}` checkboxes as Orbit tasks in a resumable run.
- `template.insert`: inserts a template at a block or end of an existing note, adding only missing frontmatter properties.
- `template.undo`: reverses a template run in one step (tasks first, then note if unchanged since).
- `template.create`: saves an existing note as a template or writes one of the 5 ready-made examples.
- `template.open`: opens the template picker, questions, preview and save dialog.
- `template.keep-run`: records device-local run state for interruption recovery and undo.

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
| `dialog.ts` | Template picker, blank form, task selection and preview dialog |
| `typing.ts` | Slash trigger `/` contribution for inserting templates |
| `for-folder.ts` | Folder default template watcher and interrupted-run recovery prompt |
| `index.ts` | Wires operations and contributions |
