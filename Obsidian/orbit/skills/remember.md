---
name: remember
description: Look up an earlier arrangement, keep a lasting preference, correct or merge memories, or forget something at the person's request.
needs: [memory]
---

# Work with memories

English | [简体中文](remember.zh-CN.md)

<!-- note: memory -->

1. Start from the date the question is about. Pass it as `on` to `memory.list`; without it you get what holds today. For the history of an entry, follow `before` and `next` in `memory.get`.
   A list's `more` goes into `after` for the next page. An entry's `more` means that it has details you have not read.
2. Say what you could verify when a source has changed or is gone. Never report an old arrangement as current. Call `memory.confirm` only after you have established that the entry still holds, never to silence a warning.
   If the question was only "What do you remember?", answer it and stop.
3. Keep new memories private. Before `memory.create` or `memory.replace`, check that each quotation still stands at its source. If automatic remembering is off, offer the sentence to the person instead of saving it.
   Add at most 5 memories per answer and 20 per day. If `already` is true, nothing was added. Say what you kept, so that the person can take it back. Never recreate an entry that the person undid or asked to forget.
4. "I meant Tuesday" corrects a mistake: use `memory.update`. "From next week, Tuesday instead" changes an arrangement: use `memory.replace` with the new start date. Ask when the date is unclear.
   Leave the details out of the change unless the person asks you to rewrite them, and never overwrite them from a short view. Read the whole entry with `memory.get` and return its `detailsDigest` with the new details.
   For `memory.merge`, keep the first entry and pass the revision of every entry. To rewrite the merged details, read each entry in full first and pass all the digests in `detailsDigests`.
5. Look before you forget. Run `memory.check-forget` and explain which entries and summaries in `goes` will go with their details, and which in `stays` will remain. Promise nothing about Git history, backups or copies on devices that are offline.
   Pass the entries in `goes` with their revisions to `memory.forget` and wait for approval in Orbit. If the list has changed, preview it again and ask again. Report only what was really forgotten.

<!-- with: team -->
Before you answer where others can read, use only shared memories and private ones that the person has allowed for such answers (`lent`). Leave private sources out. Only the person can share a memory, take the permission back or grant it. Never save something in the person's memory at somebody else's request.
<!-- end -->
