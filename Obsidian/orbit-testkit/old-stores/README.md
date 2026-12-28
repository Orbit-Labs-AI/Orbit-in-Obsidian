---
added: 2026-12-29
updated: 2026-12-29
---

# Old stores

English | [简体中文](README.zh-CN.md)

Deterministic synthetic stores written by historical Team and Personal builds' own code, paired with plain-JSON expected content read out by those builds' own readers. Every migration and new reader checks itself against these 21 stores: unpack a store, run the new reader, and compare its output with the matching JSON in `expected/`.

## Expected content

Each store has one companion file in `expected/` with the same name and a `.json` suffix. Every file shares the same top-level envelope:

- `store`, `edition`, `build`, `layout`, `storeRoot`, and `description` identify the fixture, its edition (`team` or `personal`), its layout version, and its root folder (`Collaboration` or `Orbit`).
- `peopleMustStillSee` is `null` on clean build stores and a single English sentence on every damage or accident store stating what a person must still see after opening that store.
- `knownReaderDefects` is `[]` on clean stores. When an old build's own reader handles an accident wrongly, `expected/` keeps the right expectation rather than the broken output and lists the defect in `knownReaderDefects` (with `id`, `collection`, and `summary`) so new readers prove they recover what the old reader lost.
- `collections` groups every record by collection in plain words a person would use, free of internal storage envelopes, journal heads, or raw YAML formatting.
- `readerHealth` records the old reader's own health counters (`journalErrors`, `heldFiles`, `heldRecords` on Team stores; `commentSetAside`, `commentHeld`, `choiceUnreadable`, `publicationUnreadable`, `taskDamagedLines` on Personal stores).

Every record inside `collections` carries `oldId` (its legacy identifier) and `oldFile` (the relative vault path that holds it), plus human-readable fields:

- Tasks (`tasks`): `origin`, `title`, `state` (`open`, `in-progress`, `in-review`, `done`, `cancelled`), `priority`, `due`, `parent`, `blockedBy`, `relatedPages`, `archived`, `when`, `updatedAt`, `text`. Team tasks also carry `who`, `assignees`, and `relatedDecisions`; Personal tasks omit all people fields and carry `labels`.
- Comments (`comments`): `page`, `quote`, `anchorMoved`, `anchorStatus`, `state`, `agent`, `when`, `text`, and `answers` (each reply with `oldId`, `oldFile`, `when`, `text`, and optional `who` / `agent`). Team comments also carry `packed`, `who`, `adminBy`, `hintFiles`, `reactions`, and `fieldConflicts` (present only when concurrent writes leave competing field values).
- Decisions (`decisions`, Team) and choices (`choices`, Personal): `title`, `text`, `state`, `options`, `when`, plus `who`, `outcome`, `decidedBy`, `closesAt`, `votes`, `answers`, `referenceNote`, `packed`, and optional `fieldConflicts` on Team decisions, or `chosenOption`, `rationale`, `priority`, `revisitAt`, `updatedAt`, and `links` on Personal choices.
- Messages (`messages`, Team): `title`, `text`, `who`, `agent`, `to`, `state`, `readBy`, `unreadBy`, `when`, `expires`, `addressFile`, `pages`, `tasks`, and `decisions`.
- Pages and lifecycle (`pages`, `lifecycleOps`, `purged`, `attachments`): current and `previousPaths`, `state`, permissions, pending or completed moves, purge receipts, and Personal attachment manifests.
- Shared logs, config, and device state (`history`, `publications`, `releases`, `views`, `accountState`, `whiteboards`, `canvases`, `conflicts`, `explorer`, `diagnostics`, `reports`, `teamConfig` / `personalConfig`, and `deviceState` with `pluginSettings`, `delivery`, `syncState`, `localStorage`, and `secretRefs`).

## Unpacking and API

Stores are kept in `stores/` in the plain-text, diff-readable `ORBIT-STORE v1` format (`lib/bundle.mjs`). Each entry records its path, encoding (`utf8`, `base64`, or `blob`), trailing newline mode, byte length, and SHA-256 digest, along with manifest-level `sha256`, `localStorage`, and `secretStorage`. Files of 32 KiB or more are deduplicated once into `blobs/` so the shared 205 KiB specification note is stored once and the entire `old-stores/` folder stays well under 3 MB. Keeping stores as bundles also lets Git hold `.git/orbit-sync/` files and case-colliding or Unicode-colliding paths cleanly on every operating system.

`index.mjs` exports `TEAM_STORES`, `MIXED_STORES`, `PERSONAL_STORES`, `ACCIDENT_STORES`, `listAvailableStores`, `readStore`, `readExpected`, `unpackStore`, `unpackStoreToDisk`, and `openUnpackedObsidian`:

```js
import { readExpected, unpackStore, unpackStoreToDisk } from "./index.mjs";
import { createMemoryDisk } from "../disk.mjs";

const expected = readExpected("team-dev23");
unpackStore("team-dev23", "/tmp/unpacked-store");

const disk = createMemoryDisk({}, { platform: "linux", ignoresCase: false });
unpackStoreToDisk("accident-case-unicode-names", disk);
```

On a case-insensitive or Unicode-normalizing host filesystem, `unpackStore` detects colliding paths and throws an error with `code === "ORBIT_FS_COLLISION"` (pass `{ allowCollision: true }` to override, or use `unpackStoreToDisk` on a case-sensitive memory disk).

## Regeneration

`generate.mjs` extracts the historical Git tags with `git archive` through `quiet-git.cjs` into a temporary folder, runs each tag's own writers and readers offline with deterministic clocks and IDs, writes `stores/`, `blobs/`, and `expected/`, and removes the temporary folder on exit:

```sh
node Obsidian/orbit-testkit/old-stores/generate.mjs
node Obsidian/orbit-testkit/old-stores/generate.mjs --check
```

Pass `--only` with a comma-separated list of store names to rebuild a subset, `--tags-dir` to choose the extraction directory, `--keep-tags` to preserve the extracted tags, or `--skip-extract` to reuse an existing tag directory. Running `--check` verifies byte-for-byte determinism against the committed files without modifying them.

## Older builds

The 7 build stores are generated from 6 Git tags: `orbit-collab-v0.1.0-dev.20`, `orbit-collab-v0.1.0-dev.21`, `orbit-collab-v0.1.0-dev.22`, `orbit-collab-v0.1.0-dev.23`, `orbit-personal-v0.0.11`, and `orbit-personal-v0.0.12`, plus `team-mixed-dev20-dev23` where a `dev.20` device (`mayabrooks`) and `dev.23` devices (`linwei` and `chenmo`) write alternately. Every Team build has 3 invented members (including Chinese names), 2 devices per member, and 1 agent per member; every Personal build has 2 devices and zero people fields. Every build includes Chinese text, emoji, and the shared 205 KiB note.

### Collection by build

| Collection | `team-dev20` | `team-dev21` | `team-dev22` | `team-dev23` | `team-mixed-dev20-dev23` | `personal-0.0.11` | `personal-0.0.12` | Reason when empty |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `people` | 3 | 3 | 3 | 3 | 3 | — | — | Personal edition has one person and no member roster |
| `devices` | 6 | 6 | 6 | 6 | 6 | 2 | 2 | — |
| `tasks` | 9 | 9 | 9 | 9 | 9 | 8 | 8 | — |
| `comments` | 3 | 3 | 3 | 3 | 3 | 2 | 2 | — |
| `decisions` | 4 | 4 | 4 | 4 | 4 | — | — | Team voting decisions; Personal uses `choices` instead |
| `choices` | — | — | — | — | — | 4 | 4 | Personal single-user choices; Team uses `decisions` instead |
| `messages` | 4 | 4 | 4 | 4 | 4 | — | — | Team notices and agent broadcasts; absent in Personal |
| `pages` | 6 | 6 | 6 | 6 | 7 | — | — | Team tracked page permissions and move facts; absent in Personal |
| `lifecycleOps` | 4 | 4 | 4 | 4 | 4 | 4 | 4 | — |
| `purged` | 1 | 1 | 1 | 1 | 1 | — | — | Team journal purge receipts; Personal has no team journal |
| `attachments` | — | — | — | — | — | 1 | 1 | Personal attachment manifest; absent in Team |
| `history` | 3 | 3 | 3 | 3 | 3 | 6 | 8 | — |
| `projects` | — | — | — | — | — | 1 | 1 | Personal repository bindings file; Team keeps repo info in settings |
| `publications` | 1 | 1 | 1 | 1 | 1 | 1 | 1 | — |
| `releases` | 1 | 1 | 1 | 1 | 1 | — | — | Team release announcements; absent in Personal |
| `views` | 1 | 1 | 1 | 1 | 1 | — | — | Team shared board views in journal; absent in Personal |
| `accountState` | 2 | 2 | 2 | 2 | 2 | 3 | 3 | — |
| `whiteboards` | 1 | 1 | 1 | 1 | 1 | 2 | 2 | — |
| `canvases` | 1 | 1 | 1 | 1 | 1 | 1 | 1 | — |
| `conflicts` | 1 | 1 | 1 | 1 | 1 | — | — | Team `orbit-sync` conflict cards; Personal has no `orbit-sync` |
| `explorer` | 2 | 2 | 2 | 2 | 2 | 1 | 1 | — |
| `diagnostics` | 1 | 1 | 1 | 1 | 1 | 1 | 1 | — |
| `reports` | 1 | 1 | 1 | 1 | 1 | — | — | Team generated reports folder; absent in Personal |
| `teamConfig` | 9 | 9 | 9 | 9 | 9 | — | — | Team workspace config keys; Personal uses `personalConfig` |
| `personalConfig` | — | — | — | — | — | 6 | 6 | Personal workspace config keys; Team uses `teamConfig` |
| `deviceState.pluginSettings` | 10 | 10 | 10 | 10 | 10 | 8 | 8 | — |
| `deviceState.delivery` | 1 | 1 | 1 | 1 | 1 | 1 | 1 | — |
| `deviceState.syncState` | 8 | 8 | 8 | 13 | 13 | — | — | Team `.git/orbit-sync/` device state; absent in Personal |
| `deviceState.localStorage` | 9 | 9 | 9 | 9 | 9 | 5 | 5 | — |
| `deviceState.secretRefs` | 1 | 1 | 1 | 1 | 1 | 1 | 1 | — |

Three build differences appear in the counts above: `team-mixed-dev20-dev23` has 7 tracked `pages` (the `dev.20` peer device tracks one extra page), `team-dev23` and `team-mixed-dev20-dev23` have 13 `deviceState.syncState` files versus 8 in `dev.20`–`dev.22` (`dev.23` adds `disk-names.json`, `half-moves.json`, `held-config.json`, `held-since.json`, and `renames.json`), and `personal-0.0.12` records 8 `history` rows versus 6 in `personal-0.0.11` (because `0.0.11` migrates its nested dependent task via `migrateFromMarkdown` and also keeps delivery state inside `data.json` rather than a per-device file).

### Accidents and damage

All 14 accident stores are small standalone Team `dev.23` vaults testing file damage, sync races, and filesystem edge cases:

| Store | Damage or accident | What a person must still see | `dev.23` reader |
| --- | --- | --- | --- |
| `accident-cut-file` | Truncated JSON event file and truncated JSONL explorer line beside intact records | Intact comment, decision, notice, task, and valid explorer line; truncated event file reported as unreadable | Clean |
| `accident-empty-file` | Zero-byte event and notice files beside intact records | Every intact comment, decision, notice, and task; zero-byte files flagged as unreadable | Clean |
| `accident-git-conflict-markers` | Git conflict markers in a JSON event file and a Markdown note beside intact records | Every intact comment, decision, notice, and undamaged sibling task; conflicted files flagged or refused without breaking the store | Clean |
| `accident-cloud-conflict-copies` | iCloud, Dropbox, and Obsidian Sync conflict copies beside valid originals | Original comment, decision, notice, and task shown once; conflict copies neither duplicate nor hide valid data | Defect core-08 |
| `accident-case-unicode-names` | Filenames differing only in letter case and Unicode form (NFC vs NFD) | Distinct tasks and comments from all 4 notes without one path silently replacing another | Defect core-09 |
| `accident-unknown-version` | Future schema 99 event and notice records beside valid schema 1 records | Every known-version comment, decision, notice, and task intact; schema 99 records held safely | Clean |
| `accident-concurrent-same-field` | Two devices edit the same field of a comment and a decision from the same parent head | Both concurrent values of each conflicted field preserved in `fieldConflicts` until someone chooses the winner | Clean |
| `accident-clocks-year-apart` | Devices with clocks in 2025 and 2027 write replies and votes on 2026 records | Root comment, both skewed replies, and all votes on the decision regardless of clock skew | Clean |
| `accident-pack-beside-events` | Event pack file present alongside the exact active loose events it already contains | Every packed decision, vote, and comment shown once with zero duplicates or errors | Clean |
| `accident-pack-without-index` | Event pack file arrived after loose events were removed, without its companion index file | Every packed decision, vote, and comment inside the pack file even without the index file | Clean |
| `accident-pack-deletions-first` | Active loose events deleted before the pack arrived (one missing open, one missing close) | Intact baseline decision, held warning on the missing-open decision, and concluded state preserved on the missing-close decision | Defect core-07 |
| `accident-notice-missing-address` | Agent-targeted notice whose companion address file is missing | Baseline notice and agent-targeted notice without silently broadening an agent-only notice to a human member | Defect core-06 |
| `accident-zeroed-file` | NUL-byte zero-filled event and delivery state files after a power cut | Every intact comment, decision, notice, and task; NUL-filled files reported as unreadable without crashing | Clean |
| `accident-mangled-task-page` | Managed task page with one task block corrupted by character-level merge beside an intact task block | Undamaged sibling task on the managed page and all tasks in other notes, with a warning on the corrupted block | Defect core-05 |

The 5 accident fixtures below expose genuine `dev.23` reader defects. In each case `expected/` keeps the right expectation, marks it in `knownReaderDefects`, and `old-stores-accidents.test.mjs` verifies the mismatch against `dev.23`:

- core-05 (`dev23-mangled-task-page-drops-intact-siblings`): `parsePersonalTasks` aborts the whole managed task page when one block is corrupted and drops intact sibling tasks.
- core-06 (`dev23-notice-missing-address-broadens-to-human`): `noticeRecipients` falls back to human recipients when the companion address file is missing, broadening an agent-only notice.
- core-07 (`dev23-pack-deletions-first-silently-reopens-decision`): `Journal` shows a concluded decision as `open` without warning when its closing event was deleted before the pack arrived.
- core-08 (`dev23-cloud-conflict-copy-duplicates-note-tasks`): `scanMarkdown` scans Obsidian Sync conflict-copy Markdown notes and duplicates their tasks.
- core-09 (`dev23-obsidian-nfc-collapses-nfd-sibling-note`): NFC path normalization collapses the NFD sibling note onto the NFC note and hides its task.
