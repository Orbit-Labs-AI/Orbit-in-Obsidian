# Memory (`memory`)

English | [简体中文](README.zh-CN.md)

Lin writes in a comment that she is away until Monday. The agent keeps that as one sentence, names the comment and the words it has it from, and the person can take it back with Undo.

## Contract

The [memory contract](../../contracts/memory.ts) declares three collections. `memory.entries` holds what is remembered, and `memory.forgotten` holds digests of what no agent may write again. Only this device keeps `memory.looks`: a verdict and a file timestamp per quote, never the text. [index.ts](index.ts) connects the operations, Memory page, detail dialog, comments and agent answers.

- Entries are private by default, even before joining a team. Only a person can opt into a shared entry; an agent always writes privately.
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

## Forgetting, sharing and answering

- [forget.ts](forget.ts) follows dependent summaries, including those that still name an entry absorbed by a merge. Give `memory.forget` the revisions from `memory.check-forget` and handle private and shared records separately. A new dependency in that group requires another preview. Forgetting removes the entry from use, not from existing backups or historical records.
- [team.ts](team.ts) checks the reviewed revision before sharing or taking an entry back. Sharing drops private or unverified sources. Members can correct shared entries, but only the author can remove them. A merge requires the author of every entry, including the one kept. Subject tags grant no rights, including during Git replay.
- Lending a private entry lets a shared answer use its sentence. The entry’s subjects, sources and details stay out of shared answers, searches and related results. A shared source check can match the sentence, not private details or a merged entry’s old key. Hiding the subject does not make the sentence relevant to every question.
- [automatic.ts](automatic.ts) checks the active request, the owner's setting and each quoted source as the caller. [along.ts](along.ts) selects current, unambiguous entries by subject, source and words. In a private chat, `memory.list-fitting` uses only the entries in `chosen` when supplied, in that order. Only the sentences go into the prompt, without details or source quotes. The default is 12 entries, with a total limit of 3,000 characters. The [context packer](../context/README.md) checks that each selected revision is still readable.

## Checking a source

[places.ts](places.ts) reads as the caller. A note follows its file key through a move or rename. A quote from a block must still be in that block, not just somewhere in the note. Comments, tasks, decisions, chat turns and other memories are read from Orbit. Web links count as unchanged without a network request. If the source module is unavailable, the quote stays unchecked.

[looks.ts](looks.ts) checks the sources of entries being read. The count and the filter for changed sources check all candidates. Quotes from the same note share a read. File changes invalidate the result without reading the file; unsaved edits count, but never enter the disk cache. Orbit checks access even on a cache hit.

`memory.confirm` replaces a changed quote with the words there now, up to 400 characters. If the place is gone, it keeps the original quote and clears the warning. A note still arriving on this device is left alone. Undo restores the earlier quotes without opening their sources again.

## Using Memory

The [Memory page](page/index.ts) shows current entries and a timeline of beginnings and endings. Choose a subject, search, or filter by changed sources, ended entries or what agents remembered. In a team, Only mine and Shared filter before pagination. Open an entry to correct it, follow a source or review a change. In a new entry, **Details (optional)** takes the longer explanation. The plus button (**Add details**) offers **Since** and **Until** even if no other facts are set. Press `N` to write, `E` to record a change, `S` to confirm a changed source, `M` to merge selected entries or `Delete` to forget.

[Remember this](ways/remember.ts) previews selected note text, a comment, a task or an answer before saving privately. Selections over 300 characters go into the details; quotes keep at most 400 characters. **Sum up** prepares a question about the selected entries or the current page in AlphainO. You review it before sending. The [answer line](ways/beside.ts) offers Undo and Change for private entries from that run. Tasks show entries sourced from them; projects show entries about them.

[Sharing](page/actions.ts) previews the text and eligible sources. It counts withheld sources without showing their quotes and never publishes earlier conversations. Forgetting a private sentence takes one press with Undo. Orbit asks first if the selection has hidden details, includes shared entries, affects dependent summaries or leaves entries owned by others. The preview lists dependent summaries first. Private and shared steps use the reviewed revisions and have separate Undo actions.

## Tests

The cases are in [test/modules/memory](../../../test/modules/memory) and [secret.test.ts](../../../test/shared/secret.test.ts). [kernel.test.ts](../../../test/modules/memory/kernel.test.ts) runs 2,000 random acts on two devices of one person and searches the common log for every word of an entry. [read.test.ts](../../../test/modules/memory/read.test.ts) holds the budget: 30 ms for each list with 5,000 entries. [sources.test.ts](../../../test/modules/memory/sources.test.ts) counts note reads for 1,000 entries from 300 notes, including after a restart.
