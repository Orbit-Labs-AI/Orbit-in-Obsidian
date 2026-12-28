# Context (`context`)

English | [简体中文](README.zh-CN.md)

The `context` module assembles a bounded, citable, revision-checked packet of local context for one agent request (`Ask`) coming from a note, a passage, a table, a comment thread, a task, or a project.

## Contract

Declared in `Obsidian/orbit/src/contracts/context.ts`:

- `packContext` (`context.pack`, read, `agent: "may"`): takes `{ ask: Ask, limit: number }` (importing `Ask` and `asked` from `./mention.ts`) and returns a `ContextPacket`.
- `ContextPacket`: `{ request, words, limit, used, hasPrivate, sources, omitted }`, guaranteeing `used === words.length + sum(source.chars) <= limit`.
- `ContextSource`: `{ id, kind, address, revision, seen, changed, private, why, title, text, chars }`, where `id` (`S1`, `S2`, …) lets the model cite each source and `revision` lets the program check later whether it has changed.
- `ContextOmitted`: `{ kind, address, title, why, seen, private, detail }` with `why` in `gone | changed | too-long | not-allowed`.
- `privacy` (`context.privacy`): optional contribution point (`PrivacyClassifier`) for note visibility classification.

## Behaviour

- Reads only through declared operations (`document.get-key`, `task.get`, `task.get-description`, `project.get`), the `files` service, Orbit's shared Markdown parser (`src/shared/markdown/`), and kernel-filtered collection reads (`eye.get`, `eye.all`) for `comment` threads and comments.
- Orders content strictly by priority: the request words first, then `here` handles, then `chosen` handles, then structural `parent` sources (headings above a passage, parent task, project, note or task a thread hangs on), then nearest `around` sources (neighboring whole blocks, task comment threads, direct relations).
- Never slices a block, table row, or comment silently mid-sentence; anything that does not fit is recorded in `omitted` with `why: "too-long"`.
- Sources changed since `seen` are returned in their current state with `changed: true` and their new `revision`; ambiguous passages are omitted with `why: "changed"` and deleted targets with `why: "gone"`.
- Private notes and records may go to the device owner's own agent marked `private: true` (and `hasPrivate: true`) so later writers never copy them into a shared place. Disallowed sources are omitted with `why: "not-allowed"`, `title: null`, `private: false`, and generic detail without disclosing their title or content.
