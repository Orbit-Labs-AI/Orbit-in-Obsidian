---
name: write-note
description: Write or change a note: text, cards, diagrams, charts, forms, citations.
needs: [docmodel]
---

# Write a note

English | [简体中文](write-note.zh-CN.md)

<!-- note: docmodel -->

1. Outline first, then read only the part you need. Call `docmodel.get-outline` on a long note, read the section you will change with `docmodel.get` (or a span of lines with `docmodel.excerpt`), and change it with `docmodel.patch` instead of rewriting the note. Pass `dryRun` to see what a patch would do before it is saved.
2. Choose the simplest form that carries the content. Write reasoning in sentences and compact comparisons in Markdown tables. Use a structured block only where neither a sentence nor a table shows the structure or the interaction clearly.
3. Give every figure and claim its source. Link the note or the source behind each number, quotation and conclusion. If a value is not in the vault, leave it out and say that it is missing; never invent it.
4. Verify before you report. Check every block you changed or inserted, then say what is saved, and only that.

<!-- with: component -->
<!-- note: component -->

Insert a component or a generated view only where plain text or a Markdown table would hide structure or interaction. Leave a source table as it is instead of retyping it into a block.
<!-- end -->

<!-- with: card -->
<!-- note: card -->

Use a card to show a linked note, record or structured item, without copying what the source already holds.
<!-- end -->

<!-- with: diagram -->
<!-- note: diagram -->

After you write or change a Mermaid diagram, a heatmap or a folder map, run `diagram.check` on the note or the source, repair every block that fails, and call `diagram.redraw` when the drawn view has to be brought up to date.
<!-- end -->

<!-- with: cite -->
<!-- note: cite -->

Tie every citation to the source note, passage or reference it stands for in the vault, and write no citation that you have not verified.
<!-- end -->

<!-- with: property -->
<!-- note: property -->

Change the properties of a note with the property operations, not by patching the frontmatter text by hand.
<!-- end -->
