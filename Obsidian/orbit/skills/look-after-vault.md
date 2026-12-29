---
name: look-after-vault
description: Put order into a vault: find what is broken or lost, properties, links, files in the wrong place, state of syncing, settings that somebody complains about.
needs: [document]
---

# Look after the vault

English | [简体中文](look-after-vault.zh-CN.md)

<!-- note: document -->

1. Inspect and report before changing anything. Check whether Orbit scans a note with `document.check` (governed by `document.watched-folders` and `document.excluded-folders`), and verify file keys and state with `document.get-key`. Leave private folders unopened and unnamed.
2. Group changes into one plan. Before moving, tidying, or editing many files, list every proposed change in one plan and wait for approval in Orbit before writing.
3. Archive instead of deleting. Prefer archiving over permanent deletion whenever a file is no longer active.

<!-- with: lint -->
<!-- note: lint -->

Report findings that have no safe automatic repair instead of guessing a rewrite.
<!-- end -->

<!-- with: property -->
<!-- note: property -->

Preview batch property changes and get approval before applying them, and list every note that was skipped.
<!-- end -->

<!-- with: lifecycle -->
<!-- note: lifecycle -->

Prefer `lifecycle.archive` over `lifecycle.delete`. Always inspect `lifecycle.impact` first, check progress with `lifecycle.result`, and pair `lifecycle.list-finds` with `lifecycle.settle` when clearing loose records.
<!-- end -->

<!-- with: sync -->
Check `sync.status` and `sync.held` before running `sync.now`, and use `sync.open` when the person needs the full sync view.
<!-- end -->

<!-- with: config -->
<!-- note: config -->

Use `config.open` to inspect or show the exact setting in question, and leave unrelated settings unchanged.
<!-- end -->

<!-- with: search -->
<!-- note: search -->

Search for misplaced or missing notes before recreating or moving them, and skip private folders.
<!-- end -->

<!-- with: team -->
Leave shared settings and other members' files alone unless the request names them and approval is granted.
<!-- end -->
