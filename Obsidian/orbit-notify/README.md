# Orbit Notify

English | [简体中文](README.zh-CN.md) · [Feature catalog](../../docs/human/en-US/orbit-collab/features.md) · [Collaboration Workflows guide](../../docs/human/en-US/orbit-collab/collaboration-workflows.md) · [Protocol](../orbit-collab-core/CONTRACT.md) · [Changelog](CHANGELOG.md)

Right-sidebar action inbox, native desktop notification banners, full-screen Team Activity Bulletin, and calibrated 6-dimension statistics dashboard for **Orbit in Obsidian Team** (`0.1.0-dev.20`).

## Key capabilities

- **Board-aligned inbox sections (`OC-37 B`, `OC-38 B`)**: Aligns all six shared entity queues (**Tasks**, **Decisions**, **Reviews**, **Mentions**, **Discussions**, **Notices**) 1:1 with Orbit Board while preserving standalone **Conflicts & Escalations** and **Changes** (opening **ChangesView** directly).
- **Send this page's mentions again**: If you have permission, send one page comment to remind the people mentioned in the body. The note and its properties stay untouched.
- **Direct routing & cross-device state (`OC-39`)**: Clicking tasks or decisions routes straight into Orbit Board's embedded detail pane; read marks, snoozes, archived to-dos, and bulletin watermarks sync conflict-free across your devices via `AccountState`; a read mark lives 30 days, and an older row counts as read, so read activity never returns as new. If the file is locked at startup, Notify waits for a successful read instead of treating the inbox as new. It keeps the rows already on screen and retries a busy file from any device automatically. Quitting Obsidian also saves your latest marks.
- **Native OS banners & team notices**: Sends configurable macOS/Windows system banners with privacy preview toggles, supports multi-sender and agent-addressed notices, and delivers maintainer-committed suite release announcements.
- **Bulletin & 6-dimension Statistics Dashboard**: Deduplicates local Git commits into a filterable Team Activity feed and computes 12 interactive SVG widgets across six calibrated activity dimensions with Git-ignored local daily caching (`stats-cache/days-v1.json`).
- **Review reports**: `notify.review` keeps links to pages the sender could not submit for review and returns the reasons in `skipped`. A missing page stops the notice without consuming the key.
- **Locked device files**: If the local inbox or feed position stays locked after a retry, Notify stops delivery without resetting either one. Restart Obsidian once the file is available.
- **Full page review titles**: Page reviews show the full note title and wrap it to fit the sidebar.
- **Voting in the inbox**: If a revised question or option arrives before your vote is saved, the to-do stays open and shows the new wording. Read it and choose again.
- **Replies in the inbox**: A draft stays in memory with its thread. **Escape** puts it aside; **Cancel** discards it. If you use **Send** and the post fails, the draft remains and the button keeps keyboard focus.
- **Copying discussion notifications**: Use **Copy comment** on a discussion notification to copy that comment’s complete Markdown, including any text beyond the preview.
- **One tab with Orbit Board**: Team activity shares its tab with Orbit Board; the two icons at the start of the toolbar switch between them, and opening either one reuses that tab. Moving the **Team activity** tab to another window or reloading Orbit Notify does not mark activity as seen.

The getting started tour points to the bell in the ribbon. To see why you cannot turn off task notifications yet, check the list of members still waiting for an update in **Settings**.

## Build and install

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-notify/install.sh "/path/to/your vault"
```

Full documentation: [Collaboration Workflows Guide](../../docs/human/en-US/orbit-collab/collaboration-workflows.md) and [CONTRACT.md](../orbit-collab-core/CONTRACT.md).
