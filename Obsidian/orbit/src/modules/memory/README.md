# Memory (`memory`)

English | [简体中文](README.zh-CN.md)

Lin writes in a comment that she is away until 4 January. The agent keeps that as one sentence, names the comment and the words it has it from, and the person can take it back with Undo.

## Contract

The [memory contract](../../contracts/memory.ts) declares two collections. `memory.entries` holds what is remembered, and `memory.forgotten` holds digests of what no agent may write again. `toBuild` in the same file lists what the other pieces of the module still bring: each one moves its own block into `memoryModule` and adds one line to [index.ts](index.ts).

- Every entry is created as a private record, also for somebody who works alone. Only `memory.share` writes one that everybody can read.
- A source is an address together with the words that were quoted there. The same comment can be quoted twice in one entry.
- An entry that rests on another one names it as a source (`restsOn`). After a merge the remaining entry lists the others in `merged`; `keysOf` gives every key that means it.
- `person:me` is the owner of a private entry, `project:ID` a project, `people/NAME` somebody without an account and `time/2026-12`, `time/2026-W52` or `time/2026-12-29` a stretch of time. Any other text is a dimension of one’s own.

## Behaviour

[entries.ts](entries.ts) writes, [read.ts](read.ts) answers and [about.ts](about.ts) turns what somebody types into the subject that is there already.

- `memory.create` answers `already` for the same sentence among what holds, whatever its capitals and spaces, and changes nothing. Text that looks like a password or key is refused; the forms stand in [secret.ts](../../shared/secret.ts), which the log of errors uses as well.
- An agent has to quote its sources. It writes at most 5 new entries with one answer and 20 in a day. It never writes again what the person took back or let be forgotten, and an old comment that it reads again in a later answer brings back nothing that was corrected, has ended or was merged.
- `memory.list` shows the sentence and says with `more` that there are details. A current revision isn’t enough to replace details: `memory.update` and `memory.merge` take them only with the `detailsDigest` from `memory.get`. Every other field can be changed without it, and the details stay.
- `memory.replace` ends the old entry on the day before and begins the new one. If the new sentence is remembered already, that entry follows the old one.
- `memory.merge` keeps the first entry with all subjects, sources and details. It refuses with `too-much` instead of cutting anything, and one Undo brings every entry back.
- Two versions of a field from two devices stay both until a person chooses one. Until then that field can’t be written, and the entry can’t be merged or replaced.

## Tests

The cases are in [test/modules/memory](../../../test/modules/memory) and [secret.test.ts](../../../test/shared/secret.test.ts). [kernel.test.ts](../../../test/modules/memory/kernel.test.ts) runs 2,000 random acts on two devices of one person and searches the common log for every word of an entry. [read.test.ts](../../../test/modules/memory/read.test.ts) holds the budget: 30 ms for each list with 5,000 entries.
