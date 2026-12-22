# Orbit Board

English | [简体中文](README.zh-CN.md) · [Feature catalog](../../docs/human/en-US/orbit-collab/features.md) · [Collaboration Workflows guide](../../docs/human/en-US/orbit-collab/collaboration-workflows.md) · [Protocol](../orbit-collab-core/CONTRACT.md) · [Changelog](CHANGELOG.md)

Multi-view team task workspace, embedded task/decision detail pane, review queue, mention triage, and team Message Board for **Orbit in Obsidian Team** (`0.1.0-dev.20`).

## Key capabilities

- **Six Board tabs with 1:1 Notify parity (`OC-37 B`, `OC-38 B`)**: **Related to me**, **Tasks**, **Decisions**, **Reviews**, **Mentions**, and **Message board**—with **Related to me** counts kept in strict 1:1 equality with Orbit Notify.
- If someone else converts a mention first, **Ctrl+Enter** (**Cmd+Enter** on Mac) leaves your draft open. If you choose **Open the created task**, use **Undo** within ten seconds to recover your text. If you have opened **Convert to task** again, **Undo** puts the text into that dialog; if it already holds other text, **Undo** stays until you have finished there.
- **Project** accepts an existing name when you leave the field. For a new name, press **Enter** to confirm or **Escape** to cancel. The task editor keeps the text and waits for your choice before saving. A subtask title, label or custom interval that you are still typing is saved with the task; you need not press **Enter** first.
- If **History** cannot load in a task’s details, select **Retry**. Technical errors go to diagnostics instead of appearing in the task.
- **Four task layouts**: Switch between **List**, **Table** (configurable sortable columns), **Kanban Board** (drag-and-drop workflow lanes), and **Whiteboard** (2D spatial layout with dependency edges and native `.canvas` export). When saving a drag or **Tidy layout**, even on retry, Board keeps any cards a teammate has since moved in their new positions.
- **Tasks in members' notes & embedded detail views (`OC-39`)**: A new task is a block in the task note of its first assignee (`任务与待办.md`), a whole-note task and a checkbox stay in their own note, and no second copy exists. Clicking any task or decision from Board or Orbit Notify opens the embedded Master-Detail pane directly inside Board rather than jumping to raw Markdown lines.
- **Assigning tasks**: Folder rules alone do not block assigning tasks or asking for edit access through another member's existing Orbit task note. After a sync, Identity checks the current note as it saves, so you need not wait for another scan. Task permissions still apply.
- **Editing the same task together**: When a teammate changes something else about a task while your change is being saved, both stay. If they changed the same field, Board keeps theirs and tells you. It does the same in lists, drags, details, dialogs and Notify's inbox.
- **Document tasks, relations & Message Board**: Supports opted-in whole-note tasks (`orbit_kind: document-task`), parent/subtask/prerequisite/related graphs with real-time cycle rejection, in-place expanding team notices with multi-sender/agent addressing, and device-local view choices (`orbit-board-view:<login>`) alongside maintainer team defaults.
- **One tab with Team activity**: Board and Orbit Notify's Team activity share one tab; the two icons at the start of the toolbar switch between them, and opening either one reuses that tab.

The getting started tour points to the Board button in the ribbon. Board asks Orbit Identity where to find each member’s task notes.

## Build and install

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-board/install.sh "/path/to/your vault"
```

Full documentation: [Collaboration Workflows Guide](../../docs/human/en-US/orbit-collab/collaboration-workflows.md) and [CONTRACT.md](../orbit-collab-core/CONTRACT.md).
