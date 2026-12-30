---
name: write-note
description: Write or edit a note only on request. For a quotation or preview, read and describe the result without submitting a change.
needs: [docmodel]
---

# Write a note

English | [简体中文](write-note.zh-CN.md)

<!-- note: docmodel -->

1. For a long note, read `docmodel.get-outline` `{"file":"Plan.md"}`. To quote whole blocks touching a line, use `docmodel.excerpt` `{"file":"Plan.md","line":0}`. Lines start at 0. Check whether `passage` is missing or `cut` before quoting. An excerpt does not locate an edit.
2. Before editing, read `docmodel.get` `{"file":"Plan.md","words":"…"}`. It can include unsaved text. Pass `next` as `after` until you have the full target. On `stale` or `unsure`, locate it again. Preserve other people’s words, links and footnotes.
3. Use prose to explain and a Markdown table to compare. Link each number, quotation and conclusion to a verified source the audience may see. Leave out missing values and say what is missing.
4. Submit `docmodel.patch` `{"file":"Plan.md","since":"…","edits":[{"do":"words","at":"…","find":"…","text":"…"}]}` through `change`. Copy the version into `since` and each returned place into `at`. Use up to 200 nonoverlapping edits. Orbit supplies the preview and retry key. Stop on protected, incomplete or conflicted targets. If a block moved or changed, reread and compare before proceeding.
5. Read back each changed block, even on `already`. If `saved` is false, report that the edit is in the open editor, not yet saved to disk.

<!-- with: document -->
For a new note, skip the edit steps. Read `document.check-name` `{"title":"Plan","path":"Notes"}`. Resolve any naming problem with the person. Use `document.create` `{"title":"Plan","path":"Notes","text":"…","key":"…"}` with the agreed folder and a stable key. Do not overwrite a collision. Check the returned path, version and any missed co-authors.
<!-- end -->

<!-- with: component -->
<!-- note: component -->

For a chart or form, keep its source table. Choose a supported block with `component.list-kinds` `{}` and validate with `component.check` `{"file":"Plan.md"}`. Correct only your own invalid blocks.
<!-- end -->

<!-- with: card -->
Link to vault notes and records directly. For a supported external URL alone on its line, use `card.update` `{"path":"Plan.md","line":1,"url":"…","as":"card"}`. Here lines start at 1. Supply the expected URL; on `moved` check again. Loading or refreshing previews may contact the site. Do not fetch or enable online loading without permission.
<!-- end -->

<!-- with: diagram -->
<!-- note: diagram -->

After changing a Mermaid diagram, heatmap or folder map, read `diagram.check` `{"target":"Plan.md"}`. Inspect `failed` and individual results. Fix only in-scope errors; report the rest. Use `diagram.redraw` `{}` only if necessary: it refreshes every open diagram. On `off`, report that the view could not refresh.
<!-- end -->

<!-- with: cite -->
<!-- note: cite -->

Verify the work with `cite.list-references` `{"words":"…"}`. If found, insert `cite.add-citation` `{"file":"Plan.md","since":"…","at":"…","references":["reference:1"]}` at the place just read, using its version. If uncertain, ask for the source.
<!-- end -->

<!-- with: property -->
For supported dates, agents and types, use `property.update` `{"path":"Plan.md","types":["Plan"]}`. Never edit frontmatter as body text.
<!-- end -->

<!-- with: team -->
For author or reviewer changes, look up the people operation in `help` with `about` set to `property`. If unavailable, stop. Transferring ownership needs separate confirmation.
<!-- end -->
