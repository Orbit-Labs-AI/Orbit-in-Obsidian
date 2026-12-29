# Three-way merge

English | [简体中文](README.zh-CN.md)

Call [`merge(kind, { base, ours, theirs })`](index.ts) with two versions of the same original. It returns `text`, `clashes`, `origin` and `steps`. It does not read files, choose a carrier, check permissions or write a note.

- `note` reads changed passages with the shared Markdown parser. It matches headings, list items and table rows, renumbers automatic lists and keeps code and formulas line-based. Properties merge by key. Plain list additions combine; competing quoted names, comments inside values and block scalars remain whole choices. Only valid days and UTC timestamps compete by time. A repeated key can put the properties in question without blocking body edits.
- `text` matches lines, then words. Dates and amounts are single tokens. `lines` compares whole lines only.
- `json` and `canvas` match object keys and arrays of objects with unique IDs, including nodes and edges. Other arrays are single values. Surviving keys and IDs keep their original order; new ones sort by name. Equivalent decimals are accepted. Invalid or lossy JSON stays whole.

When two additions meet, a line that continues the block above without a blank line goes first. If that does not decide the order, a line that continues into the block below goes last. This keeps [new list items and table rows](../../../test/shared/merge/borders.test.ts) in their blocks. A blank line separating a new paragraph from the next unchanged passage survives deletion of the block between them.

An unchanged side yields the other string byte for byte. Equal changes stand once. Swapping the sides leaves the published bytes unchanged. An uncontested deletion stands; additions belong in the text or a question. A retry with an old base can ask again or change the draft. It does not veto the first merge. Carry the actual common version forward. See the [laws](../../../test/shared/merge/laws.test.ts) and [retry cases](../../../test/shared/merge/replay.test.ts).

Use `base: null` for a missing original and `unrelated: true` for a known mismatch. An empty string is a real original. If one save extends the other and the longer one does not contain the original, no shared word or just one shared Han character suggests a mismatch. Without an original a containing version wins; otherwise both are held. Text alone cannot prove ancestry.

A clash records the reason, three versions and a UTF-16 range with quote and context, or a JSON pointer. Store the document kind, original version, writer and time alongside it. [`apply(current, clash, "ours" | "theirs" | "base")`](index.ts) can follow a moved passage. Context stops at nearby questions. A repeated target has an occurrence index and count. Keep the record if the target changed or is ambiguous (`null`); for a whole-file question, merge afresh. Check permission before writing.

The carrier must save each choice as a record, even when someone confirms the version already shown. Confirmation changes no bytes. Without the record, a later merge sees only the other person's edit and can silently override that choice.

[`cut.ts`](cut.ts) skips common stretches before aligning changed passages. `steps` counts probes, alignment inputs, candidate matches and structured visits. Two sparse edits need not align the intervening paragraphs. Reading and emitting strings still cost time proportional to their length. A spanning block may need a full parse.

Review moved sections by hand: a line can stay under an old heading, appear twice or return after deletion from a moved list. Adding a column and a row together can leave a short row. Choosing a whole paragraph can undo a separate sentence edit in it.

Step 2 will address these three known cases:

- If both people add the same footnote number with different definitions, both definitions can survive without a question. A reference may then point to the wrong source.
- If one person splits a paragraph and the other deletes a sentence in it, the deleted sentence can reappear.
- Markdown treats two numbered lists separated only by a blank line as one list. An edit to the first can renumber the untouched second list.

To add a kind, extend [`Kind`](types.ts), dispatch it in [index.ts](index.ts), define its safe choice and add it to the seeded laws. Run `node --test --test-timeout=20000 Obsidian/orbit/test/shared/merge/*.test.ts` from the repository root.

## Older builds

Sync merges older task notes as text. On `Orbit/Tasks.md` it [checks the generated section](../../modules/sync/conflict/tasks.ts) in all three versions before reusing it. It merges the surrounding words normally. Choosing text never changes task records. The [review banner](old/review.ts) needs a matching request, reviewers, wording and fold.

The [compatibility tests](../../../test/shared/merge/legacy-cases.ts) use the dev.23 inputs with the publishing function and real choices. The following expectations differ or are no longer required. Stronger checks that still pass remain in place.

| Cases | Rule |
| --- | --- |
| Concurrent additions, formatting and task cards | Both devices use the same order and visible version, not the local one. |
| text-merge 3 and replay tests | A retry can ask again. Check that additions survive. |
| text-merge 4, 5, 6, 11, 17, 18, 28, 30 | Similar rows or a shared replacement need not cause a question when both edits fit. |
| text-merge 23, 27 | The question may include a gap. Deleted parents need not return. |
| text-merge 31–33, 37, 43–45; text-kept 1, 2, 4–8, 12–17, 20 | A fragment, rewording or repeated copy may be in a choice rather than restored to the draft. Following moves is separate work. |
| text-numbers 4, 9, 11 | A choice uses its author's number. An unclosed fence may require a question. |

File deletion, binary copies, copy names, cross-device task scenarios and review admission belong to the carrier. A quoted fence with a lazy continuation follows the shared parser, covered by [choices.test.ts](../../../test/shared/merge/choices.test.ts).
