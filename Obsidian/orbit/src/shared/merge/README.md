# Three-way merge

English | [简体中文](README.zh-CN.md)

Use `merge(kind, { base, ours, theirs })` from [index.ts](index.ts) to join two strings that descend from the same text. The result has `text`, `clashes`, `origin` and `steps`. It does not read files, choose a carrier, check permissions or write a note.

- `note` reads the shared Markdown tree. It matches properties by key, treats tags and other set fields as sets, aligns headings and list items, recounts automatic numbers and ignores table padding when matching rows. It keeps code and formula lines intact. A generated review banner is special only when its request, reviewers, wording and fold match.
- `text` aligns lines and then words within likely edits. A date or amount is one token. If a sentence moved into a disputed passage, the merge checks what would disappear before accepting a deletion.
- `lines` never combines words within a line.
- `json` and `canvas` match object keys and arrays of objects with unique IDs, including nodes and edges. Other arrays are single values. Invalid or lossy JSON is held whole.

An unchanged side yields the other string byte for byte; identical edits stand once. Swapping the sides leaves the published bytes unchanged. Only `preview` gives the local draft priority over the other one, including for line endings and insertion order. Never publish a preview as a converged result. Replay with either side should leave the joined text unchanged. A unilateral deletion removes unchanged material; additions belong in the text or a clash. The [law tests](../../../test/shared/merge/laws.test.ts) check generated cases, not every possible history.

Use `base: null` when the origin is missing and `unrelated: true` when it is known to be wrong. An empty string is a real origin. Nested saves with no shared words in the base also signal an unrelated origin. Without an origin a containing version wins; otherwise both are held. Text alone cannot establish ancestry.

A clash names the reason, versions, UTF-16 range, quote and context or a JSON pointer. `apply(current, clash, "ours" | "theirs" | "base")` returns the new text or `null` if the target changed or cannot be located uniquely. Keep the record on refusal. Authorize the choice before writing.

`steps` counts alignment inputs, candidate matches, boundary probes and structured visits. One edited prose line in a large plain note can skip the unchanged surroundings. Comparing and emitting whole strings still takes linear work; structural changes can require a full parse.

To add a kind, extend `Kind` in [types.ts](types.ts), dispatch it in [index.ts](index.ts), define its safe choice and add it to the seeded laws. Run `node --test Obsidian/orbit/test/shared/merge/*.test.ts` at the repository root.

## Older builds

Managed task pages need the old format's codec via `tasks`. Without it, a contested page stays whole. [tasks.ts](tasks.ts) follows an edit to a matching task in another page, with both texts provided by the caller. The owner checks rights and relations. Ordinary text choices cannot change a managed record.
