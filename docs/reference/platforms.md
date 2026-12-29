# What works where

English | [简体中文](platforms.zh-CN.md) | [Reference index](README.md)

Generated from the `platforms` field in `src/modules/*/features.ts` and bilingual platform sentences in contracts. Features whose row omits `platforms` are counted as not stated and are never claimed to work.

## Summary by module

| Module | Features | All platforms | Differences | Not stated |
| --- | ---: | ---: | ---: | ---: |
| [`access`](access.md) | 32 | 0 | 0 | 32 |
| [`agent`](agent.md) | 17 | 15 | 2 | 0 |
| [`alphaino`](alphaino.md) | 14 | 12 | 2 | 0 |
| [`anchor`](anchor.md) | 12 | 11 | 1 | 0 |
| [`auth`](auth.md) | 4 | 4 | 0 | 0 |
| [`board`](board.md) | 41 | 0 | 0 | 41 |
| [`calendar`](calendar.md) | 13 | 11 | 2 | 0 |
| [`comment`](comment.md) | 26 | 24 | 2 | 0 |
| `component` | 10 | 0 | 0 | 10 |
| [`compose`](compose.md) | 13 | 10 | 3 | 0 |
| [`config`](config.md) | 16 | 0 | 0 | 16 |
| [`context`](context.md) | 4 | 0 | 0 | 4 |
| [`decision`](decision.md) | 37 | 0 | 0 | 37 |
| `delivery` | 7 | 0 | 0 | 7 |
| [`detail`](detail.md) | 13 | 0 | 0 | 13 |
| [`diagram`](diagram.md) | 19 | 15 | 4 | 0 |
| [`docmodel`](docmodel.md) | 13 | 13 | 0 | 0 |
| [`document`](document.md) | 10 | 0 | 0 | 10 |
| [`editor`](editor.md) | 10 | 8 | 2 | 0 |
| [`embed`](embed.md) | 11 | 9 | 2 | 0 |
| `events` | 2 | 2 | 0 | 0 |
| [`export`](export.md) | 20 | 7 | 13 | 0 |
| `genui` | 9 | 0 | 0 | 9 |
| [`git`](git.md) | 27 | 0 | 27 | 0 |
| [`graph`](graph.md) | 15 | 13 | 2 | 0 |
| [`guard`](guard.md) | 17 | 0 | 0 | 17 |
| [`history`](history.md) | 7 | 0 | 0 | 7 |
| `host` | 7 | 4 | 3 | 0 |
| [`identity`](identity.md) | 20 | 0 | 0 | 20 |
| [`inbox`](inbox.md) | 33 | 0 | 0 | 33 |
| `jobs` | 4 | 3 | 1 | 0 |
| [`layout`](layout.md) | 8 | 0 | 0 | 8 |
| [`lifecycle`](lifecycle.md) | 11 | 10 | 1 | 0 |
| [`logs`](logs.md) | 6 | 0 | 0 | 6 |
| [`mention`](mention.md) | 17 | 16 | 1 | 0 |
| [`message`](message.md) | 20 | 0 | 0 | 20 |
| [`metrics`](metrics.md) | 40 | 37 | 3 | 0 |
| [`model`](model.md) | 10 | 8 | 2 | 0 |
| [`obsidian-sync`](obsidian-sync.md) | 4 | 0 | 0 | 4 |
| [`ops`](ops.md) | 9 | 9 | 0 | 0 |
| [`project`](project.md) | 12 | 11 | 1 | 0 |
| [`property`](property.md) | 12 | 0 | 0 | 12 |
| [`review`](review.md) | 28 | 26 | 2 | 0 |
| [`runtime`](runtime.md) | 9 | 9 | 0 | 0 |
| [`split`](split.md) | 26 | 0 | 0 | 26 |
| [`store`](store.md) | 30 | 30 | 0 | 0 |
| [`sync`](sync.md) | 32 | 0 | 0 | 32 |
| [`system`](system.md) | 29 | 0 | 0 | 29 |
| [`task`](task.md) | 52 | 0 | 0 | 52 |
| [`telemetry`](telemetry.md) | 3 | 0 | 0 | 3 |
| [`transfer`](transfer.md) | 13 | 4 | 9 | 0 |
| [`ui`](ui.md) | 17 | 16 | 1 | 0 |
| Total | 871 | 337 | 86 | 448 |

## Differences by module

### Agents (`agent`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `agent.programs` | Let other agent programs work in Orbit | Tablet, Phone | Another way | shows programs on your computer and asks them through delivery; no external program runs on a phone or tablet |
| `agent.swarm` | Split a request among several agents | Tablet, Phone | Another way | runs AlphainO parts here or asks your computer through delivery; external-program parts run on a computer |

### AlphainO (`alphaino`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `alphaino.attach` | Give files, pictures or passages to a chat | Phone | Another way | the button opens the phone's own choice of photos and files |
| `alphaino.kept-passage` | Keep the passage marked while asking | Phone | Another way | the passage stands in words above the field, because the drawer covers the note |

### Anchors (`anchor`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `anchor.follow-versions` | Follow the passage through the edit history | Tablet, Phone | Another way | through Obsidian Sync, File recovery and the versions that Orbit keeps, because a phone or tablet has no Git |

### Calendar and reminders (`calendar`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `calendar.dialog` | My reminders: a number in the status bar and a dialog | Tablet, Phone | Another way | there is no status bar; the command opens the dialog |
| `calendar.file` | Save the calendar as an .ics file | Tablet, Phone | Another way | the file is put into the vault and shared from there |

### Comments (`comment`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `comment.margin` | Comments beside the text | Phone | Another way | a press on the marked words or on the small mark beside them opens the thread as a sheet, and the right drawer lists all threads of the note |
| `comment.write` | Comment on a passage, note or item | Tablet, Phone | Another way | a button at the words that a long press has marked; the shortcuts need a hardware keyboard |

### Block reuse (`compose`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `compose.choose` | Choose where it goes | Tablet, Phone | Another way | chosen on a sheet that stands above the keyboard; no dragging |
| `compose.drag` | Drag blocks between two notes | Phone | Another way | Move to another note in the menu of the selection |
| `compose.drag` | Drag blocks between two notes | Tablet | Another way | Move to another note in the menu of the selection |
| `compose.move` | Move blocks to another note | Tablet, Phone | Another way | chosen on a sheet that stands above the keyboard; no dragging |

### Diagrams (`diagram`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `diagram.buttons` | Diagram hover buttons, redraw command and image copy menu | Tablet, Phone | Another way | — |
| `diagram.copy-any-image` | Copy non-PNG images by rasterizing to PNG | Tablet, Phone | Another way | converts from the file menu and writes PNG through the browser clipboard API where the mobile WebView allows image writes |
| `diagram.copy-image` | Copy a diagram as a PNG image | Tablet, Phone | Another way | writes PNG through the browser clipboard API instead of Electron's native clipboard, where the mobile WebView allows image writes |
| `diagram.full-view` | Full-size diagram viewer dialog | Tablet, Phone | Another way | pan with one finger and zoom with two-finger pinch or the persistent bottom control row |

### Editor (`editor`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `editor.paste-in-field` | Paste pictures and web text into a field | Tablet, Phone | Another way | paste from the system menu or insert a picture from the mobile toolbar; file drag-and-drop works only where the system supports it |
| `editor.submit-keys` | Keys to send and to leave | Tablet, Phone | Another way | — |

### Embedded items (`embed`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `embed.act` | Act on an item in the text | Tablet, Phone | Another way | hold the link for its menu, which is a sheet from below on a phone |
| `embed.form` | Change how an item is shown | Tablet, Phone | Another way | hold the item for its menu, which is a sheet from below on a phone |

### Export (`export`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `export.pdf-batch` | Batch export notes to PDF | Tablet, Phone | Not available | Orbit needs a desktop print window for this PDF option |
| `export.pdf-css` | Custom CSS for exported PDFs | Tablet, Phone | Not available | Orbit needs a desktop print window for this PDF option |
| `export.pdf-dialog` | PDF export dialog with live preview | Tablet, Phone | Not available | Orbit needs a desktop print window for this PDF option |
| `export.pdf-engine` | Print PDFs with live Obsidian styling | Tablet, Phone | Not available | Orbit needs a desktop print window for this PDF option |
| `export.pdf-fonts` | Selectable CJK text and export fonts | Tablet, Phone | Not available | Orbit needs a desktop print window for this PDF option |
| `export.pdf-header` | PDF headers and footers | Tablet, Phone | Not available | Orbit needs a desktop print window for this PDF option |
| `export.pdf-links` | PDF bookmarks and internal links | Tablet, Phone | Not available | Orbit needs a desktop print window for this PDF option |
| `export.pdf-paper` | PDF paper size, layout and page breaks | Tablet, Phone | Not available | Orbit needs a desktop print window for this PDF option |
| `export.pdf-properties` | Include note properties in PDF | Tablet, Phone | Not available | Orbit needs a desktop print window for this PDF option |
| `export.pdf-quick` | Quick PDF export and script API | Tablet, Phone | Not available | Orbit needs a desktop print window for this PDF option |
| `export.pdf-replace` | Replace built-in PDF export and remember options | Tablet, Phone | Not available | Orbit needs a desktop print window for this PDF option |
| `export.pdf-standalone` | Export with every other module off | Tablet, Phone | Another way | use Word without any other modules |
| `export.word` | Export to Word | Tablet, Phone | Another way | save Word files in the vault instead of a desktop folder |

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
| `graph.map` | Dependency graph | Phone | Another way | upright, the way to a goal stands as rows step by step; across, the map itself |

### Host adapter (`host`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `host.atomic-write` | Serialize and atomically replace files | Tablet, Phone | Another way | stages beside the target, moves the old file aside before rename, and keeps local recovery copies |
| `host.atomic-write` | Serialize and atomically replace files | Windows | Another way | uses local recovery copies where directory sync is unsupported |
| `host.cli-request` | Send a request from the command line | Tablet, Phone | Not available | command-line operation requests run only on desktop; mobile uses in-app commands and links |
| `host.safe-fetch` | Check public web addresses | Tablet, Phone | Another way | uses Obsidian requestUrl with explicit user confirmation per URL and reports checks the mobile host cannot perform |

### Scheduler (`jobs`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `jobs.git-budget` | Limit concurrent Git jobs | Tablet, Phone | Not available | Git child processes run only on desktop; mobile vaults sync via Obsidian Sync or shared folders |

### Archive and delete (`lifecycle`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `lifecycle.restore` | Restore a note with what went with it | Tablet, Phone | Another way | — |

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
| `model.search-models` | Choose the models for search | Tablet, Phone | Not available | local models for vectors and ranking need a computer |

### Projects (`project`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `project.legacy-records` | Carry over projects named in old files, tasks and notes | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |

### Reviews (`review`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `review.explorer-list` | In-pane review list with badge count | Phone | Another way | the Inbox lists the same notes |
| `review.trajectory` | Inspect versions, comments and verdicts on one timeline | Tablet, Phone | Another way | versions from Obsidian Sync and kept copies, because phones and tablets have no Git |

### Migration (`transfer`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `transfer.handoff-journal` | Keep the previous plugin list on this device | Tablet, Phone | Another way | Obsidian itself saves which plugins are on, and the two old ones that run here are switched on again the same way |
| `transfer.import-records` | Carry over and count old records | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |
| `transfer.import-task-list` | Import legacy Markdown task lists | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |
| `transfer.keep-both-tasks` | Keep both tasks after an old ID collision | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |
| `transfer.legacy-personal-preflight` | Stop before touching an unsupported 0.0.1 vault | Tablet, Phone | Another way | a phone or tablet brings no records over, so the computer says it |
| `transfer.legacy-task-fields` | Preserve people and permissions in legacy task notes | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |
| `transfer.plugin-takeover` | Switch between Orbit installations on restart | Tablet, Phone | Another way | only Link cards and Diagrams of the old plugins run here and keep no records; Orbit switches them off through the list of Obsidian and starts anew |
| `transfer.quarantine-unreadable-note` | Quarantine unreadable legacy task notes | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |
| `transfer.quarterly-task-archive` | Read legacy quarterly archived task notes | Tablet, Phone | Another way | a computer brings the old records over, and they arrive here with the sync |

### UI kit (`ui`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `ui.move-window` | Preserve view state across window moves and language switches | Tablet, Phone | Not available | Obsidian shows a single window there; a restart and a change of language keep the page as well |
