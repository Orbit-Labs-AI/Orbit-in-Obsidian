# Module `detail`

English | [简体中文](README.zh-CN.md)

Opens any item in one dialog, the same from everywhere. A new item is the same page, empty. The [contract](../../contracts/detail.ts) says what a module gives so that its items open here; the task is the [first example](../../contracts/task.ts) (`taskItem`), with its code in [`task/page.ts`](../task/page.ts).

## What it does

- `detail.open` shows an item, at a named part if one is given, with its neighbours in the list for previous and next. While a person looks at something, an agent can only offer an item.
- `detail.open-new` shows the empty page of an operation, such as `task.create`. It takes only what that page shows and the operation accepts, and refuses anything else by name. Each empty page keeps its words and its key for sending on this device, for its author and workspace, until the item exists. Set `creates.stays` to keep the dialog open on the saved item, with **Undo** in its creation message. Otherwise the blank closes.
- Two versions of a field, written on devices that did not know of each other, stand on the page with who and when. The choice goes through `ops.resolve-conflict`, with the revision that was shown. For a structured field, `ItemCode.version` can give the words for each version. A value that cannot be displayed cannot be chosen.
- A slip that stays open keeps the value and version with which it opened. A change in between is said, and the choice is asked for anew.
- The page has one order for every kind: title, one row of facts, the text, one row of tabs, and last the acts, which stay in sight below a long text.
- What an item is about stands open in the middle (`place: "centre"`); every other part is a tab. Parts that name the same `tab` share it: `tabs.relations` holds what the item is tied to and where notes name it, `tabs.history` all that has happened to it. A tab keeps for the person whether it is open.
- A fact that is set and can be changed is a control in the row, and **Add** holds what is still empty. It stays beside the last fact even when the row wraps. A fact that is only read, or whose typed value waits to be saved, stands under **More details**. What a tab can add is offered in that tab and not under **Add**.
- In **Subtasks**, the split action sits next to the plus. The task supplies the checklist steps and the operation through `PartCode.split`. The dialog keeps unsent titles in the same draft store as single additions and submits only the selected steps against the parent version shown.
- What can be added to the centre (a part there with `add`) is the one filled act while no step is `next`. It is typed in place, one after the other, until Escape.
- A part says in its own words what it holds (`says`): folded, that is its word in the line; in the centre, one more clause of the sentence. With its rows it can name the way to all of them (`whole`), which leaves the dialog for the place where they are at home.
- A line can open the field that puts it right (`mends`). A field marked `chosen` takes only what its list offers; a choice that has no key yet gets one through `make`.
- `creates.anyway` names the refusal that a person may overrule on an empty page, and what goes along then.
- A step happens at once, with everything in `along`; `cameOf` says in one line what came of it, what went along and what stayed, and Undo takes all of it back. Only words that are the act itself (`words.needed`, such as what is missing when work goes back) are asked for; others can be given from All actions. One that `destroys` stands last among all actions, and each part can say in the same line what stays of it (`stays`).
- Over words that the device can't keep, the dialog asks before it closes.
- `detail.copy-link` (offered as **Copy link** on items, task rows and item comments whenever the clipboard service is present) returns `{ link }` with an `obsidian://orbit?open=item&…` address through `ui-links` (`link.ts`), optionally pointing to a part or comment (`at`). Only person calls write to the clipboard and show a toast; agents receive the link without touching the local clipboard. Opening a missing, deleted or forbidden item or comment shows one neutral sentence that reveals nothing.
- `detail.showing` tells the list behind which item is shown, and with `open: false` which row gets the focus back.

## Reading changes

Open History to see the latest edits first. Scrolling brings in earlier entries. Take this value sends the field’s normal change with the revision on the page. It does not undo the rest of the edit. An import is marked as such; a missing author or date stays unknown.

`detail.list-changes` takes an `item` and an optional `limit` of 1 to 100. Pass `more` back as `after`, or supply `act` to open just that entry. A field with `known: false` has no verifiable previous value. A partial page says so. If a batch also changed something the reader cannot see, only the permitted changes appear, without the batch’s report or output.

## How a module adds a kind of item

1. Describe the page in the contract of the module with `itemKind("lamp")`: `field`, `part`, `item`. The control follows from the type of the record. Use `addLabel` to name the menu that adds details. A page that can't be drawn is refused when the module is loaded.
2. Give it: `give(items, { id: "lamp.item", feature: "detail.item", data: lampItem })`.
3. Its code answers with `ItemNow`: values, texts, path, state, lines and the steps that this person may take now.
4. Make every change with `act(operation, input, expect)`. `expect` holds the revisions of what the page showed. Rights and states stay with the owner of the record.
5. Set and clear every field in a test, and read the record afterwards.

A module can also add a part to the items of others through `detail.parts`. The page of a project gets its tasks and its decisions in this way: [`task/of-project.ts`](../task/of-project.ts), [`decision/of-project.ts`](../decision/of-project.ts).

## Tests

```sh
node --test Obsidian/orbit/test/modules/detail/rules.test.ts
node --test Obsidian/orbit/test/modules/detail/desk.test.ts
node --test Obsidian/orbit/test/modules/detail/link.test.ts
node --test Obsidian/orbit/test/modules/detail/page.test.ts
node Obsidian/orbit/test/modules/detail/detail.app.check.ts PICTURES
node Obsidian/orbit/test/modules/detail/detail.app.check.ts PICTURES judged
node Obsidian/orbit/test/modules/detail/detail.app.check.ts PICTURES phone
```

`page.test.ts` opens the page in Chrome with the real kernel and a plain field. The `detail.app.check.ts` scenarios need Obsidian Desktop and an isolated vault: the real field, also after Obsidian was killed; giving, sending back, accepting and choosing between versions; and the page on an emulated phone.
