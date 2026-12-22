# Orbit Comments

English | [简体中文](README.zh-CN.md) · [Feature catalog](../../docs/human/en-US/orbit-collab/features.md) · [Collaboration Workflows guide](../../docs/human/en-US/orbit-collab/collaboration-workflows.md) · [Protocol](../orbit-collab-core/CONTRACT.md) · [Changelog](CHANGELOG.md)

Margin-anchored discussion threads, multi-block structure selection, history-following anchors, and page edit history for **Orbit in Obsidian Team** (`0.1.0-dev.20`)—without inserting comment syntax or HTML markers into Markdown notes.

## Key capabilities

- **Passage & multi-block structure comments (`Mod+Shift+K`)**: Comment on any selected text or select across 15 Markdown block types (headings, paragraphs, list items, blockquotes, code/diagram fences, tables, callouts, math, embeds, cards) using Shift-click, drag, or Shift+Arrow with aligned anchors in Live Preview and Reading View.
- **Margin rail, right sidebar & foldable quotes**: View discussions inline beside prose on wide panes or browse all open/resolved threads in the right Comments sidebar (accessible via the left ribbon button). Long quotes render current prose safely and fold/expand in place.
- **Discussion on restricted pages**: Identified team members can comment, reply and react on pages they can see without editing them. Only the author may edit a comment’s text. The thread owner or an admin may resolve or reopen it. Moving a comment requires permission to edit the target page.
- **Following a passage**: Orbit uses the selected words, their context and the note’s Git history to follow edits, moves and renames. If two places fit equally well, the card keeps the last identified text. Use **Change range** to choose the right passage. Verified positions survive a restart. Restored notes regain their discussions automatically. A range you choose also survives resolving and reopening the thread. Comments and previews show the description instead of fetching an external image.
- **Edit history**: **Since last look** includes offline edits that arrived after you read the note, even under an earlier name. The list warns when it reaches 300 commits. If either version exceeds 1 MiB, Orbit shows a notice instead of a diff. This device remembers the version you saw for each account and note, including when you open history from a comment or the bulletin.
- **Reviews, reactions & Agent badges**: Connects with agent page review banners, supports emoji reactions, reversible deletion receipts, per-account unsent draft recovery, and three-part Agent identity badges.
- **Selecting and copying comments**: Select text in a comment and press Cmd+C on macOS or Ctrl+C on Windows or Linux to copy a passage. To copy a whole comment or reply, choose **Copy comment** on the margin card, in the thread, or in the notification. It copies the original Markdown, including links, line breaks and text beyond the preview.

## Build, install and checks

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-comments/install.sh "/path/to/your vault"
```

```sh
node --test Obsidian/orbit-comments/test/*.test.*
```

Full documentation: [Collaboration Workflows Guide](../../docs/human/en-US/orbit-collab/collaboration-workflows.md) and [CONTRACT.md](../orbit-collab-core/CONTRACT.md).
