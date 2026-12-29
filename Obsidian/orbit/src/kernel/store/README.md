# Reading the Orbit store

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This format reference was written by an agent and awaits human review.

To reconstruct shared records, copy `Orbit-Ob/log/` from every device. Keep each person’s private files separate. Keep the originals, including renamed files, damaged files and conflict copies. Records come from the lines that survive, not from file names, modification times or delivery order. Drafts and keys live outside the vault; see [the host](../../platform/host/README.md).

## What a module does with private records

Use [`register.privacy(path, eye)`](../../contracts/document.ts) before requesting a file key. Refuse an unknown path. For a private page, create each record with `tx.create(of, values, { private: true })`, including replies and linked tasks. Changes, deletion, restoration and undo follow the key. A private record can refer to a shared one, never the reverse. If a shared write reads private data, Orbit discards that decision and runs `look` and the transaction once more with private rows hidden, including deleted ones. Keep both steps free of side effects.

The owner reads both logs together. At startup, a module can use `context.index` on its own collection. Only committed records update the index, regardless of the caller. Filter the result for the caller when returning it. `newest(of)` detects local changes. `newest(of, "shared")` follows the shared log’s causal order. Never compare `n` across logs. Each person has a separate local store for drafts, images, recovery and device-only logs. The first named sign-in inherits the unclaimed store, including pre-login team work. If the owner file is damaged and the image cannot identify the owner, Orbit leaves the store untouched and opens a separate one. A private `identity.link` act records the previous author and all known solo groups so the link survives rebuilding the image. Without a witness, the files stay hidden in `Orbit-Ob/private/`. Check `row.$.private` and `event.private`. For shared pages, indexes, messages and exports, use `all(of, "shared")`, `newest(of, "shared")` and `live(of, { where: row => !row.$.private }, …)`. Never copy a private title, path, attachment, error or agent prompt into shared output. Pass the callback’s speaker to follow-up work. A private event cannot start an external operation.

An act cannot change both logs. Make unrelated edits separately. To move across the boundary in one command, first create a fresh record from the text the person chose to share, then end the old record at the reviewed revision. Give each step its own repeatable request key. Say that the record moved, without putting the private key, path or earlier text in shared history. If interrupted, retry with the same keys. [The move test](../../../test/kernel/store/private.test.ts) cuts the write between those steps.

`Orbit-Ob/private/log/` has the same format as `Orbit-Ob/log/`, with separate writers, sequences, predecessors and joined files. The folder, not a flag inside a JSON line, determines privacy. Use `store.privateFiles.write` with `conflicts/<id>.json` for unresolved passages, and the host `privateFiles` service (backed by `store.putPrivateFile` / `store.getPrivateFile`) for binary attachments stored as `Orbit-Ob/private/files/<sha256>.bin` in the same location as the private log (`reach` reports `my-devices` or `this-device`). Each attachment is at most 20 MB, warns above 5 MB when Obsidian Sync may carry it, verifies its SHA-256 digest on read (reporting damaged files in `health().aside`), refuses shared-answer runs and shared records carrying `privateFile()` fields, and isolates people on the same device. A repeated upload renews retention locally without rewriting valid bytes. On phones, a replacement is read back and checked before its backup is removed.

When idle after startup, deletion or removal of a reference, Orbit checks private files against the private log. Missing or unfamiliar collections, fields or changes stop cleanup. The 30 days for Undo start when the last reference is deleted or replaced. If a file arrives before its record, its grace period starts when this device first sees it; a live reference cancels expiry. Trash needs a second observation near or after its deadline so one boot with a fast clock cannot empty it.

See [the host](../../platform/host/README.md) for delivery and recovery. Run the same proofs on either log with `node --test --test-timeout=20000 "Obsidian/orbit/test/kernel/store/*.test.ts"`, setting `ORBIT_STORE_LOG=private` for the private run.

## Files and groups

A writer is a random 12-character name for a run. Orbit publishes whole files under `log/<device>/<writer>-<first>-<last>.<sum>.jsonl` and concatenates complete files into `log/<device>/joined.<sum>.jsonl`. Positions in the writer’s output are inclusive. Cancellation stops before numbering; a failed write starts a new writer. Reading back a renamed file does not confirm the save. Where folder flushes are supported, Orbit retries a failed flush once and reports failure if the disk still cannot confirm the write. This applies to log files, packs and local images.

Read UTF-8 without a byte-order mark. Every line ends in LF. Normalize CRLF to LF, then hash the bytes without reserializing JSON. The file name holds the first 20 lowercase hex digits of SHA-256. Each group has an independent closing line:

- `of` counts the immediately preceding act lines. `sum` is the same 20-digit calculation over those lines, including their final LF, excluding the closing line.
- `seal` is empty or the device’s base64url public key. `sig` signs `orbit/log/1`, LF and the same group bytes with Ed25519. A checksum alone proves no author. A proof can come from any intact copy.
- The file, including the closing line, must fit both 5,000,000 bytes and the carrier’s limit. A refusal for one oversized act does not reject the next.

Here is [one whole file](../../../test/kernel/store/golden/log/b4m7tq0xvd/p3xw8n5c2rha-2-2.005d9dc909b1b37ed018.jsonl). Its act name belongs to the writer; the request digest instead gives the new comment its stable key.

```jsonl
{"v":1,"act":"p3xw8n5c2rha.2","n":5,"at":"2026-12-29T09:12:00.000Z","device":"b4m7tq0xvd","by":{"person":"gh-ben"},"via":"window","op":"comment.create","do":[{"in":"comment.comments","id":"comment:72a294ccff2e740bb22a","made":true,"seen":[],"set":{"on":"task:it12bhwxblp5xmmv","text":"Both languages, please."}}],"req":"72a294ccff2e740bb22a","sum":"77a13f71397141785cfc","out":{"comment":"comment:72a294ccff2e740bb22a"}}
{"seal":"","of":1,"sum":"9159acde1cef703987da"}
```

Verify the [five frozen files](../../../test/kernel/store/golden/log/) with `node --test --test-timeout=20000 Obsidian/orbit/test/kernel/store/golden.test.ts` from the repository root.

## Reading an act

| Property | Meaning |
| --- | --- |
| `v`, `act`, `n` | Format 1. The act name is always `<writer>.<number>`. The reader accepts 12 to 64 lowercase letters or digits for the writer and 1 to 9 decimal digits without a leading zero for the number. The causal number advances beyond observed numbers and stops at 9,000,000,000,000,000. |
| `at`, `device`, `by`, `via`, `op` | Display time, device, author, entry point and operation. The author has a `person` and may have an `agent` with `id`, optional `model` and optional `session`. Display time never orders values. |
| `erase` | Collection and record keys reviewed for `store.erase`. A shared erase needs a verified device signature from the author or a verified maintainer. The change for each target sets `$gone`. A matching erase prevents a restored copy or an undo from restoring the words. |
| `redacted` | The authorizing erase act, a digest and, for a request, the original job digest. An erased change keeps its parents and carries `$redacted` or its existing deletion marker. Other records in the act remain readable. Without a matching authorized erase, a redacted copy cannot replace an original. Shared replacements also require their writer’s signature. |
| `do` | Changes committed together. An empty array can record a request or the decision to stop waiting. |
| `req`, `sum`, `out` | Request, operation and input digest, answer. Hash canonical JSON (RFC 8785) for `[person, agent ID or null, key]` and `[operation, input]` respectively, taking the first 20 SHA-256 hex digits. The key itself stays out of the log. A request creates `<kind>:<req>`, then `<kind>:<req>-2`, and so on. |
| `after`, `cause`, `hops`, `undoes`, `skips`, `words` | Previous local act on the first line of a writer, triggering act, automatic step count, reversed act, missing acts that no longer block anyone, and a report of at most 20,000 UTF-16 code units. |

A change has `in` (collection), `id` (record), `seen`, `set` and optionally `made: true`, `over`, `for` and `old`. Split a member path only at the first slash. A member key has 1 to 200 characters. A plain list member stores true, a member with content stores its value, and `$order/<field>` stores an explicit order. Long text is present in full on disk; records and alternatives expose its length.

## Reading history

`Archive.said(of, key, field)` returns the words attached to the standing value, or `null`. A conflict choice or undo can point back to the words of a single verified source. Internal undo instructions are never reports.

`Archive.past({ most, records, acts, before, until, arrived })` reads at most 100 acts in descending device-clock order. Only `most` is required. Pass `next` as `before`; `until` includes that instant. Keep `arrived` on this device to mark later arrivals as `fresh`, even from an older clock. A non-null `since` warns of incomplete coverage. Local per-file indexes are disposable and contain pointers, not values. The gate checks current access before returning changes or matching events. If any target is hidden, the batch’s words and output are withheld. Neither agents nor other members receive private acts.

## Reconstructing the records

1. Verify groups in every log file. Recover whole groups even from damaged or renamed files, name malformed lines and skip newer formats. Deduplicate by act name. Fold arriving work with its author, without reapplying the current operation declarations. A collection can reserve shared fields and deletion (`$gone`) with `authorOnly`. The log that supplied an act determines whether it is private, not the act’s `solo` field. If anyone other than the original author changes one of them, ignore that act’s changes to this collection together, including on replay.
2. Wait for every act named by `seen`, `over` and `for` except `this` and names prefixed with `?`. Keep the last coherent state visible. An act with `skips` releases the wait everywhere but leaves the record incomplete. When a skipped act arrives, rebuild request identities and replay in dependency order, never by `n` alone.
3. At each path, remove the heads named by `over` and add the new value, including null. A head is a value not yet replaced. `seen` names the last changes and the current `$gone` heads. A creation or content edit replaces the last changes it saw. Deletion and restoration do not.
4. Equal work under one `req` counts once, ignoring object property order. Use the smallest `n`, then the smallest act name, for its stamp. Keep distinct work; refuse a retry if the input digests disagree. The earliest creation gives the maker. Unordered list members follow their earliest insertion.
5. Show a valid judgement first, then the furthest state, a present list member before null and a person before an agent. For concurrent changes to one person’s entry, show the later time recorded in the act. All devices use that time, even if a clock was wrong. A change that saw the earlier one always wins. Break remaining ties by higher `n`, then greater act name. Offer differing alternatives except for quiet fields, plain members, the list order and a person’s own entry.
6. A judgement counts only while `for` names exactly the heads in its covered fields, including list members and order. `this` means the act itself. A deletion writes only `$gone: true`; `for.$gone["*"]` names the last changes and known gaps, each gap prefixed with `?`. One deletion must cover the whole set. A concurrent restore (`$gone: null`) or unseen work keeps the record visible with a question.
7. Unknown values remain on disk, read as their natural value and carry an unreadable warning. A current revision may hide them by deletion, not replace or approve them. No approving or settling an incomplete record, even after stopping the wait. A late arrival invalidates a decision based on the incomplete revision.

In a team, collections marked `teamRight` check the original signed log before a change enters the table. The roster owner registers `context.reviewTeamWrites` to decide whether the signer had permission. Personal settings do not enter this check. Unverified changes stay in history, not in the effective record. If identity or the roster changes, Orbit replays the affected records. It also rechecks these collections when opening a saved workspace.

## Import and local storage

An import writes one old record per act. In `old`, `from` names the source and `place` the file. Both in `old` and in its optional `made`, an unknown `by` or `at` is absent. The importer signs as itself. `old.sum` hashes canonical `[place, by or null, at or null, made or null, values]` in the same 20-digit form. The request uses `["", null, "old:<from>:<id>:<old.sum>"]`. The reader frame passes a field filter to `takeOver`: compare with the latest snapshot of this record from this source and only write changed fields. A later `rev` or source time advances the comparison even when the words did not change. Earlier revisions are ignored. An undated return to older words from another device needs review. The next import supersedes concurrent imports of that source together. A deletion covers all its imported tips, not independent local edits. Imported judgements never verify a decision. List only ordinary `countsFor` states, such as a resolved discussion, in `oldStates` to preserve them with their original writer and time. They cannot also be in `oldRights`. Direct calls to `takeOver` otherwise need `previous` for a proven predecessor; without it they can add but cannot replace, certify or delete. `previous` is not a line property. Optional `old.marks` hold digests of source fields before device lookups. With the same mark, only an unresolved link can be filled, and only if no local edit chose its value. In a conflict a local value takes precedence over an import. Importable collections must declare `oldRights`, even when empty. These fields keep local choices; between old versions use the stricter policy and only members present in both.

The local `kernel/head.json` checkpoint names images, file ranges, request identities, waits, warnings and work still due. An origin marker identifies a group until the checkpoint records it. Shared records rebuild from the log. If a locked file blocks a collection load, all affected collections share the first retry one second later. Opening another collection does not reset the delay. Device collections in `kernel/device.<collection>` need their own backup. Before modules start, Orbit discards interrupted `kernel/.device.<collection>.<number>.part` writes, never the committed file. The device also indexes which acts and keys belong to the private log. Large collection images save in slices. An edit during a save stays in the log for the next image. Imported snapshots refer to the same stamps and values as the current record where possible. Older cache formats rebuild from the log.

Retire originals only after reading back their exact bytes in the joined file and confirming delivery elsewhere, or when the carrier explicitly says there is none. An app-only disk also needs a later run at least one hour after joining. If no carrier can prove delivery, keep the small files.
