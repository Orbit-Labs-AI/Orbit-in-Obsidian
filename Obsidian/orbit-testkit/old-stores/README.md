---
added: 2026-12-29
updated: 2026-12-29
---

# Old stores

English | [简体中文](README.zh-CN.md)

Deterministic synthetic stores written by historical Team and Personal builds' own code, paired with plain-JSON expected content read out by those builds' own readers. Every migration and new reader checks itself against these 26 stores: unpack a store, run the new reader at `FIXTURE_CLOCK`, and compare its output with the matching JSON in `expected/`.

## Expected content

Each store has one companion file in `expected/` with the same name and a `.json` suffix. Every file shares the same top-level envelope:

- `store`, `edition`, `build`, `layout`, `storeRoot`, `referenceClock`, and `description` identify the fixture, its edition (`team` or `personal`), its layout version, its root folder (`Collaboration` or `Orbit`), and the reference clock (`2026-09-15T12:00:00.000Z`).
- `peopleMustStillSee` is `null` on clean build, aged, and overlay stores and a single English sentence on every damage or accident store stating what a person must still see after opening that store.
- `knownReaderDefects` is `[]` on clean stores. When an old build's own reader handles an accident wrongly, `expected/` keeps the right expectation rather than the broken output and lists the defect in `knownReaderDefects` (with `id`, `collection`, and `summary`) so new readers prove they recover what the old reader lost.
- `expectedWarnings` lists structured per-file warnings (`path`, `kind`, `reason`, plus optional `entity`, `entityId`, `originalPath`, and `uniqueEdit`) separately from the old reader's counters.
- `collections` groups every record by collection in plain words a person would use, free of internal storage envelopes, journal heads, or raw YAML formatting.
- `readerHealth` records the old reader's own health counters (`journalErrors`, `heldFiles`, `heldRecords` on Team stores; `commentSetAside`, `commentHeld`, `choiceUnreadable`, `publicationUnreadable`, `taskDamagedLines` on Personal stores).

Every record inside `collections` carries `oldId` (its legacy identifier) and `oldFile` (the relative vault path that holds it), plus human-readable fields:

- People and devices (`people`, `devices`): derived strictly from stored files (`members.json`, journal `member` events, member folders, device files, `sync.json` maintainers, roster Markdown, and `observedAgents` actually present in stored comments or notices); unstored agent IDs are never fabricated.
- Tasks (`tasks`): `origin`, `title`, `state` (`open`, `in-progress`, `in-review`, `done`, `cancelled`), `priority`, `due`, `parent`, `blockedBy`, `related`, `relatedPages`, `archived`, `when`, `updatedAt`, `text`. Team tasks also carry `who`, `assignees`, `permission`, `editors`, and `relatedDecisions`. Personal tasks omit all people fields, carry `labels`, `project`, `cycle`, `related`, and `rank`, and emit `timestampsRecorded: false` with `when: ""` and `updatedAt: ""` on `note-checkbox` and `document-task` entries so scanning on another day never alters persisted facts.
- Comments (`comments`): `page`, `quote`, `anchorMoved`, `anchorStatus`, `state`, `agent`, `when`, `text`, and `answers` (each reply with `oldId`, `oldFile`, `when`, `text`, and optional `who` / `agent`). Team comments also carry `packed`, `who`, `adminBy`, `hintFiles`, `reactions`, and `fieldConflicts` (present only when concurrent writes leave competing field values).
- Decisions (`decisions`, Team) and choices (`choices`, Personal): Team decisions carry `title`, `text`, `state` (`draft`, `open`, `ended`, `concluded`, `archived`), `phase`, `waiting`, `counting`, `resolution` (`resolved` or `open` with `missing` when a required pack has not arrived), `mode`, `allowOther`, `eligible`, `quorum`, `permission`, `editors`, `priority`, `taskId`, `links`, `options`, `who`, `outcome`, `decidedBy`, `tiebreak`, `closesAt`, `votes` (each with `choices`, `otherText`, `withdrawn`, `who`, `when`), `answers`, `referenceNote`, `packed`, `when`, and optional `fieldConflicts`. Personal choices carry `title`, `text`, `state`, `options`, `chosenOption`, `rationale`, `priority`, `revisitAt`, `when`, `updatedAt`, and `links`.
- Messages (`messages`, Team): `title`, `text`, `who`, `agent`, `to`, `recipientsStatus` (`resolved` or `open` with `missing`, `notify: false`, `wake: false` when an address file is missing), `state`, `readBy`, `unreadBy`, `when`, `expires`, `addressFile`, `pages`, `tasks`, and `decisions`. Read and unread recipients are computed by the tagged `Notices` and `Lists` readers against stored `accountState` marks.
- Pages and lifecycle (`pages`, `lifecycleOps`, `lifecycleActions`, `purged`, `attachments`): one live entry per moved document with ordered `previousPaths` and `moves` aliases (never synthetic deletions for former names), archived destinations with `state: "archived"` and `archivedFrom`, surveyed legacy frontmatter keys in `legacyProperties`, lifecycle operations and action logs, purge receipts, and attachment manifests.
- Shared logs, config, and device state (`history` with `before` and `after`, `publications`, `releases` with `summary`, `views`, `accountState`, `whiteboards`, `canvases`, `conflicts` with `base` and `line`, `explorer`, `diagnostics`, `reports`, `teamConfig` / `personalConfig`, and `deviceState` with tag-reader-`validated` `pluginSettings`, `delivery` including full `inbox` rows, `historyBaseline`, `syncDeviceFiles`, `syncState`, `recoveryState`, `rebuildableCaches`, `localStorage`, and `secretRefs`).

## Comparing one kind of record

A migration or new reader does not need to implement every collection at once. Pick one store and one collection (for example `decisions` or `messages`), open the unpacked store at `FIXTURE_CLOCK`, project your reader's output into the plain shape documented above, and compare by `oldId`:

```js
import assert from "node:assert/strict";
import { FIXTURE_CLOCK, openUnpackedObsidian, readExpected } from "./index.mjs";

const storeName = "team-dev23";
const expected = readExpected(storeName);
const { host } = await openUnpackedObsidian(storeName, { now: FIXTURE_CLOCK });

try {
  const actualDecisions = await myNewReader.readDecisions(host.app);
  const byId = list => new Map(list.map(row => [row.oldId, row]));

  assert.deepEqual(
    byId(actualDecisions),
    byId(expected.collections.decisions),
    "new reader must preserve every decision field, vote rule, eligibility, and outcome",
  );
} finally {
  await host.dispose();
}
```

Follow four rules when writing a comparison test:

1. **Always pass `FIXTURE_CLOCK`** (or omit `now` in `openUnpackedObsidian`, which defaults to `bundle.meta.referenceClock ?? FIXTURE_CLOCK`) when checking time-dependent views such as `messages[].state` (`active` vs `expired`) or `decisions[].phase`. Persisted facts must stay identical if you re-read the same store on a different day.
2. **Never guess missing facts.** When `expected` marks a record open (`resolution: "open"` on `accident-pack-deletions-first` or `recipientsStatus: "open"` on `accident-notice-missing-address`), assert that your reader keeps the record intact, leaves the unknown field open, emits no fabricated winner or human delivery, and then resolves the exact same `oldId` once the companion `-stage2` store delivers the missing file.
3. **Check warnings per file, not only counts.** Compare your reader's reported warnings or quarantined files against `expected.expectedWarnings` by `path` and `kind`, and verify that every unaffected sibling record in the same collection still matches `expected` identically.
4. **Prove the test can fail.** Mutate one stored record in isolation (remove a voter, clear `editors`, lower `quorum`, swap two replies, reorder a move chain, remove or damage one record) and confirm your comparison rejects the mutated store.

## Unpacking and API

Stores are kept in `stores/` in the plain-text, diff-readable `ORBIT-STORE v1` format (`lib/bundle.mjs`). Each entry records its path, encoding (`utf8`, `base64`, or `blob`), trailing newline mode, byte length, and SHA-256 digest, along with manifest-level `sha256`, `localStorage`, and `secretStorage`. Payloads with trailing whitespace or Git conflict marker lines automatically use `base64` encoding so `git diff --check` stays clean while preserving exact unpacked bytes. Files of 32 KiB or more are deduplicated once into `blobs/` so the shared 205 KiB specification note is stored once and the entire `old-stores/` folder stays well under 3 MB (about 2.0 MB for all 26 stores).

`index.mjs` exports `FIXTURE_CLOCK`, `TEAM_STORES`, `MIXED_STORES`, `AGED_STORES`, `OVERLAY_STORES`, `PERSONAL_STORES`, `ACCIDENT_STORES`, `listAvailableStores`, `readStore`, `readExpected`, `unpackStore`, `unpackStoreToDisk`, and `openUnpackedObsidian`:

```js
import { FIXTURE_CLOCK, readExpected, unpackStore, unpackStoreToDisk } from "./index.mjs";
import { createMemoryDisk } from "../disk.mjs";

const expected = readExpected("team-dev23");
unpackStore("team-dev23", "/tmp/empty-target-dir");

const disk = createMemoryDisk({}, { platform: "linux", ignoresCase: false });
unpackStoreToDisk("accident-case-unicode-names", disk);
```

Safety and collision rules:

- `unpackStore` refuses any occupied target directory (`code === "ORBIT_TARGET_NOT_EMPTY"`) before probing or writing unless `{ allowExisting: true }` is passed explicitly. Collision probes run inside a unique temporary subfolder so preexisting files are never touched or deleted.
- Both `unpackStore` (on a case-insensitive or Unicode-normalizing host filesystem) and `unpackStoreToDisk` (on a case-insensitive `darwin` or `win32` memory disk) preflight colliding paths before writing anything and throw `code === "ORBIT_FS_COLLISION"` with zero disk mutation. To retain both colliding spellings (`Docs/Plan.md` + `Docs/plan.md`, `Docs/café.md` NFC + `Docs/cafe\u0301.md` NFD), unpack onto a case-sensitive Linux memory disk (`createMemoryDisk({}, { platform: "linux", ignoresCase: false })`) or a case-sensitive host volume.

## Regeneration

`generate.mjs` extracts the historical Git tags with `git archive` through `quiet-git.cjs` into a fresh private directory marked with `.orbit-old-stores-tags.json`, runs each tag's own writers and readers offline with deterministic clocks and IDs, writes `stores/`, `blobs/`, and `expected/`, and removes only the private directory it created and marked:

```sh
node Obsidian/orbit-testkit/old-stores/generate.mjs
node Obsidian/orbit-testkit/old-stores/generate.mjs --check
```

Safety rules for `--tags-dir`:

- `generate.mjs` and `extractBuildTags` refuse any existing non-empty `--tags-dir` that lacks the `.orbit-old-stores-tags.json` ownership marker or contains stranger files, leaving every caller file untouched.
- When given an existing empty or marked `--tags-dir` without `--keep-tags`, `generate.mjs` extracts into a fresh private child directory and deletes only that child directory on exit, never the caller's folder.
- Pass `--only` with a comma-separated list of store names to rebuild a subset, `--keep-tags` to retain extracted tags, or `--skip-extract` with `--tags-dir` to reuse an existing extraction. Running `--check` verifies byte-for-byte determinism against the committed files without modifying them.

## Older builds, aged history, and overlays

The 10 clean, aged, and overlay stores are generated from 6 Git tags: `orbit-collab-v0.1.0-dev.20`, `orbit-collab-v0.1.0-dev.21`, `orbit-collab-v0.1.0-dev.22`, `orbit-collab-v0.1.0-dev.23`, `orbit-personal-v0.0.11`, and `orbit-personal-v0.0.12`:

- Four Team builds (`team-dev20`–`team-dev23`) and `team-mixed-dev20-dev23` (where a `dev.20` device and `dev.23` devices write alternately): 3 invented members (including Chinese names), 2 devices per member, stored agents observed in records, Chinese text, emoji, and the shared 205 KiB note.
- Two Personal builds (`personal-0.0.11`, `personal-0.0.12`): 2 devices, zero people fields, cancelled task, cross-device update followed by deletion, and the shared 205 KiB note.
- One aged Team store (`team-dev23-aged`): 2 compacted event pack generations plus a later edit to a packed comment thread, 2 compacted history pack generations, a renamed member with preserved alias, a retired device (> 180 days silent), a two-step page move with an old link, one cancelled task and one archived task, and a note carrying all 12 surveyed legacy frontmatter properties.
- Two device/config overlays: `team-dev23-device-overlay` (all 6 managed files under `Tools/obsidian/` including `layout.json`, `protection.json`, `projects.json`, and `registries.json`, plugin-local `orbit-sync/{device,local,config-state}.json` with custom `gitBinary`, lifecycle retry queue, verified layout cache and workspace latch, split sections/own-history/pruned state and outside-store `.split-explorer-history/`, last login, per-actor decision draft, and publish outbox) and `personal-0.0.12-device-overlay` (deleted-publication cache with `sent` and `deleted` entries, surviving drafts, and rebuildable snapshot cache).

### Collection by build

| Collection | `team-dev20` | `team-dev21` | `team-dev22` | `team-dev23` | `team-mixed` | `team-aged` | `team-overlay` | `personal-0.0.11` | `personal-0.0.12` | `personal-overlay` | Reason when empty |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `people` | 3 | 3 | 3 | 3 | 3 | 3 | 3 | — | — | — | Personal edition has one person and no member roster |
| `devices` | 6 | 6 | 6 | 6 | 6 | 2 | 1 | 2 | 2 | 1 | — |
| `tasks` | 9 | 9 | 9 | 9 | 9 | 3 | 0 | 9 | 9 | 1 | Overlay focuses on team config and device recovery state |
| `comments` | 3 | 3 | 3 | 3 | 3 | 2 | 0 | 2 | 2 | 0 | Overlays focus on device/config state rather than threads |
| `decisions` | 4 | 4 | 4 | 4 | 4 | 2 | 1 | — | — | — | Team voting decisions; Personal uses `choices` instead |
| `choices` | — | — | — | — | — | — | — | 4 | 4 | 0 | Personal single-user choices; overlay tests publish cache |
| `messages` | 4 | 4 | 4 | 4 | 4 | 0 | 0 | — | — | — | Team notices; aged/overlay stay small and focused |
| `pages` | 5 | 5 | 5 | 5 | 6 | 2 | 0 | — | — | — | Team tracked pages and move aliases; absent in Personal |
| `lifecycleOps` | 4 | 4 | 4 | 4 | 4 | 0 | 1 | 4 | 4 | 0 | — |
| `lifecycleActions` | 1 | 1 | 1 | 1 | 1 | 0 | 1 | — | — | — | Team lifecycle action log; absent in Personal |
| `attachments` | 1 | 1 | 1 | 1 | 1 | 0 | 1 | 1 | 1 | 0 | — |
| `purged` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | — | — | — | Team journal purge receipts; Personal has no team journal |
| `history` | 3 | 3 | 3 | 3 | 3 | 5 | 0 | 10 | 12 | 1 | — |
| `projects` | — | — | — | — | — | — | — | 1 | 1 | 1 | Personal bindings file; Team uses `teamConfig.projects` |
| `publications` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 1 | 1 | 2 | — |
| `releases` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | — | — | — | Team release announcements; absent in Personal |
| `views` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | — | — | — | Team shared board views in journal; absent in Personal |
| `accountState` | 2 | 2 | 2 | 2 | 2 | 0 | 0 | 3 | 3 | 0 | — |
| `whiteboards` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 2 | 2 | 0 | — |
| `canvases` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 1 | 1 | 0 | — |
| `conflicts` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | — | — | — | Team `orbit-sync` conflict cards; Personal has no `orbit-sync` |
| `explorer` | 2 | 2 | 2 | 2 | 2 | 0 | 1 | 1 | 1 | 0 | — |
| `diagnostics` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 1 | 1 | 0 | — |
| `reports` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | — | — | — | Team generated reports folder; absent in Personal |
| `teamConfig` (keys) | 12 | 12 | 12 | 12 | 12 | 12 | 16 | — | — | — | Team config keys (overlay adds all 6 managed files) |
| `personalConfig` (keys) | — | — | — | — | — | — | — | 7 | 7 | 7 | Personal config keys; Team uses `teamConfig` |
| `deviceState.pluginSettings` | 9 | 9 | 9 | 9 | 9 | 0 | 1 | 5 | 6 | 0 | Only plugins whose build actually reads `data.json` are populated |
| `deviceState.delivery` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | 1 | 1 | 0 | — |
| `deviceState.historyBaseline` | 1 | 1 | 1 | 1 | 1 | 0 | 0 | — | — | — | Team task-observation baseline; absent in Personal |
| `deviceState.syncDeviceFiles` | 2 | 2 | 2 | 2 | 2 | 0 | 3 | — | — | — | Team plugin-local `orbit-sync` device files; absent in Personal |
| `deviceState.syncState` | 8 | 8 | 8 | 13 | 13 | 0 | 0 | — | — | — | Team `.git/orbit-sync/` state; absent in Personal |
| `deviceState.recoveryState` (keys) | 2 | 2 | 2 | 4 | 4 | 0 | 10 | 2 | 2 | 3 | — |
| `deviceState.rebuildableCaches` | 5 | 5 | 5 | 5 | 5 | 0 | 1 | 1 | 1 | 1 | Marked rebuildable; never treated as source-of-truth data |
| `deviceState.localStorage` | 7 | 7 | 7 | 9 | 9 | 1 | 11 | 5 | 5 | 5 | — |
| `deviceState.secretRefs` | 1 | 1 | 1 | 1 | 1 | 0 | 1 | 1 | 1 | 1 | — |

Key build differences: `team-mixed-dev20-dev23` has 6 tracked `pages` (the `dev.20` peer device tracks one extra page), `team-dev23` and `team-mixed-dev20-dev23` have 13 `deviceState.syncState` files and 4 `recoveryState` keys versus 8 and 2 in `dev.20`–`dev.22` (`dev.23` adds `disk-names.json`, `half-moves.json`, `held-config.json`, `held-since.json`, `renames.json`, `keptSettings`, and `storeRemovals`), and `personal-0.0.12` records 12 `history` rows versus 10 in `personal-0.0.11` (and keeps delivery state in a per-device file rather than `data.json`).

### Accidents and damage

All 16 accident stores are small standalone Team `dev.23` vaults testing file damage, sync races, staged delivery recovery, and filesystem edge cases:

| Store | Damage or accident | What a person must still see | `dev.23` reader |
| --- | --- | --- | --- |
| `accident-cut-file` | Truncated JSON event file and truncated JSONL explorer line beside intact records | Intact comment, decision, notice, task, and valid explorer line; truncated files reported in `expectedWarnings` | Clean |
| `accident-empty-file` | Zero-byte event and notice files beside intact records | Every intact comment, decision, notice, and task; zero-byte files flagged in `expectedWarnings` | Clean |
| `accident-git-conflict-markers` | Git conflict markers in a JSON event file and a Markdown note beside intact records | Every intact comment, decision, notice, and undamaged sibling task; conflicted files flagged or refused without breaking the store | Clean |
| `accident-cloud-conflict-copies` | iCloud, Dropbox, and Obsidian Sync conflict copies (including one divergent copy with a unique edit) beside valid originals | Original records shown once without duplicating tasks; divergent copy's unique edit preserved once in `expectedWarnings` for recovery | Defect core-08 |
| `accident-case-unicode-names` | Filenames differing only in letter case and Unicode form (NFC vs NFD) | Distinct tasks (each with its real `scanMarkdown` derived ID) and comments from all 4 notes without one path silently replacing another | Defect core-09 |
| `accident-unknown-version` | Future schema 99 event and notice records beside valid schema 1 records | Every known-version comment, decision, notice, and task intact; schema 99 records held and warned safely | Clean |
| `accident-concurrent-same-field` | Two devices edit the same field of a comment and a decision from the same parent head | Both concurrent values of each conflicted field preserved in `fieldConflicts` until someone chooses the winner | Clean |
| `accident-clocks-year-apart` | Devices with clocks in 2025 and 2027 write replies and votes on 2026 records | Root comment, both skewed replies, and all votes on the decision regardless of clock skew | Clean |
| `accident-pack-beside-events` | Event pack file present alongside the exact active loose events it already contains | Every packed decision, vote, and comment shown once with zero duplicates or errors | Clean |
| `accident-pack-without-index` | Event pack file arrived after loose events were removed, without its companion index file | Every packed decision, vote, and comment inside the pack file even without the index file | Clean |
| `accident-pack-deletions-first` | Stage 1: active loose events deleted before the pack arrived (one missing open, one missing close) | Intact baseline decision, held warning on missing-open decision, and missing-close decision shown as `ended` / `waiting: "owner"` with `outcome: null`, `resolution: "open"`, and named missing pack (never a guessed winner) | Defect core-07 |
| `accident-pack-deletions-first-stage2` | Stage 2: the missing event pack arrives | Both packed decisions restored with their real outcomes (`a` and `x`) and zero held records or warnings | Clean |
| `accident-notice-missing-address` | Stage 1: agent-targeted notice whose companion address file is missing | Baseline human notice intact; agent-targeted notice keeps full body and ID with `to: []`, `recipientsStatus: "open"`, `notify: false`, `wake: false`, and named missing address file (no inferred human delivery) | Defect core-06 |
| `accident-notice-missing-address-stage2` | Stage 2: the missing companion address file arrives | Exact same notice ID resolves exclusively to `chenmo@Orbit Agent@Synthetic-Lite` with zero human delivery and idempotent duplicate arrival | Clean |
| `accident-zeroed-file` | NUL-byte zero-filled event and delivery state files after a power cut | Every intact comment, decision, notice, and task; NUL-filled files reported in `expectedWarnings` without crashing | Clean |
| `accident-mangled-task-page` | Managed task page with one task block corrupted by character-level merge beside an intact task block | Undamaged sibling task on the managed page and all tasks in other notes, with a warning on the corrupted block | Defect core-05 |

The 5 accident fixtures below expose genuine `dev.23` reader defects. In each case `expected/` keeps the right expectation, marks it in `knownReaderDefects`, and `old-stores-accidents.test.mjs` asserts the exact per-ID and per-field delta while requiring every unaffected sibling record to match identically:

- core-05 (`dev23-mangled-task-page-drops-intact-siblings`): `parsePersonalTasks` aborts the whole managed task page when one block is corrupted and drops intact sibling tasks.
- core-06 (`dev23-notice-missing-address-broadens-to-human`): `noticeRecipients` falls back to human recipients when the companion address file is missing, broadening an agent-only notice.
- core-07 (`dev23-pack-deletions-first-hides-incomplete-close`): `Journal` shows a concluded decision as `ended` / `waiting: "owner"` with no incomplete-history flag when its closing event was deleted before the pack arrived.
- core-08 (`dev23-cloud-conflict-copy-duplicates-note-tasks`): `scanMarkdown` scans Obsidian Sync conflict-copy Markdown notes and duplicates their tasks.
- core-09 (`dev23-obsidian-nfc-collapses-nfd-sibling-note`): NFC path normalization collapses the NFD sibling note onto the NFC note and hides its task.

## What the stores don't prove

- **Missing notice address file vs ordinary agent-to-human notice:** In `dev.23`, `needsAddresses` is false for a single sender with human-only recipients, so `orbit-notify` also writes no companion address file for an agent's ordinary message to a human. On disk, `accident-notice-missing-address` is indistinguishable from that case, so a reader can only satisfy the expectation by keeping every addressless old notice open until its recipients are confirmed.
- **Extra files placed inside `--keep-tags` build folders:** A `--tags-dir` kept with `--keep-tags` is owned and marked by the generator; any file added manually inside one of its extracted build folders is removed by the next extraction run into that folder.
- **Native Windows host filesystem behavior:** Windows case-insensitive path collision preflight is exercised on `createMemoryDisk(..., { platform: "win32", ignoresCase: true })` rather than executed on a Windows machine.
