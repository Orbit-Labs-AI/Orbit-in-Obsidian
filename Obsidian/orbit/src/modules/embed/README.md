# Embedded items (`embed`)

English | [简体中文](README.zh-CN.md)

Lets tasks, decisions, reviews, projects, threads and messages appear directly inside notes as live inline links, standalone cards or live blocks, while staying readable Markdown without Orbit.

## Contract

Declared in `Obsidian/orbit/src/contracts/embed.ts`:

- `embed.list`: lists all items named in a note with their present title, state, sentence and whether the text in the note is outdated.
- `embed.get`: produces the Markdown for an item as a `link`, `card` or `block`.
- `embed.update`: switches an item in a note between `link`, `card` and `block` in one step of undo.
- `embed.update-titles`: replaces outdated item titles in a note while preserving custom labels.
- `embed.list-places`: lists the notes and lines that name an item. In item details, expand **Notes that name it** and choose **Find notes that name it** to search. Opening the item alone does not read the notes.
- `embed.open-here` and `embed.open-picker`: commands to open the item at the cursor or insert an item.
- `embed.kinds`: contribution point for item kinds outside `detail.items`.

## Files

| File | What it does |
| --- | --- |
| `known.ts` | Deduplicated subscription hub over `detail.items` and `embed.kinds` |
| `read.ts` | Implements `embed.list`, `embed.get` and plain paper formatting |
| `form.ts` | Implements `embed.update` and `embed.open-here` |
| `titles.ts` | Implements `embed.update-titles` and the `embed.stale-title` lint rule |
| `places.ts` | Implements `embed.list-places` and the `embed.where` detail part |
| `insert.ts` | Implements `embed.open-picker`, managed cursor insertion and pasted address formatting |
| `picker.ts` | Implements the `embed.picker` dialog over `search.items` |
| `paste.ts` | Wires `ui.pasting` for item addresses (link, card, live block, plain) |
| `marks.ts` | Live inline/card marks and click popover with next step and form switches |
| `index.ts` | Wires operations and contributions |
