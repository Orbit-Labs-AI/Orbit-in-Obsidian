# Interactive blocks (`genui`)

English | [简体中文](README.zh-CN.md)

Provides built-in interactive block kinds for notes, mounted by the `component` framework.

## Contract

Declared in `Obsidian/orbit/src/contracts/genui.ts`:

- `buttonKind` (`genui.button`): a single button bound to one operation opened to notes, showing the operation's full sentence beside it before pressing.
- `formKind` (`genui.form`): a single-column form adding a row to a table in the note (`component.add-row` by default) or running another declared note operation with user-filled inputs.

## Behaviour

- Button: validates `does` as an exact operation ID, requires all missing inputs to be supplied in the block, and displays the full operation sentence beside the button (and as its screen-reader description).
- Form: defaults to `into: table above` and `component.add-row` when `does` is omitted; rejects combining `into` and `does`; derives fields from table columns or operation input schemas, persists drafts via the frame's `keep`/`drop`, locks fields while sending, never clears itself until the frame confirms `done`, and offers explicit recovery choices on `uncertain` outcomes.
- Completion (`genui.complete`): only inside an `orbit` fence, the editor offers enabled block kinds, then unused keys and their declared options. Type in English or Chinese. Picking a suggestion inserts its canonical spelling and preserves the indentation and any key already typed. Free text and note contents are not suggested.
