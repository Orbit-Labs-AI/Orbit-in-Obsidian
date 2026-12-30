---
name: look-after-vault
description: Diagnose missing notes, broken links, property problems and sync trouble. A complaint is not a request to move, delete, send or change settings.
needs: [document]
---

# Look after the vault

English | [简体中文](look-after-vault.zh-CN.md)

<!-- note: document -->

1. Read `document.check` `{"path":"Plan.md"}` to check automatic scanning. Report `why` and `setting` if present. Some exclusions have no setting and an excluded file need not be private. Use `document.get-key` `{"path":"Plan.md"}` to look up the persistent file ID and state, not to create an ID.
2. Leave private folders unopened and do not name skipped private paths in shared reports. Before batch changes, show the proposed scope, effects and uncertainties. Use a preview if available. Submit only the agreed scope; a change plan is not a preview.

<!-- with: search -->
<!-- note: search -->

Before recreating or moving a note, search with `search.find` `{"words":"Plan"}`. If the search is incomplete or skipped sources, do not claim the note is missing.
<!-- end -->

<!-- with: lint -->
<!-- note: lint -->

Inspect `lint.check` `{"file":"Plan.md"}`. Report any issue without a matching safe repair. Apply only requested fixes to the version checked.
<!-- end -->

<!-- with: property -->
Preview with `property.list-changes` `{"folder":"Plans"}`. Show what would be removed. After agreement, use the returned `choice` unchanged as the entire input to `property.tidy-all` `{"folder":"Plans","look":"…","notes":2,"removeTags":[],"removeProperties":[]}`. Wait for the person to confirm in Orbit. A team workspace requires a maintainer for this step. On `look-again`, preview again. Read `property.get-run` `{"run":"run:1"}` through all pages, passing `next` as `after`. Report skipped notes and reasons to an authorized reader.
<!-- end -->

<!-- with: lifecycle -->
<!-- note: lifecycle -->

Prefer archiving. Preview `lifecycle.impact` `{"action":"archive","path":"Plan.md"}`. For explicit deletion preview `action` set to `delete` instead; Obsidian’s trash setting determines where the file goes. Explain what stays, including links from other notes, and resolve any unknown impact before continuing.
Use the matching `lifecycle.archive` `{"path":"Plan.md","stamp":"…"}` or `lifecycle.delete` `{"path":"Plan.md","stamp":"…"}` with the same targets and preview stamp. Pass its `expect` on the step and wait for approval in Orbit. Verify each ticket with `lifecycle.result` `{"ticket":"move:1"}` before reporting a move.
For records without a note, read `lifecycle.list-finds` `{"of":"loose"}`. Ask whether to keep, attach to another note, archive or delete each one. Use `lifecycle.settle` `{"stamp":"…","items":[{"id":"…","choice":"keep"}]}` with the preview revisions and approval. Supply `to` for an attachment. On `outdated` preview again and reconfirm.
<!-- end -->

<!-- with: sync -->
Read `sync.status` `{}` first. Report the methods in `by` and any pause or stop. Team sync requires Git. Do not enable Git or Obsidian Sync. On a computer with the transport available, inspect `sync.held` `{"offset":0}` in pages of 100. Request `sync.now` `{}` only when asked to send and receive changes. Check the returned state; do not assume a transfer.
Use `sync.open` `{}` to offer the sync page. Ask the person to choose Open.
<!-- end -->

<!-- with: config -->
Name the setting and where to find it. Only change a setting explicitly requested and permitted. Leave all others alone.
<!-- end -->

<!-- with: team -->
Leave shared settings and other members’ files alone unless specifically requested and approved.
<!-- end -->
