# Split Explorer development record

How Split Explorer came about and how it changed, newest first: what was asked, what was decided and why, what went wrong and what is still open. Release notes for users are in the [changelog](../CHANGELOG.md); the [test record](testing.md) lists what was checked for the current version.

## Process

- Split Explorer is developed on the long-lived `split-explorer` branch, apart from the branches of other tools. `main` receives it only through release pull requests, merged with a merge commit; the merge commit is tagged `split-explorer-v<version>`.
- A routine release raises only the last number, for example 0.0.1 → 0.0.2, and may happen often. Raising the middle number (0.x.0) is a periodic milestone that needs `yhyfhgs`'s explicit approval; 1.0.0 is never released on anyone's initiative.

## Versions

| Version | Date | Pull request | Tag | Summary |
|---|---|---|---|---|
| 0.0.1 | Unreleased | — | — | First version |

## 0.0.1 — unreleased

### Request

On 2026-10-17 `yhyfhgs` asked for an Obsidian plugin that separates the file explorer into two lists, one for Agent and one for Human, as the upper and lower parts of the sidebar, preferably without creating Agent and Human folders inside existing folders, which would make the structure deeper. The request came with a screenshot of a personal vault: numbered top-level folders, several of them with Iconic icons.

### Decisions

- **Two copies of Obsidian's explorer, not a new tree.** Each section is an instance of Obsidian's own file explorer view, so sorting, the filter box, drag and drop, renaming, context menus, keyboard navigation and other plugins' file menu items keep working. A tree drawn by the plugin would have had to reimplement all of that and would still differ in small ways.
- **Files is the Human section; the Agent section is a second view of the same class under its own type.** The plugin registers `split-explorer-agent` and builds it with the core explorer's own view constructor, changing only the type, title, icon and the tree id under which expanded folders are saved (`split-explorer-agent-unfold` instead of `file-explorer-unfold`, so the sections do not overwrite each other's folds). Turning the plugin off therefore returns Files to the complete list and leaves Obsidian's usual "Plugin no longer active" tab in place of the Agent section. Neither Obsidian 1.14.4's stylesheet nor the Things theme selects the explorer by view type, so both sections look the same.
- **Filtering wraps `getSortedFolderItems`.** Every folder row asks the view for its sorted children through this method, so wrapping it hides items from a section without touching the DOM or the explorer's virtual list. The explorer's own filter box then works on top of it. Four more methods are wrapped: `onFileOpen` and `revealActiveFile` (a section neither highlights nor expands the way to the other section's files), `revealInFolder` (same, for reveals) and `afterCreate` (see below). All five were checked in Obsidian 1.14.4's source; when any is missing the plugin stays off and shows a notice. Wrappers are uninstalled so that a wrapper added later by another plugin keeps working.
- **Which section: a note's property, then rules, then the folder; Human by default.** A property was chosen for notes because it travels with the note through moves made outside Obsidian (agents move files with shell commands and Git), because agents can write it when they create notes, and because Obsidian's metadata cache already indexes it. Folders and non-note files cannot carry properties, so they follow rules in `.gitignore` syntax, which both the maintainer and the agents already know; the last matching line wins as in `.gitignore`. The nearest level decides, so a note's property beats its folder's rule and a subfolder's rule beats its parent's. `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` start in Agent because they are agent instructions in every Orbit Labs repository. Keys and values ignore case, as Obsidian treats property names.
- **Folders appear where their contents are.** A section lists a folder when something inside it belongs there, so a project folder can appear in both sections with different contents. A folder with nothing to show (empty, or holding only files Files hides) stays in its own section, so it remains reachable. Folder masks are computed once per change and cached; 5,141 items take about 1 ms to classify.
- **Moves write as little as possible.** Moving a note sets the property, or removes it when the note's folder or rules already put it in the target section, so moving it back restores the original bytes. Moving a folder or other file adds an anchored line (`/path`, or `!/path` for Human) only when the other rules and the folder would not already put it there, and replaces earlier lines for the same path. Anchoring keeps a top-level folder's line from matching folders of the same name elsewhere. Rule lines follow renames made in Obsidian.
- **A moved or new note shows in its section at once.** Obsidian re-reads front matter shortly after a write, so a moved note is kept in its new section until the property is read back (at most ten seconds). These pending moves are keyed by the file object, which keeps its identity through a rename, and writes to one note run in order, so a quick move back cannot be overtaken by the first write.
- **Items created in a section stay there.** Without this, a note created with the Agent section's **New note** button would immediately appear in Human. The `afterCreate` wrapper gives the new note its property, or the new folder a rule, before the explorer sorts it, so a new folder's inline rename starts in the section it was created from. Templater 2.25 merges a folder template's front matter into the existing front matter, so the template still applies.
- **The split is on only while an Agent section is open.** Closing the Agent tab shows everything in Files again, so no file is ever unreachable. The section opens by itself only the first time the plugin runs on a device (a flag in Obsidian's local storage), so closing it is respected; **Show Agent section** brings it back above Files at about a third of the height.
- **Reveals go to the right section.** The core **Reveal file in navigation** command, breadcrumbs and folder bookmarks only know the first Files view. The plugin routes items that belong to Agent, and folders that appear only there, to the Agent section.
- **Iconic.** Iconic draws its icons into a single file explorer: the last one it finds. When Iconic is installed, the plugin asks Iconic's file icon manager to paint the Agent section too, watches the Agent section for new rows the way Iconic watches its own, and repaints when Iconic repaints, so changed icons appear in both. This touches three of Iconic's methods, is checked against Iconic 1.1.10, and does nothing when they are missing.
- **Desktop only, Obsidian 1.14 or newer.** The wrapped methods were checked against 1.14.4 only, and mobile sidebars do not split into stacked groups the way the desktop sidebar does.

### Problems found while testing

- Iconic sets up its explorer support only once the layout is ready, after Split Explorer has started, so at first the Agent section had no icons. A cheap check every two seconds now attaches as soon as Iconic's manager exists, which also covers Iconic being turned on later.
- A Files view that loaded before the plugin keeps calling the original `onFileOpen` from its event handler, so it kept an Agent file as its active item. Nothing showed, because the row was not in its list, but it was wrong state. `revealActiveFile` is now wrapped as well, and every file open calls `onFileOpen` again through the patch.
- The multi-select menu said "Move 1 items"; it now uses the singular.
- The rules box in the settings wrapped long paths; it now spans the full width with one rule per line in a monospace font.

### Open

- Folders renamed or moved outside Obsidian lose their rule line. Storing folder assignments with the folder itself, for example in a small file inside it, would survive such moves but adds a file to every assigned folder.
- Not yet tried on mobile, Windows or Linux, on Obsidian versions other than 1.14.4, or with explorer plugins other than Iconic.
- Possible settings: the Agent section below Files, and custom section names.
