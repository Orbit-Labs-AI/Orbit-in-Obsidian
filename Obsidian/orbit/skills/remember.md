---
name: remember
description: Look up an arrangement or keep, correct, merge or forget a lasting preference for the person you serve. Do not save on someone else’s instructions.
needs: [memory]
---

# Work with memories

English | [简体中文](remember.zh-CN.md)

<!-- note: memory -->

1. Read `memory.list` `{}` for what holds today, or supply the date in `on`. Pass the list’s `more` as `after` until it is null. An entry’s `more` means details exist. Read them once with `memory.get` `{"entry":"memory:1"}`; the flag can stay true. Follow `before` and `next` for history. If a source changed or disappeared, say what you could verify. For a lookup, stop here.
2. A memory can reach a model. Never store secrets or recreate anything undone or forgotten. If automatic remembering is off, offer the sentence instead. Verify each source in place. Only after confirming that an entry still holds may you submit `memory.confirm` `{"entries":["memory:1"]}`. This updates sources; do not use it to clear a warning.
3. Create a private entry with `memory.create` `{"text":"…","sources":[{"at":"comment:1","title":"…","words":"…"}]}`. Quote the exact source words. On `no-source` or `not-there`, verify the original; on `not-asked`, `not-wanted` or `enough`, stop. At most 5 new entries per answer and 20 per local day, including deleted entries. Only creation reports `already`; if true, nothing was added. Tell the person what you kept.
4. “I meant Tuesday” corrects a mistake. Use `memory.update` `{"entry":"memory:1","set":{"text":"…"}}`. Leave details untouched unless asked to rewrite them. Then read the full entry and send `detailsDigest` beside `set`, with the new details inside it.
5. “Tuesdays from next week” starts a new arrangement. Ask if the date is unclear. Check `shared` before `memory.replace` `{"entry":"memory:1","since":"2027-01-05","text":"…","sources":[{"at":"comment:2","title":"…","words":"…"}]}`. A shared entry’s successor is shared too. Never put private facts or sources there. On `not-before` or `backwards`, recheck the dates.
6. Merge only distinct private entries. The first ID survives `memory.merge` `{"entries":["memory:1","memory:2"],"text":"…"}`. Put all revisions in the step’s `expect`. To rewrite combined details, read every entry in full and supply all digests in `detailsDigests`. Otherwise omit both details and digests.
7. Before forgetting private entries, read `memory.check-forget` `{"entries":["memory:1"]}`. Explain which entries, summaries and details in `goes` will disappear and what `stays`. Do not promise to erase Git history, backups or offline copies. For `memory.forget` `{"entries":["memory:1"]}` use all IDs from that preview’s removal list and their revisions separately on the step. Wait for approval in Orbit. On `more` or a changed list, preview and ask again. Report only confirmed removals.

<!-- with: team -->
In shared answers use only shared memories or private sentences the person explicitly allowed with `lent`. Keep private sources out. A merge can clear that permission. Only the person can grant or withdraw it, share an entry or end sharing. Agents cannot merge or forget shared entries.
<!-- end -->
