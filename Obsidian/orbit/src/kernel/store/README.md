# Reading the Orbit store

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This format reference was written by an agent and awaits human review.

To recover the shared records, take a copy of `Orbit/log/` from every device. Keep the originals, including damaged or unfamiliar files. A rename, a timestamp and the order in which files arrived tell you nothing about which values won. Device-only records, including drafts, are in separate local storage.

## File bytes

Paths below are relative to `Orbit/`. A writer is one run of one installation. It publishes a new file, never appends to a published file and never edits one.

- `log/<device>/<writer>-<first>-<last>.<sum>.jsonl` holds one batch. The device is 1 to 40 lowercase ASCII letters, digits or hyphens; the writer is 12 to 64 lowercase ASCII letters or digits. The endpoints are positive decimal positions in that writer's output, inclusive, without leading zeros. They are not an index of logical act IDs.
- `log/<device>/joined.<sum>.jsonl` is the concatenation of whole batches. An original and a joined copy may both exist.
- Text is UTF-8 without a byte-order mark. Each line is one JSON object followed by LF (byte 10), including the last. Before verification replace CRLF with LF and change nothing else. Each filename sum is the first 20 lowercase hexadecimal digits of SHA-256 over all those bytes. Do not reserialize JSON to verify a sum.
- Each batch ends with a separate object: `seal` is the signing key ID, or an empty string; `of` counts the immediately preceding act lines; `sum` is the same 20-digit calculation over those lines including their final LF, excluding the closing object. When present, `sig` signs those same bytes. The host supplies the signing and trust rules. A checksum is not proof of authorship.
- A file is at most 5,000,000 bytes or the carrier's lower limit, including the closing line. A local write stages a hidden file, flushes it, renames it and flushes the folder, or uses the host's whole-file write. Where the host cannot flush, only process termination is covered. Only the originating device retires smaller files, after reading the joined file back, finding the originals inside and getting positive confirmation for its exact path, byte count and sum. There is no time limit after which confirmation is assumed.

## Three complete files

The first act creates a task. The next replaces only its status. The last deletes what its writer had seen. The example uses synthetic data; each code block ends in LF.

`log/8tgapbo75k/id72vfbkgp93-1-1.c36ddc611e25eab78ce6.jsonl`

```jsonl
{"v":1,"act":"id72vfbkgp93.1","n":1,"at":"2026-01-01T00:00:00.000Z","device":"8tgapbo75k","by":{"person":"ann"},"via":"window","op":"tasks.create","do":[{"in":"tasks","id":"bnqoqb6592o739c5","made":true,"set":{"title":"Post draft","status":"open"}}]}
{"seal":"","of":1,"sum":"5e3b157dee23a15d3d14"}
```

`log/8tgapbo75k/id72vfbkgp93-2-2.0355f7a72b6f637e9479.jsonl`

```jsonl
{"v":1,"act":"id72vfbkgp93.2","n":2,"at":"2026-01-01T00:00:00.000Z","device":"8tgapbo75k","by":{"person":"ann"},"via":"window","op":"tasks.change","do":[{"in":"tasks","id":"bnqoqb6592o739c5","seen":["id72vfbkgp93.1"],"set":{"status":"doing"},"over":{"status":["id72vfbkgp93.1"]}}]}
{"seal":"","of":1,"sum":"e0ab2cc214bcf2859b32"}
```

`log/8tgapbo75k/id72vfbkgp93-3-3.506af20d04a084a6c9a9.jsonl`

```jsonl
{"v":1,"act":"id72vfbkgp93.3","n":3,"at":"2026-01-01T00:00:00.000Z","device":"8tgapbo75k","by":{"person":"ann"},"via":"window","op":"tasks.delete","do":[{"in":"tasks","id":"bnqoqb6592o739c5","seen":["id72vfbkgp93.1","id72vfbkgp93.2"],"set":{"$gone":["id72vfbkgp93.1","id72vfbkgp93.2"]}}]}
{"seal":"","of":1,"sum":"633cd3a25bd0ba447e38"}
```

## Decoding an act

| Property | Meaning |
| --- | --- |
| `v`, `act`, `n` | Format 1. The ID is 12 to 64 lowercase ASCII letters or digits, a dot and 1 to 9 decimal digits without a leading zero. The causal number starts at 1, advances beyond observed numbers and saturates at 9,000,000,000,000,000. |
| `at`, `device`, `by`, `via`, `op` | UTC ISO timestamp for display, device ID, author, entry and operation ID. The author contains `person` and optionally `agent` with `id`, optional `model` and optional `session`. Never order acts by the clock. |
| `do` | Array of changes committed together. One missing record predecessor holds the entire act. |
| `key`, `sum`, `out`, `writer` | Optional scoped request key, fingerprint of operation and input, answer and physical writer. A keyed act uses a digest of the key, input fingerprint, changes and answer, followed by `.1`. Treat the ID as opaque. This fingerprint is not a file checksum. |
| `after`, `cause`, `hops`, `undoes`, `words` | Optional previous local act, triggering act, automatic step count, reversed act and report (at most 20,000 UTF-16 code units). |

Each change names a collection in `in` and a record in `id`. Optional `v` is the collection version, default 1. `made: true` marks creation. `seen` lists the acts holding the record's values when the author looked. `set` maps each changed path to its new JSON value. Absence means untouched; null removes a value. Split a member path at the first slash only. A list's bare path holds explicit member order. Long text is present here in full.

## Reconstructing the records

1. Check each file and each line separately. Keep the path and reason for anything unreadable. If a joined file fails its outer checksum, recover only complete groups verified by their closing sums. Older whole files may lack closing sums. Keep unknown properties and skip newer formats. A malformed line does not invalidate a valid neighbour in a verified file.
2. Deduplicate by `act`, including across joined copies. Equal keyed effects count once, even for followers. If the same key names different effects, keep the dispute and refuse a retry. Among copies of one effect prefer the lower causal number, then the lexically smaller device and writer. A structurally sound act refused by the operation declarations contributes no values or events, but counts as received for dependencies.
3. Wait for every ID in `seen`, every list in `over` and every deletion target. Meanwhile keep the last coherent record, marked incomplete with the start of the wait and the devices that sent the waiting acts. Do not infer authorship from an edit. A part that never arrives stays visible as missing.
4. A head is a value not yet replaced. At each changed path remove exactly the heads named in `over[path]`, then add the new value. Paths in `off` only remove the named contributions. For concurrent values prefer the furthest declared state, then a person over an agent, then higher `n`, then the lexically larger act ID. Offer distinct alternatives except for quiet fields and list order. Unordered list members follow their addition order and then their key.
5. `set.$gone` lists the acts covered by one deletion. A record lives while a head survives all deletions. An unseen edit therefore leaves a deletion to review. To withdraw a deletion, `off` names `$gone` and `over.$gone` names only the deletion being withdrawn. An approval covers just the observed heads of its declared `countsFor` fields; a later or concurrent uncovered value puts it in question.

## Local storage

The device stores its checkpoint in `kernel/head.json`. It names collection images, changed rows, receipts, recognized batches, gaps, quarantines and work still due. A local `kernel/origin.<sum>` marker ties an uncheckpointed group to this installation; the marker can go after that evidence is in the checkpoint. Copying a writer label alone does not transfer responsibility for its future acts.

`kernel/device.<collection>` contains the device-only records. Back up these files separately: the shared log cannot restore them. Like a collection image, each is a JSON object with `paths`, `stamps`, `rows`, optional `last` (stamp index), and warning counts `newer` and `refused`. Indices start at 0. Each row is `[id, madeIndex, lastIndex, fields, deletions]`. Fields alternate a path index and a list of alternating stamp indices and values. An array in a value slot wraps `[value, seen, length, unreadable]`, with nulls for absent metadata; `$apart` denotes text held separately in a shared act. A device-only image stores the actual text in that slot because there is no shared act. Deletions are pairs of act ID and an object with `stamp` and `seen`.
