# Orbit Split View

English | [简体中文](README.zh-CN.md) · [Feature catalog](../../docs/human/en-US/orbit-collab/features.md) · [Navigation & Rich Content guide](../../docs/human/en-US/orbit-collab/navigation-and-content.md) · [Changelog](CHANGELOG.md)

Three-pane file explorer for desktop Obsidian (`1.14.0+`) built over [`Obsidian/orbit-core/split-explorer/`](../orbit-core/README.md). Separates pinned reference folders, a compact horizontally scrollable domain switcher, and the bottom Agent/tooling area, while working standalone in any vault.

## Key capabilities

- **Three panes & unified view**: Keeps global reference folders pinned on top, switches product/team areas via a 26 px scrollable icon strip in the middle pane, and isolates Agent folders at the bottom—with one-click switching to a unified single-tree view. A pane's fold button takes no room until the pointer nears the head's left edge.
- **Section changes**: In team vaults, changing a note’s section edits rules, not the note. An exact path rule overrides a legacy `workspace` value. When a member renames a page or folder or moves it within its section, a maintainer's device updates the rule on sync unless the same pull changed `.split-explorer`. Standalone vaults without maintainers still use the property. **To review** lists every waiting page in the pane's folders, even in the Agent section or a hidden file type.
- **Rules, quick filters & hidden files**: Classifies folders declaratively via settings or `.split-explorer` rules, offers one-click toggles for **Pending review**, **`日志/`**, and **`Agent 文档/`**, and optionally displays dot-prefixed hidden files.
- **Safe drag-and-drop & history undo**: Moves files and folders through Obsidian's link-updating rename API, triggers lifecycle archive impact checks, supports multi-select batch operations, and records per-device JSONL move history with multi-step undo.
- **Team & plugin integration**: Enforces Orbit Identity folder permissions, shows pending-review badges with O(1) incremental updates, integrates with Orbit Projects folder bindings, and works cleanly with Iconic and Git indicators.

## Sharing through Git

Team classification rules in `.split-explorer` and shared plugin settings sync across devices through Orbit Sync, while per-device pane heights, fold states, and local history stay on each device.

Other plugins can tell whether Split View is active in either layout and which section a note would inherit without its own **workspace** setting.

## Build and install

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/split-explorer/install.sh "/path/to/your vault"
```

Full documentation: [Navigation & Rich Content Guide](../../docs/human/en-US/orbit-collab/navigation-and-content.md).
