---
name: look-after-vault
description: Put order into a vault: find what is broken or lost, properties, links, files in the wrong place, the state of syncing, settings that somebody complains about.
needs: [document]
---

# Look after the vault

English | [简体中文](look-after-vault.zh-CN.md)

<!-- note: document -->

1. Inspect and report before you change anything. Check whether Orbit reads a note with `document.check` (the settings `document.watched-folders` and `document.excluded-folders` decide it), and check the key and the state of a file with `document.get-key`. Leave private folders unopened and unnamed.
2. Put every change into one plan. Before you move, tidy or edit many files, list each proposed change in one plan and wait for approval in Orbit before you write.
3. Archive instead of deleting. When a file is no longer active, archive it rather than delete it for good.

<!-- with: lint -->
<!-- note: lint -->

Report a finding that has no safe repair instead of guessing at a rewrite.
<!-- end -->

<!-- with: property -->
<!-- note: property -->

Preview a batch of property changes and get approval before you apply it, then name every note that was skipped.
<!-- end -->

<!-- with: lifecycle -->
<!-- note: lifecycle -->

Prefer `lifecycle.archive` to `lifecycle.delete`. Read `lifecycle.impact` first, follow the outcome with `lifecycle.result`, and clear loose records with `lifecycle.list-finds` followed by `lifecycle.settle`.
<!-- end -->

<!-- with: sync -->
Check `sync.status` and `sync.held` before you call `sync.now`, and open the full view with `sync.open` when the person wants to see it.
<!-- end -->

<!-- with: config -->
<!-- note: config -->

Name the setting in question and where it stands in Orbit's settings, and leave every other setting as it is.
<!-- end -->

<!-- with: search -->
<!-- note: search -->

Search for a misplaced or missing note before you recreate or move one, and skip private folders.
<!-- end -->

<!-- with: team -->
Leave shared settings and other members' files alone unless the request names them and approval is given.
<!-- end -->
