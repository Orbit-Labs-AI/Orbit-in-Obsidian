# Link cards

English | [简体中文](README.zh-CN.md)

A link card is a view of an ordinary Markdown link. The note stores its display choice and optional width, not a copy of the page. For example, `[Field guide|440](https://example.org/guide "card")` asks for a card 440 pixels wide.

## Where the work happens

- `place.ts` registers one provider with the editor and the Markdown renderer. The renderer leaves strict fields alone and omits controls on paper. When the module stops, the links return.
- `desk.ts` shows kept answers immediately. A nearby card starts a 300 ms wait within 600 pixels of the viewport; leaving cancels that interest. The desk and store decide whether to use the network. A press loads one card or one picture on a phone.
- `menu.ts` asks again for the location when an action is pressed. The address used to open or copy a link includes its fragment, even if the cache is shared. Other modules add commands through the card menu.
- `width.ts` previews a drag locally. Escape cancels; releasing saves once. A centred card moves both edges. On a phone use **Wider** or **Narrower**.
- `change.ts` asks the document model to make the edit against the current note. A moved address must be unique. A missing or ambiguous target, a title that would be lost, or a denied edit leaves the note unchanged.

## Settings, sample preview, cache and diagnosis

- `src/contracts/card.ts` declares all 21 link card settings, `card.check`, `card.kept`, `card.look`, and takeover helpers `invertOffline` and `readShowIn`. `card.fetch-online` defaults to `false` on fresh vaults while takeover writes explicit `true` when the legacy `offline` key was absent or `false`.
- `look.ts` maps watched settings to `CardLook` (`cardLook` and `lookSettings`), shared between live views and the sample preview dialog.
- `kept.ts` provides the `card.kept` settings part under Writing and export -> Advanced, displaying the live device cache count, Customize card look, Clear (forwarding saw-time revisions via `Press.expect` to `card.delete-cache`), and the website/Cloudflare/AliDNS disclosure.
- `sample.ts` implements the `card.look` dialog using `drawCard` for a zero-network live sample and `config.setting-rows` for all 7 layout rows, 8 X post checks, team lock states, and Restore defaults.
- `check.ts` implements `card.check`, reading notes through `docmodel.moments` (so private notes return `no-note` to shared agents) and reporting why cards do not appear: feature off, shown nowhere, offline, archived or excluded note, link not alone on its line, protected blocks, `nocard`, disabled named X links, missing `card` title, non-HTTPS URLs, or refused/failed sites.

## Checks

Run `node --test test/modules/card/hand.test.ts test/modules/card/change.test.ts` here, then `node test/modules/card/card.app.check.ts` in the isolated Obsidian harness. The walk uses synthetic pages, an offline site and an in-memory clipboard.

Run `node Obsidian/orbit/scripts/check-settings.ts`, `node Obsidian/orbit/scripts/boundaries.ts`, `node Obsidian/orbit/scripts/registry.ts`, `node Obsidian/orbit/scripts/docs.ts --check`, and `node --test test/modules/card/check.test.ts test/modules/card/settings.test.ts test/modules/card/sample.test.ts test/modules/card/module.test.ts`.
