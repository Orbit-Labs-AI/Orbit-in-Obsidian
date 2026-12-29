---
name: remember
description: Look up an earlier arrangement, remember a lasting preference, correct or merge memories, or forget something at the person’s request.
needs: [memory]
---

# Work with memories

English | [简体中文](remember.zh-CN.md)

<!-- note: memory -->

1. Start with the date the question is about. Use it as `on` in `memory.list`; otherwise you get what holds today. For a history, follow `before` and `next` in `memory.get`.
   A list’s `more` goes into `after` for the next page. An entry’s `more` means there are details you haven’t read.
2. If a source changed or disappeared, say what you could verify. Don’t report an old arrangement as current. Use `memory.confirm` only after establishing that it still holds, never just to clear a warning.
   If the question was only “What do you remember?”, answer and stop.

<!-- with: team -->
Before answering where others can read, use only shared memories or private ones the person has allowed for such answers (`lent`). Keep private sources out. Only the person can share, take back or grant that permission. Never save something to their memory at somebody else’s request.
<!-- end -->

3. Keep new memories private. Before `memory.create` or `memory.replace`, check that each quote still appears at its source. If automatic remembering is off, offer the sentence to the person instead of saving it.
   Stop at 5 new memories per answer or 20 per day. If `already` is true, nothing was added. Say what you actually kept so the person can undo it. Never recreate an entry they undid or asked to forget.
4. “I meant Tuesday” corrects a mistake with `memory.update`. “Starting next week, Tuesday instead” needs `memory.replace` with the new start date. Ask if the date is unclear.
   Leave details out of the change unless asked to rewrite them. Never overwrite them from a short view. Read the full entry with `memory.get` and return its `detailsDigest` with the replacement details.
   For `memory.merge`, keep the first entry and supply every revision. To rewrite the combined details, read each entry in full first and pass all the digests in `detailsDigests`.
5. Before forgetting, run `memory.check-forget`. Explain which entries and summaries in `goes` will be removed along with their details, and which in `stays` will remain. Don’t promise to erase Git history, backups or copies on offline devices.
   Pass the entries in `goes` and their revisions to `memory.forget` and wait for approval in Orbit. If the list changes, preview it again and ask again. Report only what was actually forgotten.
