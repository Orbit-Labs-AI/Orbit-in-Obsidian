# Orbit Sync

English | [简体中文](README.zh-CN.md) · [Feature catalog](../../docs/human/en-US/orbit-collab/features.md) · [Identity & Sync guide](../../docs/human/en-US/orbit-collab/identity-and-sync.md) · [Protocol](../orbit-collab-core/CONTRACT.md) · [Changelog](CHANGELOG.md)

Local-first automatic Git sync, three-way word/YAML/JSON merging, non-disruptive live editor patching, team settings distribution, and safety guardrails for **Orbit in Obsidian Team** (`0.1.0-dev.20`). Works standalone on any Git-backed Obsidian vault and adds team guards when paired with Orbit Identity.

Orbit Sync uses the vault’s Git repository, including reftable clones. It can push the first commit to an empty remote. If you clone another repository inside the vault, look for its folder under **Not synced** and sync it separately.

Let one person make the first push before everyone else clones the repository. If two clones have no common history, Sync keeps your notes here and explains how to copy them into a fresh clone. It does not recreate a removed upstream branch when you edit or restart.

## Key capabilities

- **Automated background Git cycles**: Replaces Obsidian Git polling with quiet commit, pull, merge, and push cycles plus a status-bar chip and popover (**Sync now**, **Pause/Resume**, recent activity).
- **Format-aware 3-way merging**: Pairs Markdown lines before merging words. Where a match is unclear, your text stays and a conflict card shows the other version. Orbit Sync reconciles canonical YAML properties, merges member task notes task by task and field by field, and merges JSON/JSONL records structurally without leaving raw `<<<<<<<` conflict markers in notes. Git changes files in turn with Obsidian's own writes, so an edit that meets a pull never puts old text back.
- **Conflict cards & undo-safe live patching**: Surfaces true text and binary conflicts as interactive resolution cards (Keep mine / Take theirs / Keep both) and applies incoming remote updates to open editors via non-history CodeMirror 6 transactions so `Cmd/Ctrl+Z` undo history stays intact. You can settle neighbouring passages in either order, even when restoring a deleted line. If a line repeats, the card checks its position and surrounding text. If cleanup fails after a choice is saved, repeat that choice to finish without inserting the passage twice.
- **Page permissions**: With edit rules enforced, Sync checks the committed page and its shared records. Comments, repeated properties and other forms that Orbit does not edit itself hold back nobody who may change the page. If Sync cannot check recent renames, or cannot tell who owns a restricted page, your edit stays on this device. A leftover record in a previous store layout cannot override the current permissions.
- **Review steps**: Under enforced folder rules, Sync recognizes an authorized request, a newly assigned reviewer's verdict and a correction to the review line. These steps do not grant permission to change the rest of the page.
- **Shared records**: Sync asks before it deletes a file of the store for the team, even a single one, and also when someone dragged the store to another folder. What Orbit itself removed goes out without a question: a settled conflict, a restored discussion or vote, a replaced publication, an old notice.
- When you quit Obsidian, Sync saves pending tab changes for the current account. This local save shares a 3-second limit with other pending saves and does not force a push.
- **Team configuration & protected paths**: Distributes maintainer-managed plugin settings (`Tools/obsidian/sync.json`), sidebar defaults (`layout.json`), protected paths (`protection.json`), edit rules (`access.json`), and repository root/nested `.gitattributes` (`OC-34 B`, maintainer-only; non-maintainer edits are safely backed up to `.git/orbit-sync/kept/`). A rules file that cannot be read opens nothing: the last readable version stays in force. A new device that cannot verify the maintainers, for example a shallow clone, follows the committed rules as far as they restrict, syncs every other note and says what to do.
- **Plugin updates**: If an update cannot start, the device goes back to the last working build. If Orbit Sync cannot read or save the local version record, settings and plugins wait while notes continue to sync. The restart warning clears when a slow plugin finishes loading or accepts a settings change.
- **Safety guardrails**: Automatically keeps `私有/` and plugin caches local-only via managed `.gitignore`, pauses on mass deletions, halts pulls on case/Unicode filename collisions (`OC-33 A`) until a maintainer resolves them, holds unauthorized edits locally without discarding work, and stands still while Orbit archives, deletes or moves many files, so the team receives the whole change at once. Sync never commits the collaboration store’s temporary files, even without a `*.tmp` ignore rule. A commit holds exactly the bytes that were checked; what you save or stage with Git at the same moment waits for the next sync. An interrupted pull is finished by the next sync, and a file that another program keeps open waits without holding up the rest.

Obsidian starts with this device's tabs. To switch to newer tabs from another device on your account, choose **Open those tabs** in the sync status panel.

Orbit Projects can ask which Git program you set on this device. The getting started guide can check whether a plugin update is waiting.

If `device.json` cannot be read at startup, sync is off and Orbit Sync tries again by itself. If the file is damaged, choose in the settings whether this device syncs; the damaged file is kept. A held change keeps its original time after a restart. Discard stops on a later save, and **Ask to edit** reports failed requests. The optional Git hook protects the folder name itself and its contents and names any spelling it cannot safely compare.

## Build and install

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-sync/install.sh "/path/to/your vault"
```

**Applying updates**: Team settings preserve local fields, including changes saved during an update. Reloads wait for input and drafts in all windows. A notice that lets you reopen or copy an unsent comment holds back Orbit Comments, not unrelated plugins. Orbit Sync reloads last. **Apply team settings now** retries failed starts. A refused new plugin file stays in `.git/orbit-sync/kept/`, outside the plugin folder; a plugin that was already in use stays where it is.

**Shared settings**: Different fields in the same group merge, including entries with dots in their names. Removing a shared entry leaves private settings alone. If a plugin repeatedly changes one value back, Orbit Sync names that key and keeps it local. Startup and full sync also check themes and snippets after a manual or interrupted pull. If a pull changes the shared settings file or `.gitignore` during a save, Orbit Sync leaves the newer file intact and asks you to try again.

Full documentation: [Identity & Sync Guide](../../docs/human/en-US/orbit-collab/identity-and-sync.md) and [CONTRACT.md](../orbit-collab-core/CONTRACT.md).
