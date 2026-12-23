---
added: 2026-11-22
updated: 2026-12-23
---

# Platform notes

English | [简体中文](platform-notes.zh-CN.md)

Facts about Obsidian, Electron, Chromium, Git and GitHub that the code relies on and that the offline tests cannot show, because they run on stand-ins. Each fact names where the code needs it and how it is known: "read" means read in the program named there, "seen" means that it happened. When one of these programs changes, check the facts it touches again and correct this page in the same change. How Orbit is built stands on [Architecture](architecture.md).

Source: the files that the facts name

<a id="2-obsidian"></a>

## Obsidian

### Loading and unloading plugins

1. `loadPlugin` puts the plugin into `app.plugins.plugins` before it waits for `load()`, and gives back an instance that is already there without loading anything (read in 1.15.1). After an `onload` that failed, a second `enablePlugin(id)` therefore answers `true` for the broken instance. `disablePlugin(id)` has to come first, and if the unload fails too, the entry has to be deleted (`orbit-sync/src/config-apply.js`). Only a plugin that really started gets its `styles.css` added to the page.
2. Before `onunload`, Obsidian removes the plugin's view types and so closes its views. A plugin that must not write while it goes sets a flag in `unload()` first, as Orbit Notify does.
3. `onExternalSettingsChange` can run twice for one change: Orbit Sync calls it after it has written a plugin's `data.json`, and Obsidian may call it as well. Running it twice must do no harm.
4. When Obsidian closes, it does not unload the plugins, so `onunload()` never runs (read in 1.15.1). It sends the workspace event `quit` with a list to which each listener can add work, waits for that work, and ends. `onQuit(app, save)` in `orbit-core/runtime/quit.js` waits for what each plugin still has to save, all together at most 3 seconds.
5. While Obsidian loads its layout, it reads `workspace.json` once through `workspace.readWorkspaceFile()`. Orbit Sync replaces that method in its `onload` until the first call, and merges the team's sidebars in memory (`orbit-sync/src/layout-sync.js`). `workspace.changeLayout` builds the main area's tabs anew and empties the editors' undo history; Orbit Sync calls it only when the member asks.
6. A ribbon item's ID contains its title: `addRibbonIcon(icon, title, …)` stores `<plugin id>:<title>`, and `left-ribbon.hiddenItems` in the layout uses it. A translated title would give devices in different languages different IDs. Board, Notify and Projects therefore use English titles (`Orbit Board`, `Orbit Notify`, `Orbit Projects`) and translate only the `aria-label`; Orbit Sync reads the translated IDs of earlier builds as the English ones.
7. Obsidian's own items in the menu of a file or folder have no fixed IDs. Orbit Split View asks the edit rules before such an item acts, and finds it by section and icon: `danger` with `lucide-trash-2` or `lucide-edit-3`, `action` with `lucide-folder-tree` or `lucide-files`, `action-primary` with `lucide-folder-plus` (`split-explorer/src/collab/policy.js`). If a later Obsidian changes them, an item in the section `danger` counts as deleting, and any other acts without that question.
8. On mobile there are no `node:https`, `dns` and `net`. A web card then goes through `requestUrl`, and only the address as written is checked.

### Files

1. After a write from outside, such as a pull by Orbit Sync or an agent, Obsidian's file index and metadata cache can still give the earlier text and dates for a moment. In the end-to-end harness on macOS the vault listed pulled files 20 to 54 ms after `syncNow()` was done, later under load, and a pull with Git while Orbit Sync is paused can come without any event (seen). The journal therefore reads files named to `refresh({ paths })` from disk, the workspace reads again the notes that `orbit-sync:pulled` names, the history lists its folders again after a pull, and an end-to-end scenario waits for `getAbstractFileByPath`. After a review step, its properties count until the index shows a text other than the one the step replaced.
2. `adapter.exists(path)` answers `false` for every error of the disk, also for a locked file (`EBUSY`) or refused access (`EPERM`). `stat()` gives `null` only for a missing path and fails otherwise; `list()` and `read()` fail (read in 1.15.1). Code that acts because something is missing asks `isAbsent()` or `fileText()` in `orbit-core/storage/absent.js`. Taking a folder it could not read for an empty one once let Orbit Sync share a store that was half moved (seen).
3. Obsidian runs its file operations one after another in `adapter.queue(work)`: every read, write, `process()`, `stat()` and index update waits for its turn. After 60 seconds Obsidian gives a turn up and goes on, although the work may still run. `vault.process()` reads, asks for the new text and writes within one turn, so nothing of Obsidian's comes in between; a Git command that changes files can, and then the page gets its old text back with only the edit added. An editor's save waits in the queue too, so it can land after a pull that began later. Renames with their link updates wait in a second queue, `fileManager.updateQueue`, which stays taken while Obsidian asks whether to update links.
4. `orbit-sync/src/landing.js` lets Orbit Sync take turns in both queues. `write(work)` runs work that changes files in the file queue; the check it relies on belongs in the same `write()`. `holdRenames()` waits at most 10 seconds for a running rename and then keeps the next ones waiting until the index shows the pulled files, at most 30 seconds. The order is fixed: the engine's lock, then the rename queue, then the file queue. Work that needs Orbit Sync to stand still takes a [hold](../../../Obsidian/orbit-collab-core/CONTRACT.md#holds) before its first file operation. Code that holds one of the queues never waits for the engine (`hold()`, `pause()`, `idle()`, `sync()`), and work inside `write()` never calls the adapter, or it waits for itself. Both queues are internals of Obsidian 1.15.1; when one is missing, the work runs at once and a diagnostics record says so.

### Links

1. `fileManager.renameFile()` first notes every link in the vault with its place in the text, taken from the metadata cache. Then it renames, and then it writes each link at that place, without looking at what stands there, and stops at the first page it cannot write (read in 1.15.1). A page that a pull or another program changed in between gets links written over its text: on 2026-12-08 one rename during a pull damaged 12 pages (seen).
2. Orbit Identity therefore replaces `metadataCache.updateInternalLinks` from its load to its unload (`orbit-collab-core/link-guard.js`). It writes a link only where the noted text still stands, checked in the same `vault.process` turn that writes, in notes, in their properties and in the cards of a canvas. A page left out that still links to the old place is named in a notice. A page that cannot be written does not stop the others; the rename then fails with `LINKS_NOT_UPDATED` and the pages in `error.paths`, although the file is in its new place. Places do not count a byte order mark.
3. Obsidian's dialog for renaming a heading stays outside this guard: it writes the links within its own page through `vault.process`.

### Open notes

1. `TextFileView.save()` sets `data` and `lastSavedData` to the new text before it writes. Only a write that fails sets `lastSavedData` back, shows a notice and gives the text to File Recovery; the tab then stays on its note. `save(true)`, which a tab runs before it closes or shows another note, empties the view after the write, so what is typed during that write is lost (read in 1.15.1). Orbit Sync therefore moves the base of a pane only after the write, and saves again while a tab that is about to change still holds new words (`orbit-sync/src/open-notes.js`).
2. Panes of one note copy whole texts to each other. 10 ms after typing, `onInternalDataChange()` hands the pane's text to `onQuickPreview`, and every other view of the file takes it, also when it has words of its own. A save within these 10 ms stops the copy. A note edited in a canvas card or an embed hands on at once, inside its `save(text)`; it takes the texts of others only while it shows a whole note, and compares a new version with the text it loaded last, not with what it shows (read in 1.15.1). Orbit Sync passes on the change instead (`orbit-sync/src/pane-talk.js`).
3. When a note is read again while it has unsaved words, `loadFileInternal()` puts the words into the new text by approximate matching (read in 1.15.1). Words whose place moved far are dropped, and Obsidian's notice says only that the file changed (seen with 1,200 characters added above them). Orbit Sync merges by lines and words, and keeps a record of what does not fit together (`orbit-sync/src/note-merge.js`).
4. `MarkdownRenderer.render(app, text, el, sourcePath, component)` gives post-processors the `sourcePath` and a `getSectionInfo` that answers `null` (read in 1.15.1). A post-processor cannot tell text that is not part of the note, such as a comment, from a part of the note that Obsidian has not parsed yet. Orbit Cards therefore changes a link only in an editor, in an embed, or where `getSectionInfo` finds it in the note (`tweet-card/src/live-preview.js`).

### Diagrams

1. From Obsidian 1.15 on, Pele (`lib/pele.min.js`) draws `mermaid` blocks: Pele 1.8.0 in Obsidian 1.15.0, Pele 1.13.0 in Obsidian 1.15.1. Obsidian loads it with the first diagram. Pele 1.13.0 is a plain script whose top-level `var` sets the global `pele`, so an accessor on the window catches it. Diagrams wraps Pele this way without loading it at the start (`watchPeleGlobal` and `installPeleWrapper` in `diagrams/src/plugin.js`). Known from Obsidian 1.15.1's `app.js` and from running the script in V8. Some builds of Obsidian 1.15 lock `pele` or freeze its functions; Diagrams then leaves Pele as it is.
2. Obsidian's post-processor replaces the block with `div.mermaid` and calls `pele.mount(element, text, options)`; in a canvas `options.zoom` is `false`. It keeps what `mount` gives back, calls its `refresh()` when the theme changes and when the element comes back into the page, and `update(text)` when it uses a drawing again for a changed block (read in 1.15.1). `DiagramHandle` in `diagrams/src/plugin.js` therefore has the same methods.
3. `loadMermaid()` in 1.15 waits for Pele and gives a stand-in that has Mermaid's usual functions but no `registerExternalDiagrams` (read in 1.15.1). `peleOf` in `diagrams/src/plugin.js` tells the two renderers apart by it.
4. Obsidian's `app.css` sets every colour `--pele-…` from a `--mermaid-…` (read in 1.15.1). For the colours of a diagram Diagrams sets only the `--mermaid-…` ones, so a new theme needs no new drawing. Heatmaps are drawn again.
5. Pele puts the front matter of a diagram over the `config` it was given section by section, not key by key: a diagram that sets `sequence.wrap` loses the plugin's `mirrorActors: false` and shows its actors twice (seen by running Pele 1.13.0).
6. The functions of Pele have no setter, so the wrapper is a new object that inherits from Pele. Its drawings have no `id`.
7. Class names of Pele are not a public interface. The stylesheet of Diagrams uses 13 of them and the private variable `--_r`. Pele 1.13.0 has all of them; how they look there has not been checked on screen.
8. In Obsidian 1.14, which draws with Mermaid 11.13, `mermaid.registerExternalDiagrams` keeps a type until Obsidian quits. The heatmap therefore always draws through the plugin that runs now (`diagrams/src/heatmap.js`). Mermaid 11.13 was not available for a new check.
9. The copy item of an image menu writes the bytes of every format other than PNG and JPEG to the clipboard as `image/png`, which fails (read in 1.15.1). `orbit-core/ui/image-clipboard.js` finds the item by its section `image` and the icon `lucide-copy` and makes a PNG.

### Storage and network

1. `app.saveLocalStorage` and `app.loadLocalStorage` keep values for one vault on one device and never sync them. Drafts, IDs of the device, choices of views and small snapshots stand there.
2. `app.secretStorage` keeps a secret only under an ID of lower-case letters, digits and hyphens; one saved under an ID with `:` is gone after a restart. Orbit Projects saves a token under `orbit-projects-github-<login>` and still reads the IDs of earlier builds (`orbit-projects/src/auth.js`).
3. `requestUrl` goes through Chromium's network, with its DNS cache, connections, proxy, PAC file and virtual network device. Node's `https` asks the operating system for addresses, and behind a proxy with fake addresses it gets addresses in `198.18.0.0/15`. Orbit Cards therefore asks the fixed hosts of X and GitHub with `requestUrl`, and web pages with `https`, where it checks every address and refuses reserved ones (`tweet-card/src/fetch.js`).
4. The command line of Obsidian reads what it gets in pieces of 8 KiB on macOS (checked in 1.14.4 and 1.14.5). A character cut in two arrives as U+FFFD. The [agent bridge](agent-bridge-reference.md) therefore sends only ASCII and passes the request in a temporary file.

## Electron and Chromium

1. Timers do not run while a Mac sleeps, so a timer for a deadline comes late after it wakes. Reminders and votes therefore look again at least every 15 minutes; Orbit Sync counts only awake time for its Git deadlines, in steps of 5 seconds, and takes a step that comes more than 30 seconds late for sleep.
2. A hidden or minimized window gets no `requestAnimationFrame`, and its timers are slowed down, down to one per minute. The scheduler in `orbit-core/runtime/frame.js` therefore goes on without frames, and work that waits for a view runs when the view shows again (`orbit-core/runtime/visibility.js`). A step of a Git deadline can come more than 30 seconds late in a hidden window and count as sleep; the limit for a command that hangs then becomes longer. This was found by reading and not measured.
3. `performance.now()` stops while a Mac sleeps, but goes on while Windows does. Diagnostics compare it with the clock on the wall and listen to Electron's `suspend` and `resume` as well (`orbit-core/runtime/diagnostics.js`).
4. A window behind others also misses frames, unless the program starts with `--disable-renderer-backgrounding`, `--disable-backgrounding-occluded-windows` and `--disable-background-timer-throttling`. The end-to-end harness starts Obsidian with them, and on macOS with `open -g`, so that it does not take the focus. Its measured times for windows in the background are therefore too short.
5. On Windows, a program that has a file open decides whether others may rename or remove it, under any of its names. Virus scanners and search indexes open files that were just written or renamed, so `fs.rename` can work and the `fs.unlink` right after it fail with `EPERM` or `EBUSY`. A removal can also succeed while the name stays, closed to everybody, until the last reader has gone. Code that takes a file away before it deletes it must therefore note that it is done with; Orbit Sync does so in `orbit-sync/src/vault-files.js`. This is what Windows documents; the tests imitate it, and it was not measured on a Windows computer.

## Git

1. `git merge-tree --write-tree`, which merges without touching files, needs Git 2.38. With an older Git, Orbit Sync leaves the device to Obsidian Git.
2. On macOS, `/usr/bin/git` asks `xcrun` for the developer tools at every call. `orbit-core/node/git-binary.js` finds the real Git in Xcode or the Command Line Tools once; each process then starts about 7 ms sooner on the computer where it was measured.
3. With `http.lowSpeedLimit=1000` and `http.lowSpeedTime=20`, Git ends a transfer that moves less than 1,000 bytes a second for 20 seconds. A server that works longer than that without sending data could be cut off this way; this has not been checked against GitHub.
4. `http.proactiveAuth=basic` sends the credential with the first request and saves one round trip of each fetch and push over HTTPS; a Git that does not know it ignores it. When a server refuses it, Orbit Sync notes that in `.git/orbit-sync/transport.json` and does without it.
5. `git cat-file --batch` can give back more than the 256 MiB that Orbit Sync takes from one process, and too much counts as an ordinary failure. `catBlobs` in `orbit-sync/src/git.js` therefore reads in batches limited by size.
6. `git diff --no-renames` lists a renamed file as deleted and added. The events `orbit-sync:pulling` and `orbit-sync:pulled` have the same form.
7. With `git commit-graph write --reachable --changed-paths`, `git log -- <path>` stays fast in a long history. Orbit Sync writes this once a day, when it tidies the repository.

## GitHub

1. A `304 Not Modified` answer has no `Link` header. A stored page therefore keeps the `Link` of its last `200`; otherwise a list would end after its first page.
2. The check runs of a commit come in pages, 30 at a time unless the request asks for more. Orbit Projects reads them all, 100 at a time (`orbit-core/projects/repo-states.js`).
3. GraphQL lies at `<api>/graphql` for github.com, and on GitHub Enterprise at `/api/graphql` instead of `/api/v3`.
4. The normal API, GraphQL and search each have their own limit of requests, and there are secondary limits. In the background Orbit Projects leaves 300, 300 and 5 requests unused, and after a secondary limit waits 60 seconds, then longer up to 10 minutes (`orbit-core/projects/rate.js`).
5. `GET /repos/{o}/{r}/git/ref/heads/{branch}` with `If-None-Match` answers `304` while the branch has not moved. Another host or a proxy may ignore the condition. After 3 answers that say changed with the same SHA, Orbit Sync stops asking this way until the team's settings change or Obsidian starts again.
6. A fine-grained token needs Checks and Commit statuses (read) for the marks of checks, Issues and Pull requests (write) for comments, reviews and labels, and Contents (write) for publishing.
7. GitHub marks the ETag of a compressed `200` as weak (`W/"x"`) and names it `"x"` in the `304`. `orbit-core/projects/pages.js` therefore compares tags without `W/`, as RFC 9110 asks for `If-None-Match`. Comparing them as text would follow every `304` with a full request (seen in the stores of 2 devices in 2026-12, which held the same page under both forms).
8. The `next` link of an issue list has `after=<cursor>` beside `page=<n>`, and there is no `last`; lists of pull requests have page numbers and `last`. The page reader follows the link as it is (seen in stored links of 2026-12).
9. `GET /search/issues` gives no ETag, so every look counts against the limit of the search (seen in the stores of 2 devices in 2026-12).
10. GitHub signs the address of an attached image in `body_html` anew with every answer, so a page of comments can differ although nobody changed it. The page reader compares which rows a page has, not what they say. This is GitHub's documented behaviour and was not measured here.
11. A connection that was kept open and closed by the server or a router while the computer slept fails at its next use with `ECONNRESET`. `createTransport` in `orbit-projects/src/github.js` then closes the unused connections and sends a `GET` once more (seen with a relay on this computer, not with a Mac that slept).
