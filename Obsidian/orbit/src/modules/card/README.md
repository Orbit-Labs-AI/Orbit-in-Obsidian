# Link cards

English | [简体中文](README.zh-CN.md)

A link card is a view of an ordinary Markdown link. The note stores its display choice and optional width, not a copy of the page. For example, `[Field guide|440](https://example.org/guide "card")` asks for a card 440 pixels wide.

## Where the work happens

- `place.ts` registers one provider with the editor and the Markdown renderer. The renderer leaves strict fields alone and omits controls on paper. When the module stops, the links return.
- `desk.ts` shows kept answers immediately. A nearby card starts a 300 ms wait within 600 pixels of the viewport; leaving cancels that interest. The desk and store decide whether to use the network. A press loads one card or one picture on a phone.
- `menu.ts` asks again for the location when an action is pressed. The address used to open or copy a link includes its fragment, even if the cache is shared. Other modules add commands through the card menu.
- `width.ts` previews a drag locally. Escape cancels; releasing saves once. A centred card moves both edges. On a phone use **Wider** or **Narrower**.
- `change.ts` asks the document model to make the edit against the current note. A moved address must be unique. A missing or ambiguous target, a title that would be lost, or a denied edit leaves the note unchanged.

## Checks

Run `node --test test/modules/card/hand.test.ts test/modules/card/change.test.ts` here, then `node test/modules/card/card.app.check.ts` in the isolated Obsidian harness. The walk uses synthetic pages, an offline site and an in-memory clipboard.
