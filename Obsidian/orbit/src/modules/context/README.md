# Context (`context`)

English | [简体中文](README.zh-CN.md)

When someone asks about a figure in a table, the agent gets the row and its column names, then the nearby rows. The same packet can cite a paragraph, a comment thread, a task or a project.

## Contract

The [context contract](../../contracts/context.ts) exposes the `context.packer` contribution point. Load its `context.pack` contribution and call `pack(as, ask, limit)` with the read-only speaker of this preview or run, which also has `get` and so says at once what it sees of a record (`Reader` in the contract). The packer never opens a speaker of its own. An optional fourth input gives, for each reading, a function that is asked about every line of a discussion that this speaker may read; the lines it refuses are left out. Everything in a packet stood at one moment: if a record, a note or a right changes while the packet is composed, it is composed again, 20 times at most, and then refused as `changed`. `isCurrent(packet)` says at once, from the store and never from a notification, whether this same reader may still read all of it, still sees it and finds it as it was read. A malformed request or a digest mismatch is refused as `invalid`. If even the question and the packet that describes what is missing cannot fit, the refusal is `too-long`.

- `ContextPacket` contains `request`, `words`, `limit`, `used`, `hasPrivate`, `sources` and `omitted`. The limit covers the whole serialized packet. `used` is the length of `JSON.stringify(packet)`, including titles, addresses, revisions, escaping and omissions.
- Each source has a citation such as `S1`, a kind, an address, a plain title, the text and its character count. The reason is `here`, `chosen`, `parent` or `around`. Compare `revision` with a later packet for the same address. A changed source carries the current text, the earlier `seen` value and `changed: true`.
- An omission says `gone`, `changed`, `too-long`, `not-allowed`, `unsupported` or `unavailable`. A hidden record looks like a missing one. A refused read discloses no title or private flag. When individual omissions would crowd out the question, the packet groups them by reason and kind.

## Behaviour

The question and the selected passages come first. The packer reads headings, then chooses nearby blocks by distance starting inside the list, table, quotation or callout, and writes them in note order, split before and after the passage with each block below its own heading. Selections in one note share the same neighbourhood. Blocks, table rows and comments stay whole.

- `document.get-key` resolves the file before the packer asks for any text. Only Markdown notes go to `docmodel.get`. All pages must describe the same version, including edits that have not yet reached disk. A single block cut at 200,000 characters is omitted by address without dropping the rest of the note, and neighbouring rows of a large table are rejoined with single line breaks. A refusal never triggers a disk read. Other file types are listed as omissions.
- `task.get`, `task.get-description` and `project.get` supply the task, its full description, dates, state, parent, project and direct relations. An unreadable description and further pages of a task section are named as omissions. `context.discussion` reads the caller’s visible threads and replies; replies are chosen newest first after the focused comment and root, written in time order, and a cut thread names how many replies are missing. A thread without an anchor refers to the whole note or task. If an anchor cannot be looked up, its passage is marked `unavailable`.
- `context.record-privacy` checks the record flags in the caller’s view. The optional `context.privacy` classifiers can mark further sources private. In a team an unclassified note is private. Only the device owner asking their own agent can receive private sources. The packet marks them with `private` and sets `hasPrivate`. Never copy them into shared answers.
