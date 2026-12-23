# Orbit in Obsidian Personal

English | [简体中文](./README.zh-CN.md)

Orbit in Obsidian Personal is a set of eight Obsidian plugins for one person's vault. It keeps your tasks, your choices and your comments, shows the history of a note, collects what waits for you, and lets your agents work with all of it. Six plugins work offline. Two more read from the web and are installed only when you ask for them.

Every task, choice, review and notice in it is yours, so nothing names a person: there are no accounts, no assignees and no authors, and an `@name` in a note is plain text. The vault does not have to be a Git repository. Syncing stays with whatever you use already, such as Obsidian Sync.

**Current version: 0.0.12.** What changed in each version is in the [changelog](CHANGELOG.md).

| Plugin | In Obsidian's list | Uses the web | What it does |
| --- | --- | --- | --- |
| `orbit-personal` | Orbit in Obsidian Personal | no | Keeps the records behind the other plugins: tasks, choices, reviews, reminders, comments, the history of notes, archiving, the properties of notes and the requests of agents |
| `orbit-board` | Orbit Board | no | Your tasks as a list, a table, a board or a whiteboard, the checkboxes of your notes, and tabs for choices, reviews and comments |
| `orbit-notify` | Orbit Notify | no | To-dos with system banners, notices and comments from your agents, what changed in the vault, and statistics |
| `orbit-split-explorer` | Orbit Split View | no | The file explorer with a section for your notes and one for your agents' files |
| `orbit-diagrams` | Orbit Diagrams | no | Mermaid diagrams in the colors of your theme, heatmaps and folder maps |
| `orbit-pdf` | Orbit PDF | no | Exports a note to a PDF that looks like the note on screen |
| `orbit-projects` | Orbit Projects | yes, optional | Connects folders of the vault to GitHub repositories |
| `orbit-tweet-card` | Orbit Cards | yes, optional | Shows links to X posts, GitHub and web pages as cards |

## Requirements

- Obsidian desktop 1.14 or newer.
- Node.js 22.19 or newer, to build and to install. There are no other dependencies.
- A vault without the Team edition (Orbit in Obsidian Team). The installer refuses a vault that has Orbit Sync, Orbit Decisions, Orbit Comments or Orbit Identity installed. A vault from which they were uninstalled can be used, also when their settings were kept.
- No folder of your own named `Orbit` at the top of the vault: the plugins keep their files there.
- Git, only if you want to see commits in the history of a note.
- For Orbit Projects: a GitHub login, through the GitHub CLI (`gh auth login`) or through Git.

This version was tested on macOS with Obsidian 1.16.2. It was not tested on Windows, on Linux or on a phone, nor with a real Obsidian Sync account.

## Install

Download `orbit-personal-0.0.12.zip` from the [release](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases/tag/orbit-personal-v0.0.12), unpack it, and run the installer in its folder:

```sh
node install.mjs "/path/to/your vault" --enable
```

Or build it from a clone of this repository:

```sh
cd "Orbit-in-Obsidian/Obsidian/orbit-personal"
node build.mjs
node install.mjs "/path/to/your vault" --enable
```

Then restart Obsidian. The options of the installer:

| Option | Effect | Without it |
| --- | --- | --- |
| `--enable` | Turns the installed plugins on at the next start of Obsidian | Turn them on in **Settings → Community plugins**, Orbit in Obsidian Personal first |
| `--with-network` | Installs Orbit Projects and Orbit Cards as well | Only the six offline plugins; these two are still updated if they are installed |
| `--projects <folder>` | Board offers the subfolders of this folder as projects of a task | Board offers the folders at the top of the vault |
| `--exclude <folder>` | Leaves out the checkboxes of the notes in this folder; repeat it for several folders | No folder is left out |
| `--from <folder>` | Where the built plugins are | `dist/` |
| `--config <name>` | The name of the vault's configuration folder | `.obsidian` |

The installer copies three files for each plugin (`main.js`, `manifest.json`, `styles.css`) into `<vault>/.obsidian/plugins/<id>/`. It keeps your settings and changes no note.

It changes the vault in one step: if anything fails, the vault stays as it was. If a file cannot be put back, the installer names it and keeps the original; close Obsidian and run it again, and it puts that file back first. An installation that was cut off is taken back and repeated in the same way.

Without Node.js, copy the plugin folders from `dist/` into `<vault>/.obsidian/plugins/` yourself and turn them on.

### Updating

Run the installer of the new version on the same vault and restart Obsidian. Orbit Projects and Orbit Cards are updated too where they are installed, without `--with-network`; an update does not turn them on. With Obsidian Sync, update one device first and let it finish syncing before you start the others.

- **From 0.0.2 to 0.0.9**, the first start takes your tasks from `Orbit/任务.md` and its quarter pages into `Orbit/data/tasks/`. Text of your own in these pages stays there.
- **From 0.0.1**, the installer changes nothing and tells you the way: install 0.0.9 first ([all releases](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases)), start Obsidian once, then install this version. Only versions up to 0.0.9 move the records of 0.0.1.

## What you get

### Getting started

At the first start in a vault, a short guide shows the plugins that arrived and your first steps, each with a button that takes you there. It opens by itself once, and not after an update. Open it again with the command **Open the getting started guide** or in the settings of Orbit in Obsidian Personal.

### Tasks

Open Board with its icon in the ribbon or with the command **Open board**.

- **New task** asks for a title and takes a description, a status, a priority, a due date, a project, labels and a cycle. Once the task exists, its details also take subtasks, tasks that block it, related tasks and related documents.
- A task has one of six states: Backlog, To do, In progress, In review, Done or Canceled. It can also be archived.
- Board shows the tasks as a list, a table, a board or a whiteboard. You can group, sort, filter and search them. These choices stay on the device.
- Click a task to open its details beside the list. **Save** writes only the fields that you edited. If the same field was changed elsewhere in the meantime, Board shows you the newer value first, and a second **Save** keeps yours. If you close the details with unsaved text, **Undo** brings the text back for ten seconds.
- **Delete task** in the details removes the task at once, without a question and without Undo.
- When two of your devices change different fields of one task, both changes stay.
- The documents linked to a task follow when you rename or move them in Obsidian.
- **Export visible items to Canvas** in the menu ⋯ writes up to 200 tasks into a canvas in `Orbit/画布/`.

**Checkboxes of notes** adds the checkboxes (`- [ ]`) of your notes to the tasks. A checkbox has a title and one of three states: open, done or canceled. Ticking or renaming it in Board changes only its line in the note and keeps its block ID. Checkboxes in code, formulas and hidden text are left out. A checkbox with more than 300 characters can be ticked in Board, but renamed only in its note. With the Tasks plugin turned on, ticking a repeating checkbox adds the next one; without it, tick it in the note. A click on a checkbox opens its note.

### Reviews

A page waits for your review when its properties hold `status: review`. Your agents set that with a request, or you set it yourself.

| `status` | `orbit_review` | Meaning |
| --- | --- | --- |
| `review` | absent, `pending`, or `approved` from an earlier round | Waits for your review |
| `review` | `changes-requested` | You asked for changes; the page waits for its writer |
| `review` | `revised` | Revised; waits for your review again |
| absent | `approved` | Approved, with the date in `orbit_reviewed` |

The **Reviews** tab of Board, the to-dos of Orbit Notify and the review list of Split View show these pages. **Approve** and **Request changes** take one click. They change only these properties and leave the text alone. Obsidian itself writes them, so a list such as `tags: [a, b]` may be written one item per line, as when you edit a property in Obsidian. Archived pages are not under review.

### Properties of notes

Orbit gives your notes one set of properties, so that they mean the same everywhere:

| Property | What it holds | Example |
| --- | --- | --- |
| `added` | The day the note was written or came into the vault | `2026-12-13` |
| `updated` | The day its content last changed | `2026-12-23` |
| `Agent` | The agent that wrote it, as program and model; absent in your own notes | `Pi · Opus 5.6` |
| `Types` | What kind of page it is: `Guide`, `Plan`, `Design`, `Meeting`, `Report`, `Content`, `Board`, `Note`, `Changelog`, `Log`, `Research` or `Summary` | `Research` |

`Types` also decides where Split View lists a page: `Log` and `Changelog` among the logs, `Research` and `Summary` among the agent docs, every other type among the ordinary pages.

Nothing changes until you ask for it:

- **Normalize document properties** puts the open note in order and tells you what changed.
- **Normalize all document properties** looks through the vault and lists every change before it makes one. The settings of Orbit in Obsidian Personal open the same window under **Document properties**. Press **Apply** to change the notes.
- **Undo the last change of document properties** takes the last of these runs back, and used again, the one before it. Orbit keeps the last 50 runs, also after a restart. A note that you moved to another folder meanwhile is found there under its name. A note whose properties changed since then, or whose file is in use, stays as it is and is named.

This is what a run does to the properties of a note:

- **Other names become the names above**, in any capitalization. The value moves along:

  | Becomes | From |
  | --- | --- |
  | `added` | `created`, `captured`, `created_at`, `created at`, `date created`, `date_created`, `creation date`, `creation_date`, `date added`, `date_added`, `创建`, `创建日期`, `创建时间`, `添加日期`, `添加时间` |
  | `updated` | `modified`, `updated_at`, `updated at`, `modified_at`, `date modified`, `date_modified`, `last modified`, `last_modified`, `lastmod`, `last updated`, `last_updated`, `更新`, `更新日期`, `更新时间`, `修改日期`, `修改时间` |
  | `Agent` | `agents`, and `agent` when the value names a program and a model with a `·` between them |
  | `Types` | `type`, when every value is one of the types above |
  | `aliases`, `tags`, `cssclasses` | `alias`; `tag` and `标签`; `cssclass` |

- **Dates become `YYYY-MM-DD`**, lists get one item per line, and the properties stand in one order. If `updated` is missing, it takes the date of `added`.
- **The tags `orbit/log` and `orbit/agent`** become `Types: Log` and `Types: Research`.
- **Tags that say nothing new go.** That is a tag which, in every note that has it, only repeats a word of the title, a folder, the agent or the type, and which no text, query or base of the vault uses. The window has them switched on already; switch one off to keep it. Within a note, `codex` also goes when `codex/start` is there.

Your own properties and all other tags stay, unless you switch them on in the window to remove them. A value that Orbit cannot read for certain, such as the date `13.12.2026`, stays as you wrote it.

Orbit never touches the text of a note, templates (the folders of Templater and of Obsidian's Templates plugin), archived notes, files that you excluded in Obsidian, hidden folders, its own folder `Orbit/` and Excalidraw drawings. A note also stays as it is when its properties cannot be read for certain: a property stands there twice, a comment stands among them, or Obsidian itself cannot read them. The window names these notes. A note without any properties gets none.

### History of a note

**Show the history of this note**, in the menu of a note and among the commands, puts the versions of a note into one timeline, the newest first. You see the words that were added and removed and the properties that changed, in one column or side by side, and **Highlight in the note** marks them in the note. The versions come from what keeps them already:

- **Git**: every commit that changed the note, also under earlier names, and **Not committed** for what changed since the last commit. The vault can be the repository or a folder in one. Orbit only reads Git and never writes into the repository.
- **Obsidian Sync**: the versions that Sync keeps, also under earlier names.
- **File recovery**: the snapshots of Obsidian's core plugin on this device.

Each version names its source, and you can show one source alone. A note without any version says what would give it one. The page lists the newest 300 versions and says so when there are more. It does not compare a note over 1 MiB. A comment is marked at the version that was current when it was written.

### Comments

You and your agents can comment on a passage: a sentence, several paragraphs, a heading with its section, an image, a formula or a code block as a whole, or the whole note. Every comment starts a thread that you both can answer, resolve and reopen. A comment of an agent carries the tags `@<program>/<model>` and `@Agent`; yours say **You**.

- Select text and press the button beside it, or use **Comment on selected source text** (Mod+Shift+M). With **Comment on a structure** (Mod+Shift+K) you choose a whole paragraph, list, table, image, formula or code block with the arrow keys and press Enter. **Comment on active document** comments on the whole note.
- The margin to the right of a note shows its comments beside their passages. The two buttons at its top open the comments and the history. In a narrow pane only the buttons stay.
- **Show comments in the sidebar** lists the threads of the note: **Unresolved**, **Resolved** or **All**, and among them **Mine**, **Agents** or **Detached**.
- After you delete a comment, **Undo** brings it back for eight seconds, in the margin, the sidebar and the thread. After that, a comment without replies leaves the lists. **Copy comment** copies the whole comment as Markdown.
- The **Comments** tab of Orbit Notify lists the newest comments of your agents, up to 100. There you can reply, resolve, or click one to go to the passage.
- The comments of a note go with it when you rename or move it in Obsidian. A note that comes back from the trash, from Git or from Sync has its comments again.
- When the passage is rewritten, Orbit looks in the history of the note for where it went. If it cannot tell, the comment is **Detached** and stays in the list.
- When two devices change the same comment, both changes count. Only when the text differs, or one device deleted what the other edited, does Orbit show you both versions and ask.

A comment has at most 20,000 characters. Archived notes and notes in private folders take comments too. Orbit's own files take none, and neither does a note whose path holds one of the characters `\ : * ? " < > | #` or a name that begins or ends with a dot.

### Choices

A choice records what you had to decide: the options with their pros and cons, what you picked, why, and when to look at it again.

- **New choice** starts one in the **Choices** tab of Board. **Insert choice record** starts one in the open note: if a list is selected, its items become the options. The note then holds a small block that shows the choice as a card.
- A choice is **Still open**, **Settled** or **Archived**. It has 2 to 20 options.
- A choice with a revisit date becomes a to-do three days before that date.
- The linked notes of a choice follow when you rename them.

### Archiving

**Archive note safely**, in the menu of a note and among the commands, moves the note into `Archive/<YYYY-MM>/`. In Split View, **Archive safely…** does the same for folders and for several files.

- A folder stays whole, and relative links and pictures in the archived notes keep working.
- A task or choice goes into the archive with the last of its notes and comes back with the first.
- To bring a page back, move it out of the archive, or let an agent restore it. Tasks and choices come back either way.
- They also come back when another program moves the page back to its old place, or when a page that an agent deleted comes back from the trash, as long as the file is unchanged.

Split View has a second entry, **Archive (keep the folder path)**. It keeps the folders of the file inside the archive and has Undo, but leaves tasks and choices as they are.

Orbit also keeps a list of the attachments of the vault and of the notes and canvases that use them, in `Orbit/data/attachments.json`. An agent can use it to find attachments that nothing uses.

### To-dos and banners

The bell in the ribbon opens the panel of Orbit Notify. It has three tabs:

- **To-do**: tasks that are due within three days or overdue, pages that wait for your review, and choices to revisit. A task without a due date is not listed.
- **Notices**: what your agents sent. A notice stays for 30 days, on the device that received it.
- **Comments**: what your agents commented and answered.

Something new raises one system banner; click it to open the task or the page. A task that is due raises its banner again each day until it is done. **Remind tomorrow** puts a to-do off by a day on all your devices, and **Archive** takes it off the list. The settings of Orbit Notify turn banners off, send a test banner and choose where a click opens.

### My activity

**Open my activity** opens a tab with what changed in the vault: notes created, edited and deleted, attachments added, and your tasks and reviews. A note that was only renamed or moved is not listed. Choose the time (since your last visit, today, 7 days or 30 days), group by day, source or folder, show one source alone, and search the titles. A click opens the note.

The list tells two sources apart:

- **Me**: what you change in Obsidian on this device. Orbit takes a change for yours when you typed in that note in the last 30 seconds, when a new note opens within 5 seconds, when you add, rename or delete a file right after a key press or a click, or when a save follows a button that you press with the mouse or the keyboard, such as a task ticked in Board. Notes whose properties you put in order count as yours too.
- **Outside**: everything else, that is agents and other programs, your sync tool, and what changed while Obsidian was closed.

This is a guess from the time of a change, not a record of who wrote what. The log holds paths, times and kinds of change, never your text, and goes back 120 days. Each device keeps its own.

### Statistics

**Statistics**, the second half of My activity, shows the last 7, 30 or 90 days or the last year. Click a day in a chart or in the table to see that day alone.

- **Figures**: words you wrote, pages edited, note changes, words from outside, tasks done and reviews, each compared with the period before.
- **Charts**: a heatmap of the past year, a trend, related folders, active folders, keywords, active hours, writing sources, an overview of the vault, how the score works, and a table by day that **Copy as CSV** copies.
- **Edit layout** lets you move, resize and remove the tiles, **Add widget** brings one back, and **Restore default** brings the first board back.

The **activity score** runs from 0 to 100 and has five parts. A part reaches half its points at a quarter of its weekly reference, and all of them at the reference:

| Part | Points | What counts | Weekly reference | At most per day |
| --- | --- | --- | --- | --- |
| Writing | 40 | words you added | 5,000 | 3,000 |
| Outside | 10 | words added from outside | 30,000 | 10,000 |
| Reviews | 15 | approvals and requests for changes | 5 | – |
| Tasks | 20 | tasks completed, and half of the tasks created | 8 | – |
| Rhythm | 15 | active days | 5 | – |

An active day is a day on which you changed a note, created or completed a task, or took a step in a review. The score shows how much you put in, not how good the work is.

How words are counted:

- In a note that is open, or among the 64 that were opened or changed last, the words that changed count. In other notes, the difference between the number of words before and after counts.
- A moved paragraph adds nothing. Properties, hidden text and the targets of links never count. Excalidraw drawings have no words.
- **Keywords** count pages, not how often a word was written. A word shows when at least three pages hold it, or when the name of a page does.

Each device counts for itself, and the numbers of your devices are not added up. The days before the first run come from the activity log and have no words. Orbit keeps about 400 days.

### Split View

Orbit Split View shows the file explorer in panes over the same folders: **Human** for your notes, in an upper and a middle pane, and **Agent** for the files of your agents. No file has to move for that.

- A file belongs to the Agent section when it is an `AGENTS.md`, when a rule names it or its folder, or when its property `workspace` says `agent`. `workspace: human` brings a note back. `Orbit/` is always in the Agent section.
- Drag a file from one section to the other, or use its menu. A note gets the property `workspace`; a folder or another file gets a rule.
- A row of icons holds your folders at the top of the vault. You choose the folders and their icons in the settings. Hidden files show in the Agent section; the settings change that too.
- **Logs** and **Agent docs** are lists of their own. The property `Types` or a rule puts a page there. **Set as log** and **Set as agent doc** in the menu write `Types`. The older tags `orbit/log` and `orbit/agent` are still read.
- **Show the pages waiting for my review** lists them in place of the files, with **Approve** and **Request changes** beside each.
- **Undo the last section change** and **Show the history of section changes** take moves back. The history is kept for 24 months.

### PDF export

**Export to PDF** in the menu of a note, in the File menu and among the commands opens Orbit PDF in place of Obsidian's own export. The file explorer offers it for a note, several notes and a folder.

- **The same look.** The PDF uses your theme, your snippets and your fonts, in the layout of Reading view. Styles that a theme keeps for printing are left out unless you turn them on.
- **A true preview.** The window shows the finished PDF and makes it again after each change. Click a page to start there and Shift-click a page to end there, or type a range such as `2-5, 8`.
- **Paper.** A3 to A5, B5, Letter, Legal, Tabloid, a size of your own, or one long page; margins; a scale, or **Same lines as the note**.
- **Header and footer.** Three places each, for the title, the date, the page number or your own text.
- **Links.** Headings become bookmarks. Links to headings and footnotes work inside the file, links to other notes open in Obsidian, and links to the web stay.
- **Page breaks.** Headings stay with their text. Pictures, tables and code stay on one page where they fit. Wide tables and formulas shrink to the page.
- **Chinese, Japanese and Korean text.** The text is in the file, and you can search and copy the characters that you wrote.
- **Several notes** become one PDF or one PDF each. One PDF for each note takes whole notes, without a page range, and never replaces a file: the new one gets a number.
- An embedded Base is printed without its buttons.

A script can export without the window: `app.plugins.plugins["orbit-pdf"].exportFile("Folder/Note.md", "/path/note.pdf", { pageSize: "A5", pageRange: "2-5" })`.

Orbit PDF writes nothing into your notes and also works alone, without the other plugins.

### Diagrams

- Mermaid diagrams take the colors and the font of your theme and fit the width of the note. In Reading view, each has the buttons **Copy image** and **Open full size**.
- A `heatmap` code block draws a table of numbers as colors:

  ````md
  ```heatmap
  title Hours of reading
  columns [Mon, Tue, Wed]
  row Morning [1, 2, 0]
  row Evening [2, 1, 3]
  ```
  ````

- An `orbit-folders` code block shows the folders at the top of the vault with the number of their files.
- **Redraw diagrams** draws everything again.

### Orbit Projects

Orbit Projects lists the pull requests and issues of a connected GitHub repository that were updated last, with their comments, changed files, checks and commits.

- **Bind folder** connects a folder of the vault to a repository. The connection follows when you rename the folder.
- From the list you can comment, approve, request changes, add labels, close, reopen, open an issue, and create a task on Board.
- **Publish current note** opens an issue with the text of the note, and from then on updates that issue. Hidden comments, properties, queries (such as those of Dataview, Bases and Tasks), links to notes and pictures of the vault stay behind, and links to other programs on your computer become plain text. Notes in a folder named `Private`, `私有` or `私人` are not published, unless you connected that folder itself. That also holds when a default repository takes all other notes.
- Orbit Notify shows the pull requests that wait for a review, and My activity the latest news.

For the login, Orbit Projects asks the GitHub CLI (`gh auth token`), then Git (`git credential fill`), then Obsidian's secret storage (`orbit-projects-token`).

### Orbit Cards

- An address that you paste on an empty line becomes a card, and one that you paste inside a line becomes a short link. The address of an X post alone on its line is always shown as a card.
- **Switch card / link** changes one into the other. Drag the right edge of a card to set its width, from 280 to 900 pixels.
- In the note a card is a normal link: `[Name|520](https://example.com "card")`. Orbit Cards changes only links alone on their line, never examples in code, formulas, comments or properties, and never a title that you wrote yourself.
- Cards are saved on this device: the last 300, read again after 12 hours. **Refresh cards in note** reads them again at once. **Toggle cards offline mode** stops all requests; saved cards then show without pictures.
- Addresses in your own network are never opened.

## Commands

The command palette shows the name of the plugin before each command.

| Plugin | Commands |
| --- | --- |
| Orbit in Obsidian Personal | **Show the history of this note**, **Insert choice record**, **Archive note safely**, **Normalize document properties**, **Normalize all document properties**, **Undo the last change of document properties**, **Comment on selected source text**, **Comment on a structure**, **Comment on active document**, **Show comments in the sidebar**, **Show comments in the margin**, **Show my reminders**, **Make text wider**, **Make text narrower**, **Reset text width**, **Open the getting started guide**, **Rebuild caches** |
| Orbit Board | **Open board**, **New task**, **New choice**, **Refresh board** |
| Orbit Notify | **Open notifications**, **Open my activity**, **Mark all notices as read**, **Send test banner** |
| Orbit Split View | **Show Agent section**, **Move current file to Agent section**, **Move current file to Human section**, **Move the current file to…**, **Show logs**, **Show agent docs**, **Show the pages waiting for my review**, **Switch between split and unified view**, **Fold/unfold upper pane**, **Fold/unfold middle pane**, **Fold/unfold Agent pane**, **Undo the last section change**, **Show the history of section changes**, **Save the current split** |
| Orbit Diagrams | **Redraw diagrams** |
| Orbit PDF | **Export the current note to PDF**, **Export the current note to PDF with the last options** |
| Orbit Projects | **Open Orbit Projects**, **Bind folder**, **Publish current note** |
| Orbit Cards | **Switch card / link**, **Refresh cards in note**, **Toggle cards offline mode** |

## Settings

- **Orbit in Obsidian Personal**: the language of all plugins (Simplified Chinese or English), the guide, the reminders, the window for the properties of all notes, and the width of the text. The slider for the width is in the status bar, and each device keeps its own width. A note can set its own with the property `editor-width` (0 to 100). The slider is inspired by [Editor Width Slider](https://github.com/MugishoMp/obsidian-editor-width-slider) by MugishoMp (MIT).
- **Orbit Board** has no settings page. **Scan scope…** in its menu ⋯ chooses the folders whose checkboxes are read. `projectRoot` in its `data.json` is the folder of the installer's option `--projects`.
- **Orbit Notify**: **Show system banners**, **Show previews in banners**, one switch each for **Page reviews** and **Agent notices**, **Banner test**, and **When you click a notification**.
- **Orbit Split View**: the layout, the folders and icons of the panes, hidden file types and hidden items, the property and the rules for the Agent section, the archive folder, and the history.
- **Orbit Diagrams**: **Orbit theme**, **Fit to space** and **Full-size button**.
- **Orbit PDF**: **Replace Obsidian's own export**, and **Extra CSS for the PDF**. All other options are in the export window, which remembers what you used last.

## Agents

An agent reaches the plugins through `agent.mjs`, which is in `dist/` of the release. It needs Obsidian's command-line tool `obsidian` and Obsidian running with the vault:

```sh
node agent.mjs --vault "<vault name>" --path "/path/to/your vault" --input request.json
```

A request is one JSON object of at most 1 MiB, with the name of the request in `operation` and its fields beside it. The answer is printed as JSON. If a request is refused, the program prints the code and the reason and ends with 1. No request takes the name of a person.

### Tasks and reminders

| Request | Fields | Answer |
| --- | --- | --- |
| `workspace.query` | `status`, `priority`, `archived`, `path`, `text`, all optional | `items` (each with `id`, `nativeKind`, `source`, `heads`, `values`), `total`, `revision` |
| `workspace.scan` | – | Reads the tasks and the notes again: `items`, `diagnostics`, `quarantined` |
| `task.create` | `values` with at least a `title` | The task |
| `task.update` | `id`, `patch`, `expectedHeads` (the `heads` of the task as you read it) | The task |
| `task.toggle` | `id`, `expectedHeads` (optional) | The task, done or to do again |
| `task.link`, `task.unlink` | `taskId`, `path` of a note, `expectedHeads` (optional) | The task |
| `history.query` | `id`, `limit` (50) | The changes of a task, newest first |
| `reminders.list` | – | The to-dos |
| `scope.get`, `scope.set` | `watchedFolders`, `excludedFolders` | The folders whose checkboxes are read |
| `workspace.canvas` | `ids` (1 to 200 tasks), `title` | `path` of the canvas, `count` |
| `workspace.migrate` | `path` of a task list of 0.0.2 to 0.0.9, `dryRun` | `tasks`, `keptText`, `stats`, `applied` |
| `board.layout.get`, `board.layout.set` | `nodes` | The positions on the whiteboard |

The fields of a task are `title` (at most 300 characters), `description`, `status` (`backlog`, `todo`, `in-progress`, `in-review`, `done`, `canceled`), `priority` (`none`, `low`, `medium`, `high`, `urgent`), `due` (`YYYY-MM-DD`), `labels`, `project`, `cycle`, `parentId`, `related`, `blockedBy`, `links`, `note`, `rank` and `archived`. A field that no task has is refused. For example:

```json
{"operation":"task.create","values":{"title":"Read the paper","due":"2026-12-28"}}
```

### Reviews and notices

| Request | Fields | Answer |
| --- | --- | --- |
| `review.request` | `path` | Sends a page for review, or reports it as revised if changes were requested |
| `review.revised` | `path` | Reports a page as revised |
| `review.approve`, `review.changes` | `path`, `expected` (the state you saw, optional) | The page after the step |
| `review.list`, `review.get` | –, or `path` | `path`, `title`, `state`, `reviewed`, `updated`, `waiting`, `next` |
| `notify.review` | `summary` (at most 200 characters), `paths` and `tasks` (at most 20 each), `key` | `id`, `status`; the same `key` or the same content is a `duplicate` |
| `notify.list` | – | `todo`, `notices` |
| `notify.read` | `ids`, `read` (`true`) | `updated` |
| `notify.stats` | `days` (7, 30, 90 or 365), `keywords` (`false` leaves them out) | The statistics as the board shows them |

### Choices

| Request | Fields | Answer |
| --- | --- | --- |
| `choice.list` | `status` (`open`, `settled`, `archived`), `note`, `task`, `includeDeleted` | `items`, `revision` |
| `choice.get` | `id` | `item` |
| `choice.create` | `title`, `options` (2 to 20, as text or as `{label, pros, cons}`), `context`, `chosenId`, `rationale`, `priority`, `revisitAt`, `links` (`notes`, `tasks`, `choices`) | The choice |
| `choice.update` | `id`, `patch` with the same fields | The choice |
| `choice.conclude` | `id`, `optionId`, `rationale` | The choice, settled |
| `choice.archive` | `id`, `archived` (`false` brings it back) | The choice |
| `choice.delete`, `choice.restore` | `id` | `deleted`, or `item` |

### Archive and attachments

| Request | Fields | Answer |
| --- | --- | --- |
| `lifecycle.impact` | `path` or `paths` | What an archive would touch: `targets`, `backlinks`, `tasks`, `choices`, `comments`, `exclusiveAttachments` |
| `lifecycle.archive` | `path` or `paths`, `to` (a folder inside the archive), `dryRun` | The same, with `applied`, `operationId`, `moves`, and in `failed` what stayed |
| `lifecycle.restore` | `path` (this page or folder) or `operationId` (the whole archive), `dryRun` | `operationId`, `restored`, `applied`, `failed` |
| `document.delete` | `path` or `paths`, `dryRun` | As `lifecycle.archive`; the files go into the trash that you chose in Obsidian |
| `lifecycle.scan` | – | The list of attachments: `assets`, `updatedAt` |
| `lifecycle.health` | – | `attachments`, `orphans`, `operations`, `updatedAt` |
| `lifecycle.collect` | `dryRun` (`true`) | `orphans`; with `false` it moves the attachments that nothing uses into `Archive/Attachments/<YYYY-MM>/` |

`document.archive`, `document.restore`, `document.attachments` and `document.health` are other names of `lifecycle.archive`, `lifecycle.restore`, `lifecycle.scan` and `lifecycle.health`.

### Properties for agents

**When you create a note**, write `added` and `updated` with today's date, `Agent` with your program and model, and one `Types` from the [list above](#properties-of-notes). Add no tags of your own: the title, the folder and `Types` say what a page is about.

```yaml
---
added: 2026-12-23
updated: 2026-12-23
Agent:
  - Pi · Opus 5.6
Types:
  - Research
---
```

| Request | Fields | Answer |
| --- | --- | --- |
| `document.normalize` | `path`, `dryRun` (`false`), `set` (`added`, `updated`, `Agent`, `Types`), `removeTags`, `removeFields` | `path`, `dryRun`, `changed`, `written`, `changes`, `kept` (values that were not clear), `others` (the person's own properties) |
| `document.normalizeAll` | `folder` (the whole vault), `dryRun` (`true`), `removeTags`, `removeFields` | `dryRun`, `notes`, `changed`, `written`, `names`, `tags`, `fields`, `rows` |
| `document.undoNormalize` | – | `restored` (how many notes), `skipped` (their paths) |

- `document.normalizeAll` only looks unless you send `"dryRun": false`. `rows` lists each note that changes, or that stays because its properties cannot be read (`refused`) or are not clear (`kept`).
- Without `removeTags`, the tags that say nothing new go; `[]` keeps them all. `removeFields` removes properties of the person, so ask first. The properties that Orbit or Obsidian uses cannot be removed, and neither can any whose name begins with `orbit_`.
- `set` also gives properties to a note that has none.

```json
{"operation":"document.normalize","path":"Notes/Plan.md","set":{"updated":"2026-12-23","Types":["Plan"]}}
```

### Comments for agents

| Request | Fields | Answer |
| --- | --- | --- |
| `comment.threads` | `path`, `state` (`open`, `resolved`, `all`), `writer` (`agent`, `human`, `any`), `document` (`live`, `deleted`, `any`), `since`, `limit` (50, at most 100), `cursor` | `threads`, `next`, `total`, `revision` |
| `comment.thread` | `id` | `thread` |
| `comment.select` | `path`, `selector` | The passage it finds, without writing: `quote`, `startLine`, `endLine`, `documentHash` |
| `comment.post` | `path`, `selector`, `text`, `agent` | The new thread |
| `comment.reply` | `threadId`, `parentId`, `text`, `agent`, `expectedHeads` | The thread |
| `comment.state` | `id`, `resolved` or `deleted`, `agent`, `expectedHeads` | The thread |

Every request that writes names the agent, `"agent": {"harness": "Claude Code", "model": "Opus 5.5"}`, and Orbit records the comment as written by that agent. `expectedHeads` are the `heads` of the comment that you answer or change, as `comment.thread` gave them. If the comment changed since, the request fails with `CONFLICT`: read the thread again. `comment.threads` leaves out a thread in which everything is deleted; `comment.thread` still returns it.

A selector chooses the passage:

| Selector | Passage |
| --- | --- |
| `{"quote", "prefix", "suffix", "occurrence"}` | An exact quote |
| `{"start": {"quote"}, "end": {"quote"}}` | From one quote to another, across paragraphs and headings |
| `{"lines": {"from", "to"}}` | Whole lines |
| `{"heading": [titles]}` | A heading with its section |
| `{"block": {"kind", "heading", "occurrence"}}` | An image, a formula, a code block or another structure as a whole |
| `{"document": true}` | The whole note |

A selector that fits several places fails with `ORBIT_COMMENT_SELECTOR_AMBIGUOUS` and names them; one that fits none fails with `ORBIT_COMMENT_SELECTOR_NOT_FOUND`. For example:

```json
{"operation":"comment.post","path":"Notes/Plan.md","selector":{"start":{"quote":"First paragraph"},"end":{"quote":"Late delivery"}},"text":"Is the budget final?","agent":{"harness":"Claude Code","model":"Opus 5.5"}}
```

These six requests have the same fields and answers in Orbit in Obsidian Team, so one agent works in both editions. `comment.query`, `comment.capture`, `comment.add`, `comment.edit`, `comment.resolve`, `comment.reattach` and `comment.open` are what the interface itself uses. What they write counts as written by you, so an agent does not use them.

**Sending a reply twice.** An agent that may have to repeat a reply, for example after a timeout, adds three fields to `comment.reply`: `requestId`, a new lowercase UUIDv4; `expectedTopicHeads`, the `heads` of the first comment of the thread; and `expectedSourceHash`, the `documentHash` from `comment.select`. Sent again on the same device with the same ID, thread, parent, text and agent, the reply is not written a second time, even if the note changed since. The ID of another reply is refused with `CONFLICT`. So is a first attempt when the note or one of the two comments changed, when the thread is resolved, or while comment files have not arrived or cannot be read. Only the Personal edition knows these three fields.

### Projects, cards and upkeep

| Request | Fields | Answer |
| --- | --- | --- |
| `projects.list` | – | `projects`, `connected` |
| `projects.set` | `repo`, `folder`, `name`, `branch`, `isDefault`; `remove` disconnects | `projects` |
| `projects.status` | – | `connected`, `source`, `projectsCount`, `publicationsCount`, `lastSync` |
| `cards.switch` | `path`, `line` or `url`, `mode` (`card`, `link`) | `path`, `line`, `url`, `mode` |
| `cards.resize` | `path`, `line` or `url`, `width` | `path`, `line`, `url`, `width` |
| `cards.refresh` | `url`, or `path`, or nothing for the open note | `refreshed` |
| `diagnostics.recent` | `limit` (100, at most 500), `level`, `plugin`, `event`, `since` | The last diagnostic records |
| `diagnostics.stats`, `diagnostics.flush` | – | The state of the records and their file; `written` |
| `maintenance.rebuild` | – | Reads everything again: `rebuilt` |

## What it writes in your vault

Orbit keeps its files in one folder at the top of the vault. What you may open is at the top of that folder; what only the plugins read is in `Orbit/data/`.

```text
Orbit/
  store.json                               marks the folder as Orbit's
  README.md                                says what the folder holds
  projects.json                            the folders connected to GitHub
  画布/                                     canvases exported from Board
  data/
    tasks/<YYYY-MM>/local--<device>.jsonl  your tasks
    history/<YYYY-MM>/<device>.jsonl       what changed in them
    choices/<id>.json                      your choices
    comments/<YYYY-MM>/<id>.json           one file for each comment and each change to it
    attachments.json                       the attachments and the notes that use them
    publications/<id>.json                 which note belongs to which GitHub issue
    scope.json                             the folders read for checkboxes, once you chose them
    explorer/<YYYY-MM>/<device>.jsonl      the history of Split View
    state/<name>--<device>.json            read marks, reminders, archive records
    state/whiteboard--<device>.jsonl       the positions on the whiteboard
```

- **Two devices.** Tasks, history and state are written into files that carry the ID of the device, and every change to a comment is a new file. So two devices do not write into the same file, and your sync tool has nothing to merge. Choices, `scope.json`, `projects.json`, `publications/` and `attachments.json` are single files that every device may write.
- **Your notes** change only when you or an agent acts on them through Orbit: a checkbox that is ticked or renamed in Board, a step of a review, the properties that Orbit normalizes, `workspace` and `Types` from Split View, an address that you paste as a card, a card that is switched or resized, the block of a choice that you insert, and the relative links of a note that is archived or moved in Split View. Obsidian itself updates the links to a note that moves. Orbit writes nothing into a note in which you only type.
- **`.split-explorer`**, at the top of the vault, holds your rules for the Agent section. It is the only file of Orbit outside `Orbit/`.
- **`.obsidian/plugins/`** holds the settings of each plugin (`data.json`) and what belongs to this device alone: diagnostics, saved cards and GitHub lists, the activity log with the statistics, the notices of your agents, and what Undo needs for the last change of properties. A settings file that cannot be read is kept as `data.unreadable-….json` before anything replaces it.
- The history of tasks and of Split View is kept for 24 months.

No file holds the name of a person or an account. A comment of an agent holds its program and model.

The six offline plugins send nothing. Orbit in Obsidian Personal starts one other program, `git`, and only to read. Orbit Projects starts `gh` and `git` for the GitHub login.

## Limits

- Board reads every note that Obsidian's index shows with a checkbox. Of the notes that the index does not know yet, it reads the 5,000 changed last. A note over 2 MiB is set aside. The status bar says when something was left out.
- `Orbit/`, hidden folders, archive folders (`Archive`, `Archives`, `Archived`, `归档`) and the files that you excluded in Obsidian (**Settings → Files and links → Excluded files**) are not read for checkboxes.
- What happens while Obsidian is closed is not followed by tasks, choices and comments: when a note is renamed then, a link to it keeps the old path. The activity log sees such a rename only when the size and the time of the file stayed the same.
- On a second device, let your sync finish before you turn the plugins on. With Obsidian Sync, the first start waits for it by itself, for at most a minute.
- As long as one of your devices still runs 0.0.11, it can lose one of two changes made to the same task at the same time.
- File recovery keeps its snapshots under the name that a note had, so they do not follow a rename.
- The versions of Obsidian Sync, the snapshots of File recovery and the PDF export use parts of Obsidian that are not public. A new version of Obsidian can change them. Orbit PDF handles 1.15.0 to 1.16.2. Headers, footers and the color of the page need an Obsidian installer with Electron 33 or newer.
- On macOS, the PingFang fonts stand in a PDF as outlines. Choose another font, such as Songti SC, if you need a regular one.
- The plugins are made for the desktop app. On a phone, Obsidian syncs the files but Orbit is not tested there.

## Development

[The design](docs/design.md) holds the rules of the product and the formats of its files. [The development guide](docs/development.md) explains how to change, check and release it.

## Uninstall

Turn the plugins off and delete their folders in `<vault>/.obsidian/plugins/`. Delete `Orbit/` and the file `.split-explorer` if you no longer want your tasks and records. Your notes stay as they are; the properties, the links with `"card"` and the blocks of your choices in them do no harm.

## License

[MIT](../../LICENSE) © 2026 Orbit Labs.
