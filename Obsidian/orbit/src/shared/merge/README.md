# Three-way merge

English | [简体中文](README.zh-CN.md)

Use `merge(kind, { base, ours, theirs })` from [index.ts](index.ts) to join two strings that descend from the same text. The result has `text`, `clashes`, `origin` and `steps`. It does not read files, choose a carrier, check permissions or write a note.

- `note` reads the shared Markdown tree. It keeps comments and other gaps between properties, matches properties by key, treats tags and other set fields as sets, aligns headings and list items, recounts automatic numbers and ignores table padding when matching rows. It keeps code and formula lines intact. A generated review banner is special only when its request, reviewers, wording and fold match.
- `text` aligns lines and then words within likely edits. A date or amount is one token. If a sentence moved into a disputed passage, the merge checks what would disappear before accepting a deletion.
- `lines` never combines words within a line.
- `json` and `canvas` match object keys and arrays of objects with unique IDs, including nodes and edges. Other arrays are single values. When both sides change a collection, surviving keys and IDs follow the base order, then new ones sort by name. Equivalent decimal spellings are accepted. Invalid or lossy JSON is held whole.

An unchanged side yields the other string byte for byte; identical edits stand once. Swapping the sides leaves the published bytes unchanged. Only `preview` gives the local draft priority over the other one, including for line endings and insertion order. Never publish a preview as a converged result. For ordinary files, a mixed draft is checked against each input. If a retry would change its bytes, `unsafe` holds the two originals for review. This can cost two extra merges. The old managed-task codec controls its own retries. A unilateral deletion removes unchanged material; additions belong in the text or a clash. The [law tests](../../../test/shared/merge/laws.test.ts) and [replay tests](../../../test/shared/merge/replay.test.ts) check generated cases, not every possible history.

Use `base: null` when the origin is missing and `unrelated: true` when it is known to be wrong. An empty string is a real origin. When one save extends the other, no common word or just one distinct Han character in a nonempty base signals an unrelated origin. Without an origin a containing version wins; otherwise both are held. Text alone cannot establish ancestry.

A clash names the reason, versions, UTF-16 range, quote and context or a JSON pointer. `apply(current, clash, "ours" | "theirs" | "base")` returns the new text or `null` if the target changed or cannot be located uniquely. Context stops before the next clash, so choices can be made in either order. Repeated targets also carry an occurrence index and count. Keep the record on refusal. Authorize the choice before writing.

`steps` counts alignment inputs, candidate matches, boundary probes and structured visits. A single prose edit can skip unchanged Markdown, including inline code and tables. A possible open block requires checking its prefix; a spanning block can force a full parse. Comparing and emitting whole strings still takes linear work.

Review these cases by hand:

- Moving a section while another writer changes it can leave a line under its old heading or retain both copies.
- Adding a column and a row concurrently can leave that row one cell short.
- Choosing a whole disputed paragraph can undo a separate sentence edit in it.

To add a kind, extend `Kind` in [types.ts](types.ts), dispatch it in [index.ts](index.ts), define its safe choice and add it to the seeded laws. Run `node --test --test-timeout=20000 Obsidian/orbit/test/shared/merge/*.test.ts` at the repository root.

## Older builds

Managed task pages need the old format's codec via `tasks`. Without it, a contested page stays whole. [tasks.ts](tasks.ts) follows an edit to a matching task in another page, with both texts provided by the caller. The owner checks rights and relations. Ordinary text choices cannot change a managed record.
