# Orbit Decisions

English | [简体中文](README.zh-CN.md) · [Feature catalog](../../docs/human/en-US/orbit-collab/features.md) · [Collaboration Workflows guide](../../docs/human/en-US/orbit-collab/collaboration-workflows.md) · [Protocol](../orbit-collab-core/CONTRACT.md) · [Changelog](CHANGELOG.md)

Decentralized single-choice and multiple-choice team voting inside Markdown notes and embedded Board detail views for **Orbit in Obsidian Team** (`0.1.0-dev.20`).

## Key capabilities

- **Fast inline creation**: Start a vote anywhere via the `/投票` slash command or turn an existing Markdown list into ballot options from the context menu, inserting a live embedded ballot card directly in the note.
- **Deterministic Format 2 tallying**: Evaluates ballots from append-only journal events with configurable quorum, deadlines, counting grace periods, automatic extensions, in-place option revision with re-review prompts, and explicit tie-breaking by the designated team tie-breaker (`team.json`).
- **Embedded detail pane (`OC-39`)**: Exposes `api.mountDecisionDetail` so decisions clicked in Orbit Board or Orbit Notify open inside Board's Master-Detail panel alongside full option rationales, revision/ballot history, linked decisions/tasks, and embedded discussion threads.
- **Proposals from Board**: `api.proposeFromTask(id)` resolves with the saved decision or `null` on cancellation. If you close the dialog while saving, the result waits for the write.
- **Voting after an edit**: If a change reaches this device before your ballot is saved, review the updated question and options and vote again. Your pending multiple choices wait for **Save again**.
- **Unsaved words**: What you type into a vote or a new decision belongs to your account. It survives a move to another window and an outage of Orbit Identity, and closing offers **Undo**; a save writes what was there when you pressed it.
- **Page links**: Editing a decision updates a moved page's path only when the move history is up to date and shows one destination.
- **Auditability & archiving**: Supports linking superseded/related decisions, read-only archiving of settled votes, and 12 `decision.*` Agent Bridge operations.

## Build and install

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-decisions/install.sh "/path/to/your vault"
```

Full documentation: [Collaboration Workflows Guide](../../docs/human/en-US/orbit-collab/collaboration-workflows.md) and [CONTRACT.md](../orbit-collab-core/CONTRACT.md).
