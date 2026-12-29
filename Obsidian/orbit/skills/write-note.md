---
name: write-note
description: Write or change a note: text, cards, diagrams, charts, forms, citations.
needs: [docmodel]
---

# Write a note

English | [简体中文](write-note.zh-CN.md)

<!-- note: docmodel -->

1. Outline first, then read only the part you need. Call `docmodel.get-outline` on long notes, read the target section with `docmodel.get` (or a line span with `docmodel.excerpt`), and update with `docmodel.patch` instead of rewriting the whole note. Use `dryRun` when you want to verify a patch before saving.
2. Choose the simplest form that fits. Use plain sentences for reasoning and Markdown tables for compact comparisons. Reach for a structured block only when a sentence or table cannot carry the data or layout clearly.
3. Ground every figure and claim. Attach a link to the note or source behind each number, quote, or conclusion. When a value is missing from the vault, leave it out and say it is missing instead of inventing it.
4. Verify before reporting. Check every edited or inserted block before telling the person it is in place, and report only what is actually saved.

<!-- with: component -->
<!-- note: component -->

Insert a component or generated view only when plain text or a Markdown table would hide structure or interaction. Keep raw source tables intact rather than retyping them into a block.
<!-- end -->

<!-- with: card -->
<!-- note: card -->

Use a card to highlight a linked note, record, or structured item without duplicating the content stored in the source.
<!-- end -->

<!-- with: diagram -->
<!-- note: diagram -->

After writing or editing a Mermaid diagram, heatmap, or folder map, run `diagram.check` on the target note or source, fix any failed block, and use `diagram.redraw` if the rendered view needs refreshing.
<!-- end -->

<!-- with: cite -->
<!-- note: cite -->

Keep each citation tied to the exact source note, passage, or reference in the vault, and never write a citation that you did not verify.
<!-- end -->

<!-- with: property -->
<!-- note: property -->

Edit note properties through the property tools instead of patching raw frontmatter text by hand.
<!-- end -->
