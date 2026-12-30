# What works where

English | [简体中文](platforms.zh-CN.md) | [Reference index](README.md)

Generated from the `platforms` and `platformsZh` fields in `src/modules/*/features.ts` and bilingual platform sentences in contracts. Features whose row omits `platforms` are counted as not stated and are never claimed to work.

## Summary by module

| Module | Features | All platforms | Differences | Not stated |
| --- | ---: | ---: | ---: | ---: |
| [`access`](access.md) | 34 | 28 | 6 | 0 |
| [`activity`](activity.md) | 12 | 11 | 1 | 0 |
| [`agent`](agent.md) | 17 | 15 | 2 | 0 |
| [`alphaino`](alphaino.md) | 14 | 12 | 2 | 0 |
| [`anchor`](anchor.md) | 12 | 11 | 1 | 0 |
| [`auth`](auth.md) | 13 | 11 | 2 | 0 |
| [`board`](board.md) | 41 | 36 | 5 | 0 |
| [`calendar`](calendar.md) | 13 | 11 | 2 | 0 |
| [`card`](card.md) | 24 | 12 | 12 | 0 |
| [`cite`](cite.md) | 17 | 16 | 1 | 0 |
| [`comment`](comment.md) | 26 | 23 | 3 | 0 |
| [`component`](component.md) | 10 | 10 | 0 | 0 |
| [`compose`](compose.md) | 13 | 10 | 3 | 0 |
| [`config`](config.md) | 16 | 14 | 2 | 0 |
| [`context`](context.md) | 4 | 4 | 0 | 0 |
| [`decision`](decision.md) | 37 | 37 | 0 | 0 |
| [`delivery`](delivery.md) | 7 | 7 | 0 | 0 |
| [`detail`](detail.md) | 13 | 11 | 2 | 0 |
| [`diagram`](diagram.md) | 17 | 13 | 4 | 0 |
| [`docmodel`](docmodel.md) | 13 | 13 | 0 | 0 |
| [`document`](document.md) | 10 | 9 | 1 | 0 |
| [`editor`](editor.md) | 10 | 8 | 2 | 0 |
| [`embed`](embed.md) | 11 | 9 | 2 | 0 |
| `events` | 2 | 2 | 0 | 0 |
| [`export`](export.md) | 17 | 7 | 10 | 0 |
| [`flow`](flow.md) | 6 | 6 | 0 | 0 |
| [`flow-gate`](flow-gate.md) | 1 | 1 | 0 | 0 |
| [`forge`](forge.md) | 38 | 34 | 4 | 0 |
| [`genui`](genui.md) | 9 | 9 | 0 | 0 |
| [`git`](git.md) | 27 | 0 | 27 | 0 |
| [`graph`](graph.md) | 15 | 13 | 2 | 0 |
| [`guard`](guard.md) | 18 | 8 | 10 | 0 |
| [`history`](history.md) | 8 | 7 | 1 | 0 |
| `host` | 7 | 3 | 4 | 0 |
| [`identity`](identity.md) | 20 | 19 | 1 | 0 |
| [`inbox`](inbox.md) | 33 | 33 | 0 | 0 |
| `jobs` | 4 | 3 | 1 | 0 |
| [`layout`](layout.md) | 8 | 4 | 4 | 0 |
| [`lifecycle`](lifecycle.md) | 11 | 10 | 1 | 0 |
| [`lint`](lint.md) | 10 | 10 | 0 | 0 |
| [`logs`](logs.md) | 6 | 5 | 1 | 0 |
| [`memory`](memory.md) | 15 | 15 | 0 | 0 |
| [`mention`](mention.md) | 17 | 16 | 1 | 0 |
| [`message`](message.md) | 21 | 21 | 0 | 0 |
| [`metrics`](metrics.md) | 42 | 39 | 3 | 0 |
| [`model`](model.md) | 10 | 8 | 2 | 0 |
| [`notify`](notify.md) | 20 | 14 | 6 | 0 |
| [`obsidian-sync`](obsidian-sync.md) | 4 | 4 | 0 | 0 |
| [`ops`](ops.md) | 9 | 9 | 0 | 0 |
| [`project`](project.md) | 12 | 11 | 1 | 0 |
| [`property`](property.md) | 12 | 11 | 1 | 0 |
| [`review`](review.md) | 28 | 26 | 2 | 0 |
| [`runtime`](runtime.md) | 9 | 9 | 0 | 0 |
| [`search`](search.md) | 22 | 16 | 6 | 0 |
| [`split`](split.md) | 26 | 22 | 4 | 0 |
| [`store`](store.md) | 35 | 35 | 0 | 0 |
| [`sync`](sync.md) | 32 | 21 | 11 | 0 |
| [`system`](system.md) | 31 | 12 | 19 | 0 |
| [`task`](task.md) | 52 | 51 | 1 | 0 |
| [`telemetry`](telemetry.md) | 3 | 2 | 1 | 0 |
| [`template`](template.md) | 13 | 13 | 0 | 0 |
| [`tool`](tool.md) | 6 | 5 | 1 | 0 |
| [`transfer`](transfer.md) | 13 | 4 | 9 | 0 |
| [`ui`](ui.md) | 18 | 17 | 1 | 0 |
| Total | 1074 | 886 | 188 | 0 |

## Differences by module

### Permissions (`access`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `access.commit-exceptions` | Allow narrowly permitted writes on restricted notes | Tablet, Phone | Not available | holding unauthorized edits belongs to Git on a computer; a phone receives the result through Obsidian Sync |
| `access.commit-hold` | Hold unauthorized edits locally until permitted | Tablet, Phone | Not available | held changes belong to Git on a computer; a phone receives the result through Obsidian Sync |
| `access.crossings` | Audit historical commits that crossed edit rules | Tablet, Phone | Not available | historical commits are read from Git on a computer |
| `access.explorer-hints` | Show folder owner tooltips and check rules in explorer | Tablet, Phone | Another way | open the folder menu for Owners and permissions; a touch screen has no hover tooltip |
| `access.history` | Inspect note and folder edit sessions | Tablet, Phone | Another way | open Note history or Activity; Git edit sessions are grouped on a computer |
| `access.wait-together` | Hold both ends of a restricted rename together | Tablet, Phone | Not available | held changes belong to Git on a computer; a phone receives the result through Obsidian Sync |

### Activity (`activity`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `activity.history-catchup` | Reconstruct recent activity read-only from Git | Tablet, Phone | Another way | phones and tablets have no Git, so the page shows what this device has noted itself |

### Agents (`agent`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `agent.programs` | Let other agent programs work in Orbit | Tablet, Phone | Another way | shows programs on your computer and asks them through delivery; no external program runs on a phone or tablet |
| `agent.swarm` | Split a request among several agents with Swarm | Tablet, Phone | Another way | runs AlphainO subtasks here or asks your computer through delivery; external-program subtasks run on a computer |

### AlphainO (`alphaino`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `alphaino.attach` | Give files, pictures or passages to a chat | Phone | Another way | the button opens the phone's own choice of photos and files |
| `alphaino.kept-passage` | Keep the passage marked while asking | Phone | Another way | the passage stands in words above the field, because the drawer covers the note |

### Anchors (`anchor`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `anchor.follow-versions` | Follow the passage through the edit history | Tablet, Phone | Another way | through Obsidian Sync, File recovery and the versions that Orbit keeps, because a phone or tablet has no Git |

### Accounts (`auth`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `auth.github-auto` | Auto-connect GitHub when opening the view | Tablet, Phone | Another way | enter an access token instead of using desktop sign-in programs. |
| `auth.github-connect` | Connect a GitHub account | Tablet, Phone | Another way | enter an access token instead of using desktop sign-in programs. |

### Board (`board`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `board.belongs` | Find tasks by project and note | Tablet, Phone | Another way | below 860 px the projects and notes open over the list from a button |
| `board.in-place` | Change it where it stands | Phone | Another way | a held row offers the changes in its menu, and the open task holds them all |
| `board.keyboard` | Keyboard and screen reader | Tablet, Phone | Another way | every key action has its line in the row menu; with a keyboard the same keys work |
| `board.layout-table` | Table | Phone | Another way | below 510 px the list takes the place of the table |
| `board.swimlanes` | Swimlanes | Phone | Another way | below 510 px the bands stand as headings inside the one open column |

### Calendar and reminders (`calendar`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `calendar.dialog` | My reminders: status-bar bell and command | Tablet, Phone | Another way | use the My reminders command; phones have no status bar |
| `calendar.file` | Save the calendar as an .ics file | Tablet, Phone | Another way | the file is put into the vault and shared from there |

### Link cards (`card`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `card.agent` | Control link cards from an agent | Tablet, Phone | Another way | an agent marks the cards for renewal, and the person taps each one |
| `card.github` | GitHub link cards | Tablet, Phone | Another way | it loads after a tap on the card |
| `card.github-private` | Private GitHub repository link cards | Tablet, Phone | Not available | Orbit signs in to GitHub on a computer only; the card says so and opens the page |
| `card.load-policy` | Lazy link card loading with concurrency and timeout | Tablet, Phone | Another way | a card that is not kept waits for a tap, because redirects cannot be checked there |
| `card.menu` | Link card menu and switch commands | Tablet, Phone | Another way | hold the card or press its button; the menu comes from below on a phone |
| `card.refresh` | Refresh link cards in the active note | Tablet, Phone | Another way | the cards are marked, and a tap renews each one |
| `card.safe-fetch` | Block link card fetches to private addresses | Tablet, Phone | Another way | addresses cannot be checked there, so nothing is loaded without a tap on that card |
| `card.web` | Web page link cards | Tablet, Phone | Another way | it loads after a tap on the card, and its picture after another |
| `card.width` | Resize link cards and save width in Markdown | Phone | Another way | Wider and Narrower under Width in the menu, since a card fills the width of a phone |
| `card.x-article` | X articles, community notes and uncropped media | Tablet, Phone | Another way | each picture loads after a tap |
| `card.x-fetch` | Fetch X posts without signing in | Tablet, Phone | Another way | one tap makes one request, so the text-only way needs a second tap |
| `card.x-post` | X post link cards | Tablet, Phone | Another way | the post loads after a tap, and each picture after another |

### Citations (`cite`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `cite.zotero` | Search Zotero on this computer | Tablet, Phone | Another way | Search a Zotero export in the vault or use references already kept. |

### Comments (`comment`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `comment.exact-selection` | Select exactly the passage | Tablet, Phone | Another way | touch selection handles in Reading view and the editor |
| `comment.margin` | Comments beside the text | Phone | Another way | a press on the marked words or on the small mark beside them opens the thread as a sheet, and the right drawer lists all threads of the note |
| `comment.write` | Comment on a passage, note or item | Tablet, Phone | Another way | long-press words and tap Comment near the lower edge, clear of the selection menu; the shortcuts need a hardware keyboard. On a phone the block name opens the menu for changing the selection |

### Block reuse (`compose`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `compose.choose` | Choose where it goes | Tablet, Phone | Another way | chosen on a sheet that stands above the keyboard; no dragging |
| `compose.drag` | Drag blocks between two notes | Phone | Another way | Move to another note in the menu of the selection |
| `compose.drag` | Drag blocks between two notes | Tablet | Another way | Move to another note in the menu of the selection |
| `compose.move` | Move blocks to another note | Tablet, Phone | Another way | chosen on a sheet that stands above the keyboard; no dragging |

### Settings (`config`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `config.device-sync-choice` | Persist device-local sync choice safely | Tablet, Phone | Another way | keep the device choice locally and use Obsidian Sync rather than running Git here |
| `config.obsidian-shared` | Share team Obsidian app settings and themes | Tablet, Phone | Another way | Obsidian Sync carries the app settings supported by this device; Git verification runs on a computer |

### Details (`detail`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `detail.beside` | Two items side by side | Phone | Another way | it opens in place, with the way back |
| `detail.beside` | Two items side by side | Tablet | Another way | below 1,040 px it opens in place, with the way back |
| `detail.side` | Hold details at the side | Phone | Another way | the sidebar is the drawer of Obsidian |

### Diagrams (`diagram`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `diagram.buttons` | Press a diagram to see it large, copy it on hover | Tablet, Phone | Another way | a tap shows the diagram large, where copy and save stand |
| `diagram.copy-any-image` | Copy non-PNG images by rasterizing to PNG | Tablet, Phone | Another way | converts from the file menu and writes PNG through the browser clipboard API where the mobile WebView allows image writes |
| `diagram.copy-image` | Copy a diagram as a PNG image | Tablet, Phone | Another way | writes PNG through the browser clipboard API instead of Electron's native clipboard, where the mobile WebView allows image writes |
| `diagram.full-view` | Full-size diagram viewer dialog | Tablet, Phone | Another way | pan with one finger and zoom with two-finger pinch or the persistent bottom control row |

### Notes and files (`document`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `document.pulled-renames` | Recognize renames arriving from sync pulls | Tablet, Phone | Not available | pulled renames are read from Git on a computer; a phone receives the moved file through Obsidian Sync |

### Editor (`editor`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `editor.paste-in-field` | Paste pictures and web text into a field | Tablet, Phone | Another way | paste from the system menu or insert a picture from the mobile toolbar; file drag-and-drop works only where the system supports it |
| `editor.submit-keys` | Keys to send and to leave | Tablet, Phone | Another way | tap Send, Ask and panel buttons directly; with a hardware keyboard Mod+Enter, Escape, Tab and the Focus note panel command work, while F6 is desktop-only |

### Embedded items (`embed`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `embed.act` | Act on an item in the text | Tablet, Phone | Another way | hold the link for its menu, which is a sheet from below on a phone |
| `embed.form` | Change how an item is shown | Tablet, Phone | Another way | hold the item for its menu, which is a sheet from below on a phone |

### Export (`export`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `export.markdown` | Export to Markdown | Tablet, Phone | Another way | one archive in the vault instead of a folder on the computer |
| `export.pdf-batch` | Batch export notes to PDF | Tablet, Phone | Not available | Obsidian's mobile PDF call exports one note at a time; use Word for several notes |
| `export.pdf-dialog` | PDF export dialog with live preview | Tablet, Phone | Another way | previews the laid-out HTML page for Obsidian 1.16+ native PDF export without page ranges; older Obsidian keeps Word |
| `export.pdf-engine` | Print PDFs with live Obsidian styling | Tablet, Phone | Another way | hands Orbit's laid-out HTML page to Obsidian 1.16+ native printToPdf without a desktop print window |
| `export.pdf-header` | PDF headers and footers | Tablet, Phone | Not available | Obsidian's mobile native PDF export does not support CSS page headers or footers |
| `export.pdf-links` | PDF bookmarks and internal links | Tablet, Phone | Another way | keeps internal links and vault-name warnings on Obsidian 1.16+, without PDF outline bookmarks |
| `export.pdf-paper` | PDF paper size, layout and page breaks | Tablet, Phone | Another way | uses Obsidian 1.16+ native paper presets (A3, A4, A5, Letter, Legal, Tabloid), orientation, margins, scale, theme and page breaks without custom or single-page sizes |
| `export.pdf-quick` | Quick PDF export and script API | Tablet, Phone | Another way | open the export dialog on mobile to send the note to Obsidian's PDF sheet |
| `export.pdf-replace` | Replace built-in PDF export and remember options | Tablet, Phone | Another way | replaces Obsidian's built-in mobile PDF export on Obsidian 1.16 or newer and remembers options on device |
| `export.word` | Export to Word | Tablet, Phone | Another way | save Word files in the vault instead of a desktop folder |

### GitHub (`forge`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `forge.keyboard` | Keyboard shortcuts for the GitHub view | Tablet, Phone | Another way | use the matching on-screen controls or connect a keyboard. |
| `forge.publish-pr` | Publish a note as a pull request | Tablet, Phone | Another way | include up to 10 MB of pictures on mobile instead of 50 MB. |
| `forge.remote-head` | Probe remote GitHub branch head before fetch | Tablet, Phone | Not available | Git fetch runs on computers only. |
| `forge.settings` | GitHub connection, Enterprise host and folder binding settings | Tablet, Phone | Another way | connect with an access token instead of the GitHub CLI or Git. |

### Git (`git`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `git.ask-github` | Probe GitHub before fetching | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.auto-cycle` | Automatic Git commit, pull and push | Tablet, Phone | Another way | Use Obsidian Sync or a shared folder to send changes to your computer. Check for its backup receipt here. |
| `git.busy-files` | Defer pulled files locked by other apps | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.check-interval` | Adaptive and configurable Git check interval | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.commit-message` | Descriptive Git commit titles | Tablet, Phone | Another way | Use Obsidian Sync or a shared folder to send changes to your computer. Check for its backup receipt here. |
| `git.fast-records` | Fast-track record pushes over Git | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.first-push` | Safe first push on an empty repository | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.fixed-branch` | Pin synced Git branch and upstream | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.gitignore-block` | Manage Orbit block in .gitignore | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.half-moves` | Preserve old path when new name cannot sync | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.idle-cost` | Avoid redundant Git scans while idle | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.interrupted-pull` | Finish an interrupted Git pull | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.letter-case-rename` | Propagate case-only file and folder renames | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.linked-folder` | Leave symlinked folders untouched | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.live-backup` | Live backup with Git | Tablet, Phone | Another way | Use Obsidian Sync or a shared folder to send changes to your computer. Check for its backup receipt here. |
| `git.name-clash` | Stop pull on case-colliding file names | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.obsidian-git-handover` | Pause and restore Obsidian Git timers | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.own-repository` | Isolate vault Git calls from terminal environment | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.program` | Locate the local Git executable | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.quiet-state` | Batch low-priority internal files into commits | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.renames-known` | Commit known note renames before edits | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.repository-forms` | Support Git worktrees, reftables and empty clones | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.safe-stops` | Stop safely when the Git repository needs attention | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.saved-states` | Browse Git backup versions | Tablet, Phone | Another way | Open Note history for versions kept on this device. Git versions are on your computer. |
| `git.set-aside-copies` | Save kept copy for untracked files on pull | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.stale-lock` | Remove stale Git index locks | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |
| `git.worktrees` | Browse Git worktrees | Tablet, Phone | Not available | Use Git on a computer. Phones and tablets cannot start Git. |

### Relations (`graph`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `graph.connect-by-line` | Draw a line to relate | Phone | Another way | at a chosen task, Wait for… opens a list of tasks to choose from; there is no room to draw a line |
| `graph.map` | Dependency graph | Phone | Another way | upright, each task below its step heading, with paired details such as day and person or project and source below the title; across, the map itself |

### Protection (`guard`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `guard.found-team` | Set up a team workspace | Tablet, Phone | Not available | Setting up a team workspace needs a computer with Git. |
| `guard.git-attributes` | Protect Git attributes and binary files | Tablet, Phone | Not available | .gitattributes and Git binary-filter checks run only on a computer with Git. |
| `guard.git-hook` | Pre-commit Git hook for protected paths | Tablet, Phone | Not available | Git pre-commit hooks run only on a computer with Git. |
| `guard.hold-unverified-config` | Hold unverified team settings and builds | Tablet, Phone | Another way | Orbit's own team settings use signed Orbit records on every device; Git-synced .obsidian settings and builds are held only on computers with Git. |
| `guard.install-personal-preflight` | Preflight check for existing personal vaults | Tablet, Phone | Not available | Command-line installers run on macOS, Windows and Linux; Obsidian on phone and tablet checks the vault at startup. |
| `guard.install-team-vault` | Protect managed team vaults during installation | Tablet, Phone | Not available | Command-line installers run on macOS, Windows and Linux; install on phone and tablet through Obsidian's plugin folder or Obsidian Sync. |
| `guard.maintainer-signatures` | Verify maintainer SSH signatures and pin keys | Tablet, Phone | Not available | SSH commit signing and Git signature verification run only on a computer with Git; phone and tablet verify maintainer acts through signed device keys. |
| `guard.private-folder` | Keep private folders out of sync and records | Tablet, Phone | Another way | Folder isolation still applies, but Git team workspaces require a computer for private writes so Orbit can verify the folder is excluded, untracked and absent from the complete Git history. |
| `guard.private-sort` | Auto-move Git-ignored files into private folder | Tablet, Phone | Not available | Automatic sorting of Git-ignored files runs only on a computer with Git. |
| `guard.unapproved-plugins` | Block unapproved team plugins from loading | Tablet, Phone | Not available | Git-synced plugin builds are checked only on computers with Git; Obsidian Mobile installs plugins directly through Obsidian. |

### History (`history`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `history.git-source` | Read note versions from Git | Tablet, Phone | Not available | Phones and tablets have no Git. See the versions in Git on a computer. |

### Host adapter (`host`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `host.atomic-write` | Serialize and atomically replace files | Tablet, Phone | Another way | Orbit keeps a local recovery copy until the next start. |
| `host.atomic-write` | Serialize and atomically replace files | Windows | Another way | Orbit keeps a local recovery copy until the next start. |
| `host.cli-request` | Send a request from the command line | Tablet, Phone | Not available | The Obsidian command line needs a computer; use the same actions in Orbit. |
| `host.safe-fetch` | Check public web addresses | Tablet, Phone | Another way | Tap for a preview; this device cannot verify every redirect. |
| `host.unknown-outcome` | Warn before retrying an unknown write | Tablet, Phone | Not available | The Obsidian command line needs a computer; use the same actions in Orbit. |

### Identity (`identity`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `identity.status` | Identity in the status bar | Tablet, Phone | Another way | open the identity page from settings; Obsidian shows a status bar only on a computer |

### Scheduler (`jobs`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `jobs.git-budget` | Limit concurrent Git jobs | Tablet, Phone | Not available | Git child processes run only on desktop; mobile vaults sync via Obsidian Sync or shared folders |

### Window layout (`layout`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `layout.sidebar-defaults` | Default right sidebar tabs and deduplication | Tablet, Phone | Another way | Orbit does not add default right-sidebar tabs on a phone or tablet; open Orbit's tabs yourself |
| `layout.status-bar` | Status bar items and ordering | Tablet, Phone | Not available | Obsidian shows Orbit's status bar items only on a computer |
| `layout.team-sidebars` | Team recommended sidebar layout | Tablet, Phone | Not available | team sidebar layouts change the desktop window and apply only on a computer |
| `layout.text-width` | Text width slider, commands, and per-note override | Tablet, Phone | Another way | change the width from the command palette or settings instead of the status bar slider |

### Archive and delete (`lifecycle`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `lifecycle.restore` | Restore a note with what went with it | Tablet, Phone | Another way | For files over 20 MB, recovery depends on the selected Obsidian trash setting. |

### Logs and state (`logs`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `logs.report` | Copy a report | Tablet, Phone | Another way | the options open in a sheet from below, and the text can be selected if the clipboard is not available |

### Mention (`mention`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `mention.ask-here` | Ask in a note | Tablet, Phone | Another way | tap Ask beside the waiting name or open the ask box as a sheet from the menu; on a tablet with a keyboard Mod+Enter works too |

### Statistics (`metrics`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `metrics.commits` | Count note commits and active days | Tablet, Phone | Another way | a computer of the same person reads Git and the numbers arrive with the other records |
| `metrics.git-word-delta` | Count visible word changes from Git history | Tablet, Phone | Another way | a computer of the same person reads Git and the numbers arrive with the other records |
| `metrics.incremental` | Incremental statistics cache and rule invalidation | Tablet, Phone | Another way | counts what changes here; what comes from Git is counted by a computer of the same person |

### Models (`model`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `model.own-server` | Use a model server of my own | Tablet, Phone | Not available | running a local model server needs a computer; choose a supported web provider instead |
| `model.search-models` | Choose the models for search | Tablet, Phone | Not available | semantic search and ranking models require a computer; keyword search remains available |

### Notifications (`notify`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `notify.banner-preview` | Control lock-screen preview privacy on alerts | Tablet, Phone | Another way | phones and tablets show no banners for Obsidian, so Orbit says it inside Obsidian when the person comes back |
| `notify.banner-test` | Send test system notification and confirm visibility | Linux | Another way | there is no common page of settings to open, so Orbit names the steps |
| `notify.banner-test` | Send test system notification and confirm visibility | Tablet, Phone | Not available | phones and tablets show no banners for Obsidian; the settings say so and where Orbit tells it instead |
| `notify.enable-native` | Request system notification permission | Tablet, Phone | Not available | phones and tablets show no banners for Obsidian |
| `notify.native-open-focus` | Focus window and verify identity on notification click | Tablet, Phone | Another way | a press on the message inside Obsidian opens the item |
| `notify.retry-native` | Explain failed alerts and retry after permission recovery | Tablet, Phone | Not available | phones and tablets show no banners for Obsidian, so none can fail |
| `notify.system-banners` | Send grouped native system notifications | Tablet, Phone | Another way | phones and tablets show no banners for Obsidian, so Orbit says it inside Obsidian when the person comes back |

### Projects (`project`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `project.legacy-records` | Carry over projects named in old files, tasks and notes | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |

### Properties (`property`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `property.normalize-all` | Preview and batch tidy note properties | Tablet, Phone | Another way | a batch that Obsidian ends in the background stops and goes on by a press |

### Reviews (`review`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `review.explorer-list` | In-pane review list with badge count | Phone | Another way | the Inbox lists the same notes |
| `review.trajectory` | Inspect versions, comments and verdicts on one timeline | Tablet, Phone | Another way | versions from Obsidian Sync and kept copies, because phones and tablets have no Git |

### Search (`search`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `search.files` | Search the words in attachments | Linux | Another way | found by name, and picture and scanned-page words are not read locally on Linux; macOS and Windows computers read them on the computer |
| `search.files` | Search the words in attachments | Tablet, Phone | Another way | phones and tablets search attachment names only and do not recognize text in pictures or scans. A separate request for excerpts can read one PDF with embedded text, Word document (.docx), Canvas or text file up to 20 MB. |
| `search.files` | Search the words in attachments | Windows | Another way | Windows OCR reads words only in language packs installed for Windows text recognition and WebP or HEIC pictures also need their Windows codecs; anything it cannot read is found by name and search says so |
| `search.keep-up` | Search keeps up with changes | Tablet, Phone | Another way | it reads when somebody searches, not at the start, and lets go two minutes later |
| `search.magnifier` | The magnifier opens Orbit's search | Phone | Another way | the search stands in the left drawer, without a hotkey |
| `search.meaning` | Find by meaning | Tablet, Phone | Not available | vectors take more memory than a phone gives; words, names and pinyin are searched there |
| `search.open-place` | Open at the place | Tablet, Phone | Another way | there is no second window, so a new tab opens |
| `search.rerank` | Let a model put the finds in order | Tablet, Phone | Not available | ordering finds with a model server of your own needs a computer |

### Split view (`split`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `split.drag-drop` | Cross-pane drag-and-drop with link updates and crash recovery | Tablet, Phone | Another way | hold an item, then choose Move to a folder…; with a mouse on a tablet it is dragged |
| `split.hidden-items` | Show hidden items and the records folder | Tablet, Phone | Not available | hidden dot-items are listed only in Obsidian on a computer |
| `split.keyboard-resize` | Keyboard pane resizing and overlay focus handling | Tablet, Phone | Another way | drag a pane divider with a finger; on a device with a keyboard the arrow keys resize it |
| `split.paste-and-import` | Check clipboard paste, file copy, and external file import | Phone | Another way | on a phone, files cannot be dragged into the list; put them into the vault folder with the Files app |

### Sync and backup (`sync`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `sync.control-commands` | Sync now, pause and resume controls | Tablet, Phone | Another way | use Obsidian Sync copies and shared records |
| `sync.damaged-device-choice` | Stay off and prompt when device sync settings break | Tablet, Phone | Another way | use Obsidian Sync copies and shared records |
| `sync.emptied-files` | Hold unexpectedly emptied notes for review | Tablet, Phone | Another way | use Obsidian Sync copies and shared records |
| `sync.exact-commit` | Commit exactly what protection checked | Tablet, Phone | Another way | use Obsidian Sync copies and shared records |
| `sync.holds` | Hold sync during large compound operations | Tablet, Phone | Another way | use Obsidian Sync copies and shared records |
| `sync.long-pause-reminder` | Remind when sync stays paused over a day | Tablet, Phone | Another way | use Obsidian Sync copies and shared records |
| `sync.offline-retry` | Retry offline sync with backoff | Tablet, Phone | Another way | use Obsidian Sync copies and shared records |
| `sync.second-window-lock` | Coordinate multiple Obsidian windows with a vault lock | Tablet, Phone | Another way | use Obsidian Sync copies and shared records |
| `sync.settled-check` | Verify sync is settled before major actions | Tablet, Phone | Another way | use Obsidian Sync copies and shared records |
| `sync.skipped-files` | List skipped files with reasons | Tablet, Phone | Another way | use Obsidian Sync copies and shared records |
| `sync.wake` | Sync immediately on focus, reconnect or wake | Tablet, Phone | Another way | use Obsidian Sync copies and shared records |

### Diagnostics and maintenance (`system`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `system.build-rollback` | Restore the last working build after startup failure | Tablet, Phone | Not available | restoring a failed build replaces plugin files on a computer; on a phone or tablet update Orbit in Obsidian |
| `system.bundle-build` | Single-plugin bundle build and version checks | Tablet, Phone | Not available | building the bundle runs on a computer with Node |
| `system.clean-shared` | Clean up obsolete shared files in one commit | Tablet, Phone | Not available | cleaning up shared files by a maintainer is kept on a computer |
| `system.health-indicator` | Status bar health indicator and problem list | Tablet, Phone | Another way | the same problems open from Settings > Maintenance; Obsidian shows a status bar only on a computer |
| `system.install-dev` | Install built plugin outputs from source | Tablet, Phone | Not available | installing Orbit runs on a computer; on a phone or tablet install it through Obsidian's plugin folder or Obsidian Sync |
| `system.install-downgrade` | Require explicit confirmation before downgrading | Tablet, Phone | Not available | installing Orbit runs on a computer; on a phone or tablet install it through Obsidian's plugin folder or Obsidian Sync |
| `system.install-dry-run` | Preview installation or uninstall changes | Tablet, Phone | Not available | installing Orbit runs on a computer; on a phone or tablet install it through Obsidian's plugin folder or Obsidian Sync |
| `system.install-integrity` | Verify release downloads and archive checksums | Tablet, Phone | Not available | installing Orbit runs on a computer; on a phone or tablet install it through Obsidian's plugin folder or Obsidian Sync |
| `system.install-launcher` | Cross-platform vault installer launcher | Tablet, Phone | Not available | the launchers run on macOS, Linux and Windows; on a phone or tablet install Orbit through Obsidian's plugin folder or Obsidian Sync |
| `system.install-legacy-single-archive` | Refuse unverified single-archive installer scripts | Tablet, Phone | Not available | installing Orbit runs on a computer; on a phone or tablet install it through Obsidian's plugin folder or Obsidian Sync |
| `system.install-mixed-guard` | Prevent mixed legacy edition installs | Tablet, Phone | Not available | installing Orbit runs on a computer; on a phone or tablet install it through Obsidian's plugin folder or Obsidian Sync |
| `system.install-network-opt-in` | Preserve optional network module opt-in on install | Tablet, Phone | Not available | installing Orbit runs on a computer; on a phone or tablet install it through Obsidian's plugin folder or Obsidian Sync |
| `system.install-offline` | Install from an offline release folder | Tablet, Phone | Not available | installing Orbit runs on a computer; on a phone or tablet install it through Obsidian's plugin folder or Obsidian Sync |
| `system.install-recovery` | Roll back failed or interrupted installs | Tablet, Phone | Not available | installing Orbit runs on a computer; on a phone or tablet install it through Obsidian's plugin folder or Obsidian Sync |
| `system.install-version` | Select stable, specific or prerelease versions | Tablet, Phone | Not available | installing Orbit runs on a computer; on a phone or tablet install it through Obsidian's plugin folder or Obsidian Sync |
| `system.release-packaging` | Validate release policy and package assets | Tablet, Phone | Not available | packaging and checking a release runs on a computer |
| `system.test-runners` | Targeted offline tests and isolated Obsidian runner | Tablet, Phone | Not available | the test runners run on a computer |
| `system.uninstall-retain` | Uninstall plugin files while keeping settings | Tablet, Phone | Not available | removing Orbit's program files runs through the installer on a computer; on a phone or tablet remove the plugin in Obsidian |
| `system.verified-build-delivery` | Verify synced plugin builds before activation | Tablet, Phone | Not available | Git-synced plugin builds are verified on a computer with Git; on a phone or tablet Obsidian installs plugins directly |

### Tasks (`task`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `task.open-source` | Open the passage of a task | Tablet, Phone | Another way | choose the command from the selection menu after selecting text |

### Usage data (`telemetry`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `telemetry.community-build` | Leave usage data out of the community build | Tablet, Phone | Not available | building the community package runs on a computer |

### Tools (`tool`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `tool.programs` | Let other programs work in this vault | Tablet, Phone | Not available | a phone or tablet lets no other program in; a computer of the same person does it |

### Migration (`transfer`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `transfer.handoff-journal` | Atomically replace and back up the plugin list on switch | Tablet, Phone | Another way | Obsidian itself saves which plugins are on, and the two old ones that run here are switched on again the same way |
| `transfer.import-records` | Carry over and count old records | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |
| `transfer.import-task-list` | Import legacy Markdown task lists | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |
| `transfer.keep-both-tasks` | Keep both tasks after an old ID collision | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |
| `transfer.legacy-personal-preflight` | Stop before touching an unsupported 0.0.1 vault | Tablet, Phone | Another way | a phone or tablet brings no records over, so the computer says it |
| `transfer.legacy-task-fields` | Preserve people and permissions in legacy task notes | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |
| `transfer.plugin-takeover` | Switch between Orbit installations on restart | Tablet, Phone | Another way | You can check what is needed on a phone or tablet. Switch plugins on a computer. |
| `transfer.quarantine-unreadable-note` | Quarantine unreadable legacy task notes | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |
| `transfer.quarterly-task-archive` | Read legacy quarterly archived task notes | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |

### UI kit (`ui`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `ui.move-window` | Preserve view state across window moves and language switches | Tablet, Phone | Not available | Obsidian shows a single window there; a restart and a change of language keep the page as well |
