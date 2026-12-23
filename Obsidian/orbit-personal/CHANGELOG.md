# Changelog

English | [简体中文](./CHANGELOG.zh-CN.md)

All notable changes to Orbit in Obsidian Personal are recorded here. Versions follow the repository's [release workflow](../../docs/releases.md).

Earlier versions: [0.0.1 to 0.0.8](CHANGELOG-0.0.md). Until 0.1.0 the product was called Orbit Collab, and its Personal edition Orbit Personal.

## 0.0.12 — 2026-12-23

Orbit in Obsidian Personal 0.0.12 looks after what you write: tasks, choices, comments and settings outlast a crash, a file that is locked for a moment and a second device that changes them at the same time. It also puts the properties of all your notes into one form, and it fits Obsidian 1.16.2.

### Highlights

- **Orbit in Obsidian Personal**: One command gives the properties of all your notes the same names, form and order, and takes out tags that only repeat a title or a folder. You see every change first, and you can undo it.
- **Orbit in Obsidian Personal**: Comments stay with their note and their passage when you rename the note, rewrite the text or use two devices.
- **Orbit in Obsidian Personal**: Archiving keeps folders, links and pictures together, and what was archived can be restored, also when the archiving was cut off.
- **Orbit Board**: Subtasks, prerequisites and related tasks can be saved again; 0.0.10 and 0.0.11 refused every one of them with “Task unavailable”.
- **Orbit Board**: Text that you are typing in a task or a choice stays when something else changes it, and closing it unsaved offers Undo. Replies in Orbit Notify and comments in Orbit Projects stay as well.
- **Orbit PDF**: Chinese text in an exported PDF can be searched and copied, and wide tables fit the page.
- **Orbit Projects**: A published note takes no hidden text along and always goes to the same issue.

### Added

- **Orbit in Obsidian Personal**: **Normalize all document properties** (a command, and a button in the settings) puts the properties of your notes in order: `added`, `updated`, `Agent` and `Types` have one name, one form and one place, so `created` becomes `added`. It lists the notes that change and what changes in them before you apply it.
- **Orbit in Obsidian Personal**: In the same dialog you choose which tags and which of your own properties to remove. Only tags that repeat a title, a folder or another property, and that no text, query or base uses, are switched on from the start; your own properties and the text of the notes stay.
- **Orbit in Obsidian Personal**: **Normalize document properties** does the same for the open note, and **Undo the last change of document properties** brings the former properties back, run by run for the last 50 runs. A note whose properties you changed since then stays as it is and is named.
- **Orbit in Obsidian Personal**: Notes without properties, templates, archived notes, Excalidraw drawings and Orbit's own folder stay as they are. Properties that Obsidian cannot read and a value that Orbit cannot read for certain stay too, and the dialog says so.
- **Orbit in Obsidian Personal**: For agents: `document.normalize` puts one note in order, `document.normalizeAll` all notes or a folder, and `document.undoNormalize` takes the last change back. `document.normalizeAll` only reports what it would change unless `dryRun` is `false`.
- **Orbit in Obsidian Personal**: After you delete a comment, the margin offers **Undo** for eight seconds, as the thread does.
- **Orbit in Obsidian Personal**: For agents: `comment.threads` takes `document` (`live`, `deleted` or `any`), so an agent finds the comments of a note that is gone.
- **Orbit Board**: When you close a task, a choice or the Board tab, or open another task, with unsaved text, Board offers **Undo** for ten seconds. Undo brings the text back, also when a save failed after you had closed it.

### Changed

- **Orbit in Obsidian Personal**: A task title over 300 characters, and a text or a list of options that is too long for a choice, is refused with a reason instead of being cut.
- **Orbit in Obsidian Personal**: For agents: `lifecycle.restore` with `path` brings back only that page or folder, and `lifecycle.archive` takes only a destination inside the archive. `document.delete` uses the trash chosen in Obsidian's settings.
- **Orbit in Obsidian Personal**: For agents: a refused comment request answers with its reason as a code (`CONFLICT`, `NOT_FOUND`, `NOT_READY` or `INVALID_ARGUMENT`) instead of `FAILED`. The `revision` of `comment.threads` is a text, no longer a number.
- **Orbit in Obsidian Personal**: For agents: `task.create` and `task.update` refuse a field that no task has, and `workspace.scan` reads the stored tasks as well as the notes.
- **Orbit Board**: An open whiteboard follows the moves that arrive from your other devices.
- **Orbit Board**: Typing in a note without a checkbox no longer draws Board again, so a large vault has less to do.
- **Orbit Notify**: The statistics count the words you change in a note, so rewriting a sentence counts even when the note does not get longer. Moving a paragraph adds nothing.
- **Orbit Notify**: Notices from your agents stay on the device that received them, and a sync of the settings file no longer replaces them. When there are more than 500, read ones go first.
- **Orbit Split View**: Marking a page as a log or an agent doc writes the property `Types` instead of the tag `orbit/log` or `orbit/agent`. Pages with the old tags are still recognized.
- **Orbit Split View**: **Archive safely…** says how many files it archived and names what stayed where it was.
- **Orbit PDF**: **One PDF for each note** exports every note whole, so it shows no page range. **Cancel** stops it after the note at hand, and a note that fails is named and does not stop the others.
- **Orbit PDF**: An embedded Base is printed without its Sort, Filter, Search and New buttons.
- **Orbit Projects**: Notes in a private folder, a hidden folder or Orbit's own folder are not published, also when the whole vault is connected or a default repository is set. A private folder that you connect itself can be published.
- **Orbit Projects**: **Add labels** adds the labels you type and keeps the ones that are there; the button used to replace them. **Approve** counts only for the commits you see, and when new ones have arrived, Projects shows them first.
- **Orbit Cards**: Pasting an address over selected words makes the words a link instead of replacing them.
- **Installer**: The installer changes the vault in one step: either everything arrives, or the vault stays as it was. What a locked file or a power failure left half done is put back first at the next run.
- **Repository**: Pull requests, changelogs, release notes, issue forms and documents are written in English first and then completely in Chinese. `AGENTS.md`, `CONTRIBUTING.md` and `docs/releases.md` have Chinese versions beside them.

### Fixed

- **Orbit in Obsidian Personal**: Pages that wait for your review are still listed after a restart, in Board, Orbit Notify and Split View, also when Obsidian needs a while to load its index. A page that begins or ends a review while Obsidian runs shows there at once; until now the lists could stand still until the next start.
- **Orbit in Obsidian Personal**: A page that you approved once waits for your review again when `status: review` is written into its properties. A page stays listed while its properties are half typed, and is not announced a second time.
- **Orbit in Obsidian Personal**: A task that you save after a crash or a power cut is no longer lost together with a line that was cut off. A task or a choice that you save right before you quit Obsidian is written.
- **Orbit in Obsidian Personal**: When two devices change different fields of one task, both changes stay, and a change to a task or a choice takes effect also on a device whose clock is behind.
- **Orbit in Obsidian Personal**: The task history is kept for 24 months again: each device removes its own older files. A clock that was wrong once does not cost any of it.
- **Orbit in Obsidian Personal**: When another program holds a task file or a note for a moment, its tasks stay on the list, the status bar says so, and Orbit reads the file again by itself.
- **Orbit in Obsidian Personal**: A settings file that cannot be read for a moment is no longer replaced by the defaults. A damaged one is kept beside the new one, and Orbit says so when settings cannot be saved.
- **Orbit in Obsidian Personal**: The task list of earlier versions is carried over whole, with the words and ticks you typed into its lines, also when a description holds a code block that was never closed. When a sync tool left a copy beside it, the newer text of each task counts.
- **Orbit in Obsidian Personal**: A change to a choice keeps what another device wrote meanwhile. A choice whose file cannot be read is named in the status bar instead of vanishing, and its file is left alone.
- **Orbit in Obsidian Personal**: The option you picked in a choice stays picked when an agent changes the list of options. **Insert choice record** replaces only a list that is still selected.
- **Orbit in Obsidian Personal**: A due date or a revisit date that does not exist, such as 2027-02-31, is refused. A task or a choice that an earlier version saved with such a date stays usable.
- **Orbit in Obsidian Personal**: The notes linked to a task or a choice follow when you rename or move a note or a folder in Obsidian. A task that you deleted on another device does not come back by that.
- **Orbit in Obsidian Personal**: A comment, a reply or an edit that could not be saved is kept, with the reason in your language, and can be sent again, also after a restart. One that was being sent when Obsidian closed is never written twice.
- **Orbit in Obsidian Personal**: A comment goes to the note and the passage you began it on, also when the note changed or was renamed while you wrote. The comments of a note go with it at every rename in Obsidian, also when another note has its earlier name by then.
- **Orbit in Obsidian Personal**: When two devices change one comment at the same time, both changes stay, for example when one resolves it and the other renames its note. Only two different texts, or an edit beside a deletion, still ask you.
- **Orbit in Obsidian Personal**: Comments are no longer missing until the next start when their files are locked for a moment or arrive while Obsidian starts. A note that cannot be read for a moment keeps the places of its comments.
- **Orbit in Obsidian Personal**: A comment stays on its own words when the text around it changes: it no longer jumps to the same words elsewhere or loses its first or last characters. A comment on a code block, a table or an image no longer reads as moved in a note that nobody changed.
- **Orbit in Obsidian Personal**: A comment on a rewritten passage is found again as soon as Git, Obsidian Sync or File recovery can be read; one failed try used to lose it for good. Obsidian stays responsive meanwhile, also in very long notes.
- **Orbit in Obsidian Personal**: A comment stays on its passage when you rewrite the passage step by step in the sitting in which you wrote the comment. It used to be lost, because all versions of one sitting counted as one.
- **Orbit in Obsidian Personal**: A deleted comment without replies leaves the sidebar, Board and the list that agents read once its eight seconds of **Undo** are over. It used to stay there as an open thread without a text.
- **Orbit in Obsidian Personal**: The marks of comments no longer flicker after each save, and the margin, the sidebar and the history page follow at once when an agent or another device changes a comment. **Show in the note** opens a detached comment at the line where its passage was.
- **Orbit in Obsidian Personal**: The comments sidebar keeps its list and the reply you are typing when the note is renamed or the order changes. Its filter **Mine** shows only your own comments, and hidden resolved comments stay hidden after a restart.
- **Orbit in Obsidian Personal**: In Reading view a comment lands on the passage you selected, also after a triple click. Passages beside an emoji, words that stand more than 500 times in a note and notes with a heading inside a list item take comments too.
- **Orbit in Obsidian Personal**: A picture from the web in a comment is never loaded, in whatever way it is written; its description is shown.
- **Orbit in Obsidian Personal**: The history of a note whose name holds square brackets shows only that note, and changes that reached this device after your last look count as new. The page says when it shows only the newest 300 versions, and names the agent of a comment.
- **Orbit in Obsidian Personal**: Approving a page or asking for changes keeps what you have typed in the open note and not saved yet. A page that has just arrived, or was reported as revised a moment ago, shows in the inbox and can be decided at once.
- **Orbit in Obsidian Personal**: When Obsidian quits in the middle of an archive, a deletion or a restore, the next start moves and deletes nothing more and names the files that stayed. When one page of several cannot be archived, the others are archived all the same.
- **Orbit in Obsidian Personal**: **Archive note safely** keeps a folder whole, with its subfolders and pictures, and relative links keep working in the archive, also one that you typed just before. Before, all files landed side by side and the empty folder stayed behind.
- **Orbit in Obsidian Personal**: A task or a choice that belongs to several notes is archived only with the last of them. When a page comes back, moved out of the archive by you or another program or taken from the trash, its tasks and choices come back too, also when Obsidian was closed.
- **Orbit in Obsidian Personal**: A picture counts as used when a canvas shows it, and canvases and bases no longer count as unused attachments.
- **Orbit in Obsidian Personal**: After a failed start, a refresh starts Orbit completely, and a damaged scan scope can be repaired by saving a new one.
- **Orbit Board**: What you type in a task or a choice stays, and the cursor with it, when you tick a subtask, an agent edits it or a save is under way. **Save** writes only the fields you edited; if the same field changed elsewhere, Board shows the newer text and asks once.
- **Orbit Board**: Ticking a checkbox on Board keeps what you have typed in the open note, and renaming one keeps its block ID, so links to it go on working.
- **Orbit Board**: Ticking a repeating checkbox adds its next occurrence again when the Tasks plugin is on. Without Tasks, Board refuses the tick, so the repetition does not end unnoticed.
- **Orbit Board**: Of two checkboxes that read the same, the right one is ticked after lines moved, or Board asks you to look again. A checkbox longer than 300 characters can be ticked again.
- **Orbit Board**: Whiteboard moves are saved when you leave the whiteboard, close Board or quit Obsidian right after them, and a save that fails is tried again. Positions also stay when a task file or a note cannot be read.
- **Orbit Board**: Two quick changes of the same task both count, for example when you link or remove two notes one after the other. A double press of **Create task** or **New choice** makes only one, and an option you typed without **Add option** is saved too.
- **Orbit Board**: Two canvas exports in the same second no longer overwrite each other, and an export of an empty list no longer exports every task.
- **Orbit Board**: Saving the scan scope changes only the folders you changed and keeps those that an agent excluded meanwhile. Folders you typed and did not save can be brought back with **Undo**.
- **Orbit Board**: A Board tab that you move to another window goes on working and keeps its search and the text you are typing.
- **Orbit Board**: Related tasks show on both tasks, and removing the relation removes it from both. A subtask stays editable after its parent is deleted.
- **Orbit Board**: Board lists the checkboxes that Obsidian shows: none from code blocks, formulas or hidden text, but those in quotes and callouts. Files that you excluded in Obsidian's settings and archive folders are left out again.
- **Orbit Board**: Changes that arrive while Orbit starts or reads the notes show up without another edit, and **Refresh** reads all tasks and notes again. The task history shows the changes of your other devices as soon as they arrive.
- **Orbit Board**: Moving the last task out of the first group no longer stops Board with “Could not load.” You can drag a task between tasks that an agent created, and a task dropped at the end of the visible rows of a long group stays there.
- **Orbit Board**: Today, Tomorrow, overdue marks and the due filters move on at midnight, also after the computer slept.
- **Orbit Board**: The project field offers the projects in use and the project folders again, and a name you type counts without Enter.
- **Orbit Board**: The preview of a description shows pictures of your vault and code examples as you wrote them, and requests no picture from the web.
- **Orbit Board**: Escape that closes the candidate list of an input method no longer closes the detail pane or the dialogs for choosing tasks and notes.
- **Orbit Board**: When an action fails or the comments cannot be read, Board says why in one sentence in your language, also after its tab was closed.
- **Orbit Board**: An open choice reads “Still open” on its card in a note and in Board; in Chinese the card used to show the word for the action “Open”. Histories name what changed in words instead of internal keys.
- **Orbit Board**: Board uses the language you chose also when it is turned on before Orbit in Obsidian Personal, in its commands and in an open tab.
- **Orbit Board**: A task that is a note (`orbit_kind: document-task`) stays one task when you change it in Board and then rename the note.
- **Orbit Board**: Board says in Chinese too when no task matches, when there is no task yet and when no page is under review.
- **Orbit Notify**: A reply that you are writing keeps its text and the cursor while the inbox refreshes or you look at another tab, and it is sent once.
- **Orbit Notify**: My activity, the statistics, read marks, archived to-dos and reminders you put off outlast a crash, a file that is locked for a moment, a wrong clock and a quit. Orbit Notify's settings are no longer replaced by the defaults when their file cannot be read.
- **Orbit Notify**: A page review that you archived, read or put off stays so when you rename or move the page, and a notice still opens its page.
- **Orbit Notify**: My activity tells your changes from an agent's again: what you type, what you do with the mouse or the keyboard, files you add, rename or delete, and notes whose properties you put in order count as yours in every window. An agent's edits of the open note do not.
- **Orbit Notify**: Each change in My activity has the time at which it happened, also when the computer slept. **Mark all as seen** covers only what the list shows.
- **Orbit Notify**: My activity and the statistics count a review step only when somebody took it, not when an approved page is renamed or copied, or when Obsidian builds its index anew.
- **Orbit Notify**: Folded groups in My activity stay folded, the list stays when a refresh fails, and My activity can stay in a window of its own.
- **Orbit Notify**: The keywords of a day count every page that holds a word, the info buttons of the statistics explain the numbers again, and the figures beside the heatmap follow while you watch.
- **Orbit Notify**: **Remind tomorrow** reminds you also of a to-do that you opened before, once on all your devices. **Retry** shows a banner that the system refused before.
- **Orbit Notify**: The inbox is up to date as soon as you open it, its Comments tab shows the number of unread comments from the start, and comments you have read stay read. When an action fails, the card says why in your language.
- **Orbit Split View**: When a move of several items, an Undo or a Restore stops halfway, also because Obsidian quits, you can still undo what was moved and repeat the rest. Names given since then stay, and a Restore never moves another note that has the name by then.
- **Orbit Split View**: Relative links and pictures of notes that you move or archive keep working, code samples stay as they are, and Undo gives back the original links.
- **Orbit Split View**: The settings, the section rules and the change history outlast a damaged file and a quit while saving. One damaged line in the history no longer turns off Undo and Restore.
- **Orbit Split View**: Section rules and hidden items follow a folder when you rename, move, archive or bring it back.
- **Orbit Split View**: The list and number of pages to review match Board, and a double click on **Approve** approves one page.
- **Orbit Split View**: On Obsidian 1.16.2 each pane shows one toolbar again, without Obsidian's own as an extra row. Sorting works also when Files opens late, and a new note stays in the pane where you made it.
- **Orbit Diagrams**: The full-size view shows a diagram in its colors again on Obsidian 1.15 and later; its shapes were black.
- **Orbit Diagrams**: Changed settings show in open notes at once, and a damaged settings file is kept. The first diagrams after the start have their **Copy image** and **Open full size** buttons too.
- **Orbit Diagrams**: A folder map in an open note follows new, renamed and deleted folders.
- **Orbit Diagrams**: A copied diagram keeps its proportions, and heatmaps keep their colors in themes with mixed colors.
- **Orbit PDF**: A settings file that cannot be read no longer stops Orbit PDF and is no longer replaced by the defaults. When the options cannot be saved, the export goes on and a notice says so.
- **Orbit PDF**: The exported file has the paper, colors and margins you chose last, also when you press Export at once. Orbit PDF says so when a file was not written, and a disk that fills up no longer leaves a PDF that cannot be opened.
- **Orbit PDF**: Chinese characters such as 文, 高 or 页 can be found and copied from an exported PDF, also in Songti, Heiti and Hiragino. The file used to name another character in their place.
- **Orbit PDF**: Tables of many columns fit the page with their last column and border, and on Obsidian 1.16 tables keep their distance to the text.
- **Orbit PDF**: One long page stays one page when the note holds a wide table with many rows. The last rows used to go to a second page.
- **Orbit PDF**: Properties look as in the note, with colored tags, icons and working links. A link inside an embedded note leads to the embedded heading.
- **Orbit PDF**: The export dialog fits Obsidian 1.16 and narrow windows, and the preview draws every page in view on small paper.
- **Orbit PDF**: A font typed by name is used also when its name holds signs, for example M+ 1p, and a page range may use full-width digits, such as ２－３，５.
- **Orbit PDF**: After you turn Orbit PDF off, Obsidian's own export opens again. From a note in its own window, the save dialog opens over that window.
- **Orbit Projects**: A published note takes along no comment, property, query (Dataview, Bases, Tasks), path of the vault or address of this computer, also when a comment surrounds code or has no end. Other code, formulas and links to the web stay as you wrote them.
- **Orbit Projects**: When `Orbit/projects.json` cannot be read, Projects keeps the connected folders and saves nothing over the file. A folder belongs to the repository it was connected to last, and stays connected when you rename or move it in Obsidian; notes used to go on to the old repository.
- **Orbit Projects**: A comment that you are typing stays while the item loads, you open another one or close the tab, and when GitHub refuses it. A double click posts one comment, opens one issue and creates one task.
- **Orbit Projects**: Publishing a note again updates its issue instead of opening a second one, also after a lost connection, a rename or a publication from another device. Before a new note replaces the issue of a deleted one with the same name, Projects asks.
- **Orbit Projects**: **Publish current note** says where the note went, how many pictures, embedded notes or queries stayed behind, or why it did not work. Words that are not saved yet are included.
- **Orbit Projects**: Lists load when you open Projects, and an item shows all its comments, files and commits instead of the first 30. Checks belong to the newest commit.
- **Orbit Projects**: When something cannot be read, Projects says why in one sentence and keeps the list, instead of showing it as empty. Renamed repositories are followed.
- **Orbit Projects**: The GitHub CLI is found where Homebrew installs it, also when Obsidian was started from the Dock, and a new login is used without a restart.
- **Orbit Projects**: The state of an issue or a pull request reads 进行中 or 已关闭 in Chinese, no longer 打开, and Notify shows the same words. Notify also drops the rows of a repository that is no longer connected.
- **Orbit Cards**: Switching, resizing and refreshing a card changes only its own link: links in code blocks, formulas, comments and properties, titles you wrote and text you are typing stay.
- **Orbit Cards**: A saved card stays when its page cannot be reached, also when you refresh it. Offline mode stops requests that are under way and loads no pictures.
- **Orbit Cards**: A card that gets no answer ends with **Retry** after 20 seconds, and an address is looked up only once you have stopped typing it. A click on the edge of a card no longer writes a width into the note.
- **Orbit Cards**: Web cards show the whole title and summary, also of Chinese pages in GBK, and GitHub's own pages, such as `github.com/features/…`, get a card. With Projects connected, a refreshed GitHub card shows the current title and state, and says when the issue is gone.
- **Orbit Cards**: Reading view shows cards as Live Preview does, with the width that the note gives them.
- **Installer**: An update goes through also when you changed the scan scope in Board; 0.0.10 and 0.0.11 refused such a vault. The installer reads the scan scope only when `--exclude` adds to it.
- **Installer**: An update also updates Orbit Projects and Orbit Cards where they are installed, without `--with-network`; until now they stayed on their old version. The option is still needed to install them for the first time, and an update turns neither of them on.
- **Installer**: A vault of version 0.0.1 is refused and stays as it is, and the installer says what to do: install 0.0.9 first, start Obsidian once, then install this version. 0.0.10 and 0.0.11 removed the old plugin and left its records behind.
- **Installer**: A vault from which Orbit in Obsidian Team was uninstalled can be used, also when settings of it were left behind.

### Notes

- **Orbit in Obsidian Personal**: Update all your devices before you work on two of them at once. A device on 0.0.11 can still show only one of two changes that were made to a task at the same time, and an older state or place of a comment.
- **Orbit in Obsidian Personal**: Each device now writes its own record of what it archived. Earlier records are still read, but a device on 0.0.11 cannot restore what a device on 0.0.12 archived.
- **Orbit in Obsidian Personal**: There is no button yet that restores what **Archive note safely** or **Archive safely…** archived: ask an agent to restore it, or move the page out of the archive by hand.
- **Orbit Notify**: The first start moves the notices from your agents out of the plugin's settings file into a file of this device, and none is lost. A device on 0.0.11 that shares the settings file no longer shows them.
- **Orbit Split View**: If the change history of an earlier version still lies in its old folder, the first start moves it into `Orbit/data/explorer/`, damaged lines included.
- **Orbit PDF**: **One PDF for each note** never replaces a file that is in the folder already: the new file gets a number. Exporting the same folder again therefore adds files.

## 0.0.11 — 2026-12-08

Orbit in Obsidian Personal 0.0.11 lets you copy a passage of a comment or a whole comment as Markdown and lets an agent adapter retry a reply safely; it also fixes locating comments in the history, the comment store, page review titles in narrow sidebars, copying embedded images in Diagrams, the Split View fold button and structure selection.

### Added

- **Orbit in Obsidian Personal** (`orbit-personal`), **Orbit Notify** (`orbit-notify`): Comment text can be selected to copy a passage, and **Copy comment** copies a whole comment or reply as its original Markdown from the margin card, the thread or a notification.
- **Orbit in Obsidian Personal** (`orbit-personal`): `comment.reply` takes an optional lowercase UUIDv4 `requestId` with `expectedTopicHeads` and `expectedSourceHash`, so an agent adapter can retry a reply on the same device without writing it twice or under another agent's name; reusing the ID for another writer, text or target returns `CONFLICT`.

### Fixed

- **Orbit Split View** (`orbit-split-explorer`): The hidden fold button at the start of a pane's head no longer keeps its room, so the folder icons start at the edge; it still appears when the pointer nears the head's left edge or it gets keyboard focus.
- **Orbit in Obsidian Personal** (`orbit-personal`): In structure selection, Left from a list item that is its list's only item reaches the section; it used to select that list, which covers the same lines, so the selection seemed not to grow.
- **Orbit in Obsidian Personal** (`orbit-personal`): Locating a comment skips history snapshots whose text is unavailable, so an unreadable final snapshot no longer keeps the editor busy retrying the same comment.
- **Orbit Notify** (`orbit-notify`): Page review titles and folder paths wrap to the width of a narrow sidebar, including names without spaces.
- **Orbit in Obsidian Personal** (`orbit-personal`): The comment store no longer sets aside a month folder or a temporary write file as an unreadable comment file, and forgets a set-aside file once it is deleted.
- **Orbit Diagrams** (`orbit-diagrams`): Right-clicking embedded non-PNG/JPEG images (SVG, WebP, GIF, AVIF, BMP, TIFF) and choosing **Copy image** now rasterizes them at 2× resolution to valid PNG bytes before writing to the clipboard via shared `orbit-core/ui/image-clipboard.js`, fixing Obsidian 1.15's "Unable to copy to your clipboard" error; Mermaid, Pele and heatmap diagrams also gain one-click 2× PNG **Copy image** buttons in both the corner toolbar and Full View modal.

## 0.0.10 — 2026-12-04

Orbit in Obsidian Personal grows to eight plugins (six offline core + two optional network add-ons) while cutting its five original plugins' source footprint by over 40%: structured JSONL task storage with an inline detail pane, a single-user Choice Log, single-user Document Lifecycle with an automatic attachment registry, offline Diagrams, standalone Orbit PDF, and optional Personal Projects and Link Cards — all inside the single `Orbit/` store folder with zero accounts or team wording.

### Highlights

- **Structured Task DB & Master-Detail Board**: New tasks live in per-device JSONL files under `Orbit/data/tasks/<YYYY-MM>/local--<device>.jsonl` (legacy `Orbit/任务.md` migrates losslessly once); Board adds an inline task detail pane beside list/table/board/whiteboard layouts, a **Choices** tab, a **Comments** tab, and shared router navigation.
- **Choice Log**: Capture personal choices, trade-offs, options, conclusions, and optional revisit reminders under `Orbit/data/choices/<uuid>.json`, embed them in notes via ` ```orbit-choice ` blocks, and review due revisits in Board and Notify.
- **Document Lifecycle & Attachment Registry**: Check backlinks, linked tasks, and referenced attachments before archiving or restoring notes (no Git required), backed by `Orbit/data/attachments.json` and orphan detection.
- **Six Offline Core + Two Optional Network Plugins**: `orbit-diagrams` (offline Pele + Obsidian Mermaid rendering, zero Kit CSS) joins the six default offline plugins; `orbit-projects` (GitHub repository PR/Issue dashboard and sanitized publications in `Orbit/projects.json` and `Orbit/data/publications/`) and `orbit-tweet-card` (rich link cards with Fake-IP `198.18.0.0/15` refusal, zero Kit CSS) are opt-in via `install.mjs --with-network`.
- **Standalone Orbit PDF**: Orbit PDF now works even when Orbit in Obsidian Personal is turned off, falling back to Obsidian's UI language and reading its own bundled kit.

### Added

- **Orbit in Obsidian Personal**: Structured Task DB (`Orbit/data/tasks/`), Choice Log (`Orbit/data/choices/`), Document Lifecycle & Attachment Auto-Registry (`Orbit/data/attachments.json`, `Orbit/data/doc-meta.json`), shared `OrbitRouter` (`app[Symbol.for("orbit.shared.v1")].router`), and expanded Agent Bridge operations (`choice.*`, `lifecycle.*`, `document.*`, `comment.query`, `comment.capture`, `comment.add`, `comment.edit`, `comment.resolve`, `comment.reattach`, `comment.open`).
- **Orbit Diagrams** (`orbit-diagrams`): Renders Mermaid and Pele diagrams cleanly in Reading view and Live Preview without carrying any UI Kit stylesheet.
- **Orbit Projects** (`orbit-projects`, optional `--with-network`): Personal repository workspace stored in `Orbit/projects.json` with GitHub Issue/PR status, inline diff/comment inspection, sanitized publication snapshots in `Orbit/data/publications/`, and a Notify inbox provider.
- **Orbit Cards** (`orbit-tweet-card`, optional `--with-network`): Turns X/Twitter and web links into clean offline-cached cards with strict private/Fake-IP network refusal and zero UI Kit CSS.
- **Orbit Notify**: `registerProvider` / `ProvidedRows` API for plugin sections (including Choice Log revisits and optional Projects alerts), async buffered activity/stats writes, row-signature diffing, and lazy per-tab refresh.

### Fixed

- **History & Comments**: Isolated cross-note history text cache keys (`path\0id`, `BUG-280`), fixed `GitSource.follow()` so HEAD watching awaits repo discovery (`BUG-281`), wired history-followed anchors into `CommentInterface` refresh and reveal (`BUG-282`), fixed UTF-8 byte-length checks in File recovery and cyclic `relatedpath` termination in Obsidian Sync (`BUG-300`), and eliminated duplicate `file-menu` listeners and duplicate `orbit-personal:loaded` events (`BUG-283`, `BUG-297`).
- **Tasks, Reviews & Markdown**: Fixed local timezone dates and strict `YYYY-MM-DD` due-date validation (`BUG-295`), serialized `WorkspaceService` writes and cleanup (`BUG-293`), wrote review frontmatter before emitting reminders (`BUG-294`), removed double HTML escaping in `safe-markdown.js` (`BUG-301`), fixed `Private/` and `Archive/` vault filtering (`BUG-101`, `BUG-291`), and completed `Orbit/README.md` (`BUG-296`).
- **Board, Notify, Split View, PDF & Add-ons**: Resolved 68 bugs across Round 1, Round 2, and live hidden Obsidian E2E: eliminated ReDoS on pathological HTML in Notify (`BUG-279`), fixed stale waiting-review stats (`BUG-285`), Board Reviews stale-row removal (`BUG-284`), Notify comment mark-read-after-reveal (`BUG-290`), `reveal.js` / `reviews-panel.js` DOM & timer leaks (`BUG-299`), PDF open-ended page range `"3-"` (`BUG-286`), PDF CSS cache invalidation (`BUG-287`), PDF `/tmp` preview close race (`BUG-288`), PDF pop-out DOM & language sync (`BUG-298`), OC-25 standalone PDF (`BUG-302`), Split View review/storeReady/layout/command fixes (`BUG-292`), lazy i18n catalog thunks (`BUG-289`), `ensureFolder`/`plainTitle` deduplication (`BUG-304`), `install.mjs` Personal `orbit-projects` support (`BUG-305`), repository clone paths in README (`BUG-303`), plus Round 2 & live-E2E hardening across Task DB UUIDv4/CRLF/concurrency, Choice Log live blocks, Git-free Lifecycle `vault.rename` archiving and attachment attribution, Notify choice reminders & accessible comment rows, PDF print-ready/cancel guards, Diagrams SVG ID isolation, Projects XSS/safe-HTML/host guards, and Cards IPv6/DNS-rebinding SSRF + cache guards.

## 0.0.9 — 2026-12-04

Your notes get comments and a history: you and your agents comment on any passage, every note shows its comments in a margin with a button for its history, and the history page lays out every version that Git, Obsidian Sync or File recovery keeps. A short guide opens once in a new vault.

### Highlights

- **Comments**: Select a passage, or use structure mode for a whole paragraph, list, code block, table, formula or image, and write in the margin beside it. Reply, edit, resolve, reopen and delete in the thread; the Comments sidebar lists a note's threads with filters.
- **History**: **Show the history of this note** opens one timeline of the versions that Git, Obsidian Sync and File recovery keep, with the detailed comparison of Orbit in Obsidian Team's edit history.
- **Agents**: Agents comment, reply, resolve and reopen for you through the request channel; their comments carry the tags @Harness/Model and @Agent, yours show 你 (You).

### Added

- **Orbit in Obsidian Personal**: Comments on notes, kept as one file per change under `Orbit/data/comments/`, so two of your devices never write the same file. A thread follows its note when you rename or move it in Obsidian. A note you put into the trash, or that Git or Obsidian Sync takes away and brings back, keeps its threads, also when it comes back to the place it had before an archive move. Commands **Comment on selected source text** (Mod+Shift+M), **Comment on a structure** (Mod+Shift+K), **Comment on active document**, **Show comments in the sidebar** and **Show comments in the margin**.
- **Orbit in Obsidian Personal**: Every note has a comment margin with two page buttons, its comments and its history; in a narrow pane the margin folds into the two buttons.
- **Orbit in Obsidian Personal**: The history page of a note: Git commits (also across renames) and the changes not committed yet, Obsidian Sync's versions, and File recovery's snapshots, in one timeline with each version's source and a filter by source. A note without versions says what would give it one. Open it from a note's menu, the file explorer's menu or the command list.
- **Orbit in Obsidian Personal**: A getting started guide opens once in a vault where Orbit in Obsidian Personal starts for the first time: the plugins that arrived and your first steps. It never interrupts an update; **Open the getting started guide** and **Getting started** in the settings open it again.
- **Notify**: A **Comments** tab lists the comments and replies your agents write on your notes, unread first, with the passage and its place; **Reply** answers as you, **Resolve** resolves, and a click opens the note with the passage selected.
- **Orbit in Obsidian Personal**: Structure selection combines blocks into one comment: Shift-click, a drag or Shift with an arrow key adds blocks, Left selects the enclosing list, callout or section, and a click no longer ends the selection.
- **Orbit in Obsidian Personal**: A ribbon button opens the Comments sidebar and focuses it, and Notify's bell now focuses its tab too.
- **Orbit in Obsidian Personal**: The right sidebar holds Notify and the Comments sidebar by default, added once on each device, and Backlinks, Outgoing links and Outline no longer come back at every start; one you open on purpose stays.
- **Orbit in Obsidian Personal**: A quote in a comment card renders from the note's current text, so a table keeps its header, a callout its title and an image shows, and a long quote opens in place with a click, Enter, Space or **Show the whole passage**, also beyond 4,000 characters.
- **Orbit in Obsidian Personal**: A comment follows its passage through the note's history in Git, Obsidian Sync and File recovery: a rewritten passage keeps its comment, a text selection whose words are rewritten away stays on its whole block, and one chip says **Changed since the comment** or **Following ended**; **Show changes** compares the passage then and now, and **Edit history since then** opens the note's history page from the comment's version.

### Changed

- **Orbit in Obsidian Personal**: The installer still refuses a vault that runs Orbit in Obsidian Team's Orbit Comments, now that Orbit in Obsidian Personal keeps comments of its own.
- **Orbit Split View**: The dividers between the panes and the pane marks leave the tab order while a dialog, a menu or a suggestion list is open, so Tab stays in the dialog. A reveal in a pane scoped to another folder switches the pane and shows the item.
- **Board**: In **New task**, the subtask row's **Add** is no Tab stop until a title is typed; Enter in the title adds as well.
- **Notify**: In the **Comments** tab, **Send** under a reply waits until something is written.
- **Board, Notify, PDF**: A row of tabs too narrow for its tabs pages to the next hidden tab with its arrows.
- **Orbit in Obsidian Personal**: The structure frame stays put while the page scrolls, rests, resizes or splits and stands off the text with a thin border and a calm tint, the comment button appears after every structure selection, a note embed or a third-level list item is selected as one structure, and the bar of a commented structure sits beside the text.
- **Orbit in Obsidian Personal**: The head of the Comments sidebar is two rows: the note's title, then the state filter, the toggles **Mine**, **Agents** and **Detached** and a search that opens in place; in a narrow sidebar the toggles move into the ⋯ menu.
- **Orbit in Obsidian Personal**: With the Comments sidebar open, a note's history and comments buttons stay where they are when the pointer comes near them, and the comments button then opens the sidebar.
- **Orbit in Obsidian Personal**: A comment whose passage was removed, or rewritten in a note without a history, shows as detached with its original passage instead of being placed on nearby unrelated text, and a thread whose note no longer exists opens with its stored passage and says that the note is gone.
- **Orbit Split View**: The button that folds a pane is hidden until the pointer nears the left of the pane's head or it has keyboard focus, and stays shown on a folded pane.
- **Developers and agents**: New requests `comment.threads`, `comment.thread`, `comment.select`, `comment.post`, `comment.reply` and `comment.state`, with Orbit in Obsidian Team's parameters, answers and error codes; a write names the agent (`{"harness", "model"}`) and changes take the `expectedHeads` they read. Comment records use Orbit in Obsidian Team's one format (writers, origin and range in every record).
- **Developers and agents**: Orbit in Obsidian Personal starts one program, `git`, and only with read commands, to read a note's history; the build refuses `child_process` in any other module or bundle. The comment interface comes from the shared `orbit-core/comments` with a Personal adapter, and the bundle carries exactly the shared modules that `docs/design.md` lists.
- **Developers and agents**: `comment.threads` with a `path` that names a note's earlier path (before a rename or an archive move) finds its threads, which report the note's current path.
- **Developers and agents**: The shared core is synced from Orbit in Obsidian Team's integrated tree. The offline tests grow from 64 to 105, and hidden end-to-end scenarios in `e2e/` cover the history page, comments, the guide, the margin, the thread view and the update from 0.0.8.
- **Developers and agents**: The event `orbit-comments:open-thread` with `{ topicId, path }` opens the note at a thread and shows its card in the Comments sidebar; the shared core is `orbit-collab` 9df24a1f's (Orbit in Obsidian Team 0.1.0-dev.19), and `orbit-core/collab/identities.js` joins the shared modules that `docs/design.md` lists.
- **Developers and agents**: `comment.thread` and `comment.threads` report the following in `anchor.follow` (`state`, `rule`, `since`, `changed`, `widened`); Orbit in Obsidian Personal backs the shared seam `registerHistorySource` with a provider over its history (`historyVersionSource` in `plugins/orbit-personal/src/history-source.js`) that the shared follower reads in chunks of at most 32 versions after a checkpoint, which each device keeps per thread, and the hidden scenario `follow` checks a paragraph rewritten across two Git versions.

### Notes

- **Coming from 0.0.8**: Install this version with its `install.mjs` over 0.0.8. Your tasks, reviews, to-dos, Split View state and settings stay as they are, the store's layout does not change, and nothing under `Orbit/` is rewritten. Going back to 0.0.8 still works; it ignores `Orbit/data/comments/`.
- Every note takes comments, in archive and private folders too; only Orbit's own files under `Orbit/` take none.
- Obsidian Sync's versions are read through Obsidian's own Sync plugin, whose interface is not public; this was checked against Obsidian 1.15, not with a real Sync account.
