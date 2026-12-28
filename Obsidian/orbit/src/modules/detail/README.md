# Module `detail`

English | [简体中文](README.zh-CN.md)

Opens any item in one dialog, the same from everywhere. A new item is the same page, empty. The [contract](../../contracts/detail.ts) says what a module gives so that its items open here; the task is the [first example](../../contracts/task.ts) (`taskItem`), with its code in [`task/page.ts`](../task/page.ts).

## What it does

- `detail.open` shows an item, at a named part if one is given, with its neighbours in the list for previous and next. While a person looks at something, an agent can only offer an item.
- `detail.open-new` shows the empty page of an operation, such as `task.create`. Each empty page keeps its words and its key for sending on this device until the item exists.
- `detail.showing` tells the list behind which item is shown, and with `open: false` which row gets the focus back.

## How a module adds a kind of item

1. Describe the page in the contract of the module with `itemKind("lamp")`: `field`, `part`, `item`. The control follows from the type of the record. A page that can't be drawn is refused when the module is loaded.
2. Give it: `give(items, { id: "lamp.item", feature: "detail.item", data: lampItem })`.
3. Its code answers with `ItemNow`: values, texts, path, state, lines and the steps that this person may take now.
4. Make every change with `act(operation, input, expect)`. `expect` holds the revisions of what the page showed. Rights and states stay with the owner of the record.
5. Set and clear every field in a test, and read the record afterwards.

A module can also add a part to the items of others through `detail.parts`.

## Tests

```sh
node --test Obsidian/orbit/test/modules/detail/rules.test.ts
node --test Obsidian/orbit/test/modules/detail/desk.test.ts
node --test Obsidian/orbit/test/modules/detail/page.test.ts
node Obsidian/orbit/test/modules/detail/detail.app.check.ts <folder for pictures>
```

The third opens the page in Chrome with the real kernel and a plain field. The last one needs Obsidian Desktop; it checks the real field in an isolated vault, also after Obsidian was killed.
