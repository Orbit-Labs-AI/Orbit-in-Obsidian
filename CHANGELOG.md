---
added: 2026-12-29
updated: 2026-12-30
---

# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

All notable changes to Orbit in Obsidian are recorded here, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Version rules and publishing steps live in [docs/releases.md](docs/releases.md).

Since `0.1.0-dev.24`, Orbit in Obsidian is one plugin (`orbit`). The changelogs of the separate plugins before it are linked under [Earlier release lines](#earlier-release-lines).

## [Unreleased]

### Changed

- The main action of a page is always the filled button at the right. On a page without a view switcher, filter counts appear on the line of its title just before the tools when space allows.
- The Orbit menu and the menu of a page title begin with Inbox, Board, Calendar and AlphainO.
- In the file list, only folders with an icon you chose stand in the head of a pane. The others appear when you point at it or focus it; on touch screens they are in its menu.
- Search shows each note once, with all its matching passages using the full preview width. The summary shows how many notes were searched and how.
- In an AlphainO question, each file that won’t be sent shows why beside its name.
- The message board shows at most two lines of each message and keeps recipients on one line. Write a message names its readers only when more people than the recipients can read it.
- Statistics draw a single measured day as a point and mark today as still being counted.
- Private chat erasure previews identify chat messages instead of showing internal keys. In Deleted you can schedule erasure in 1 hour and cancel it in Store and records before the deadline.
- Search shows which attachments it can read on this device and now finds text in BMP images on macOS and Windows.
- After a recovery notice disappears, you can still browse local file copies in Maintenance, preview text and confirm which version to restore.
- On computers using Git, verified maintainers can review a team plugin’s files and approve a build or remove its approval in Team settings.
- When it’s your turn to decide, you can save and revise a private suggestion without voting, settling the question or changing any tasks.
- Direct builds can include usage reporting only with an explicit HTTPS receiver. Reporting stays off until you opt in.
- The calendar keeps its controls on two lines and shows each task’s parent on one line. Dates use the same order in lists, calendars and task windows. Task windows distinguish assignment from completion, and the first-use privacy notice appears when you turn on **Only for me**.
- Swimlanes fold empty columns into strips. Board cards keep the day visible beside long names and show the parent on one line. A project table leaves out the project column unless you choose it.
- The task table keeps short status labels compact on tablets, so long names leave room for the due date. On computers, selection and folding share the margin beside the title.
- The dependency graph shows the full goal on its card. Names and dates stay on one line, and a narrow heading gives the due day once. Progress counts no longer push the facts down on touch screens.
- On supported computers, you can open local search setup from the results and keep searching by words if you cancel.
- **Who can edit** names the folder or note in its title and shows each rule in a row of its own. Agent settings say once which changes go ahead, which ask you first and what only people can do.
- Somebody you haven’t confirmed appears with the name they gave, or as an unconfirmed device, and with your local time. The button that confirms devices is there from the start and says what is missing.
- While a received change waits for your decision, its own action is the main one and **Sync now** becomes an icon.
- Setting up a team workspace keeps the Git address on one line. While Orbit asks who uses a device, no notice repeats the question.
- When an agent asks for permission, the window names the one change or says how many there are. Each change has its own box and shows what it would do in names and days instead of internal keys. A changed text opens as a comparison in place. **Allow** and **Don’t allow** stay in view while you read, and you can say what to do instead.
- When adding a memory, use **Add details** to set a start or end date. The dates stay out of the way until you set them.
- The template picker marks the selected template with a check, aligns blank counts on the right and previews text without Markdown syntax.
- In a page or dialog search, the same button clears the words first and closes the field when it is empty, just like Escape.
- **Why this file section?** and the messages shown when dragging files use the current pane name.

### Fixed

- On phones and tablets, you can take the current note or a file back out of a question to AlphainO.
- Windows whose content arrives late, such as Write a message and Create team space, move up instead of ending at the lower edge.
- Names in lists use the free space beside them. In the inbox and in Activity, a long name gives way so that what is asked or what happened stays readable.
- After a restart, only one search icon stands above the left sidebar.
- On phones, the number of comments on a whole note stands beside its title.
- Pickers begin with a choice you can make. A notice about two versions of a file goes when their comparison opens.
- When you move a tab into its own window, any dialog open in that tab moves with it and keeps the text you typed.
- Menus, dialogs and notices open in the window where you acted, even after moving a tab or opening Settings in a separate window. Closing a second window no longer causes errors from pending timers.
- When controls fill all four corners of Settings, the result of **Rebuild device caches** can appear along a free side.
- The citation dialog keeps its search label for screen readers without repeating it above the field.
- The Guide no longer offers a help button that leads back to itself.
- On a narrow screen, you can undo a sidebar reset without closing Settings.
- On the Sync page, **Set up Git sync** now appears as the main button below the explanation, aligned with its first word.
- In a decision, tables share the left edge and spacing of the surrounding paragraphs. The points for and against each option line up with the option text.
- The focus ring around the first control in a dialog is no longer cut off at the top.
- In History, the snapshot name field fills the space beside **Save snapshot**, and the button lines up with the text.
- Narrow dialogs give the title all the space up to the first tool before wrapping.
- Selection boxes stay inside the table. On phones, long parent names leave room for due dates, and the calendar shows the full date range and both navigation arrows. In the dependency graph, hover over a shortened name, focus the row or hold the name to read it in full.
- In a discussion, the buttons next to the author no longer overlap the steps below. Beside a short note, the first comment stays below the toolbar even when the top margin changes.
- When a team enforces edit rules, changes that arrive just after startup wait until Orbit can verify the rules. Sync shows the count, and the inbox explains what to do after ten minutes.
- When a team enforces edit rules and the record of the rules for an arriving change is missing or can't be read, the change waits, your text stays as it is, and Sync says why. Rules switched on by a maintainer who has since left the list keep counting for arriving changes.
- The zoom controls no longer cover the last node when you open a diagram or fit it to the window.
- Statistics now credit writing to the confirmed author and leave it out of member totals while the author is unknown.
#### Tasks, projects and lists

- In lists of facts, a name stays beside the first line of its value when the value takes several lines.
- Selecting a plain checkbox now points you to its date action on the board instead of a command that wasn’t in the palette.
- Tasks created before a team was formed now show the founder’s roles on other devices and count under the founder on the board.
- Closing an item now stops its live updates and releases the dialog. Reopening the same task no longer keeps a copy of every previous dialog in memory.
- Note links in lists and tables keep their full height when you change themes. Hover, focus or hold a card to read shortened details. At larger text sizes, adjacent editable words have separate touch targets.
- Lists of more than 60 people, projects, notes and other vault items open in a searchable picker. You can reach the last result without waiting for every row to appear.
- In portrait view, the dependency graph gives each task the width below its step heading. In task and project dialogs, the state sign also lets you finish or reopen a task, and overdue days read as in the list.
- Trash has one “Back to the tasks” button in the header. The footer still shows the deleted task count and lets you load older tasks.
- In task lists, long names stay on one line, and unassigned tasks no longer reserve an empty line. The day and the person stay close to the task title, even on a tablet, and a group heading adds no indentation.
- Phone dialogs show one or two tools beside the title unless the title is an editable field.
- If a list would open with only folded headings, it shows the first group you have not closed yourself.
- Today and List keep a task on one line when only its default status, date placeholder or normal priority would wrap.
- Move, Close and the other dialog tools now line up at different text sizes, with one button’s width between icon centers.
- When task details wrap on a phone, Add stays beside the last detail.
- Right after startup, new subtasks keep the parent task’s assignees and editors, and skipping a repeating task no longer triggers a false permission warning.
- Project leads and maintainers can now create a message rule beside **Automatic rules**, with a chosen event and an optional reminder.
- You can now edit approval stages, choose or upgrade a project’s template, approve or return a step and grant a permitted emergency exception with a reason and an expiry.
- In **Subtasks**, you can now create several subtasks at once from typed titles and selected open checklist steps, leaving completed and unselected steps in the description.
- From the editor menu or command palette, you can now make the reviewed version of a whole note a task or review an untick and a title change together on a linked task line.

#### Comments, messages, decisions and reviews

- When the review status and request cannot both fit above a note, the status shortens. Hover or focus it to see who asked.
- Expanding a review request in the Inbox shows the due date and message, when provided, without repeating who asked.
- Comment threads now keep names, times and counts on one line. The sidebar keeps the same order within a note in both views, and **Jump to latest** stays out of the way when the last reply is visible.
- On phones, the Comment button for selected text stays fully on screen.
- On phones, opening the keyboard to reply no longer hides the last comment behind a long dialog title. Swipe to read earlier comments or reach **Resolve** and **More**.
- Decision options show tables and lists beneath the first sentence instead of displaying Markdown punctuation.
- The recipient picker no longer suggests a teammate or an agent based on an unverified message byline.
- When a teammate joins under a name already on the team list and confirms a co-sender invitation, both the writer and the invitee now see the confirmation.
- In the margin and the sidebar, mentions in comment previews now show the same names as in the open thread.
- A press in the list behind @ takes the person or agent it was aimed at, also while more results arrive.
- While Orbit identifies a note, the sidebar no longer reports that it has no comments. It offers **Show the devices** only if a former device is waiting for confirmation.
- In narrow comment panes, the thread heading no longer covers the last line of the notice about an unconfirmed source.
- You can again edit your own comments, read earlier versions, and like or dislike a comment directly in the thread.
- **Like** and **Dislike** no longer stand under every comment. Point at a comment, or hold it on a touch screen, to react; a reaction that somebody has given stands beside the name and the time.
- **Ask for a reply** on a message now says so when there is nobody else to ask, instead of showing an empty list.
- You can now turn automatic folding of margin comments on or off for this device in **Writing and export**.
- In a team workspace you can ask people to reply before or after sending a message and invite co-senders who appear only after they confirm.
- Opening the list of notes awaiting review no longer freezes Obsidian.

#### Notes, writing and export

- Note history keeps every timestamp on the right and uses a source icon when no author is known. The comparison tabs are **vs previous** and **vs current**.
- After you delete a saved search, **Undo** in the notice now restores its name and filters.
- Searching selected text that contains a note link no longer reports an unmatched bracket.
- The zoom controls no longer cover the last node when you open a diagram or fit it to the window.
- You can now choose **Edit original…** on a standalone live embed and save changes to the source block without leaving the note.
- Orbit now recognizes links after an HTML code block even when a preceding character such as “İ” expands in lowercase.
- On phones, badge icons in Reading view no longer make the line taller.
- Typing now saves only the draft you are editing, even when you have many drafts. Replacing one draft with another saves both changes together.
- An empty reference lookup moves the cursor to the search field and asks for a title or identifier.
- Pasted BibTeX entries can now be saved and cited without losing the original citation key.
- Opening a folder or vault check now switches the note checks sidebar to the requested scope, even when it already shows a note.
- A PDF shows the title only once when the note starts with a matching top-level heading, and links to that heading still work.
- Orbit remembers the words you selected in reading view when you run a command from the command palette.
- In **Writing and export**, **Redraw** refreshes all open diagrams using the current theme and settings.
- Live folder maps now hide private folders and folders whose sharing status is unknown, even when you choose one as the starting folder.
- Set **Templates of folders** in Settings. Creating an empty note from the folder menu in Obsidian now opens the selected template for preview.

#### AlphainO, agents and connected programs

- Below an answer, each source icon lines up with its title. A change or availability notice starts under the title.
- You can now ask a colleague’s agent from a shared paragraph or private chat and open its reply there; only the question you confirm goes into the comment or message.
- The question box now shows how to connect a model account before prompting you to select a passage or write a question.
- Taking back an answer’s changes now skips edits you already undid in the task history instead of reporting that someone changed them later.
- If you undo an answer while Orbit is saving it, closing another pane of the same note no longer brings the answer back.
- When an MCP change takes more than 45 seconds, Orbit now returns the plan ID if available so a program can check progress without repeating the change.
- Disconnecting a program now cancels changes still waiting for your decision, even if the program timed out waiting for a reply.
- The model settings row and its dialog now share the name “This month’s usage”, and the action for editing a limit is “Change limit”.
- Agent permissions now explain which changes local tools can make immediately, when they ask first and which decisions only people can make.
- With Daily remote requests set to 0, Orbit now explains that every request from a colleague needs your approval, even from a trusted device.
- The vault care skill now tells agents to submit the exact property changes you previewed and wait for your confirmation in Orbit.
- Asking AlphainO about selected text opens the chat on the first press, shows progress while you wait and keeps the original passage even if you switch notes or change the selection.
- An open answer now updates its change count and button after an undo or redo in history, whether made here or synced from another device.
- On a computer, you can now add, check, edit and remove your own model servers in **Model and accounts** without connecting a hosted account.

#### Working in a team

- On a phone, the Members list shows each verified role below the name, aligned with its first letter.
- Team lists no longer scan unrelated devices for every byline. When the device list changes, Orbit looks up the writer again.
- In a team, a deleted file, a chosen passage and a search result no longer present an unproven person as the author: the first two name nobody, and the search result carries the same quiet sign that tasks and comments already have.
- When you forget memories or erase records in a team, the preview omits the name if Orbit cannot confirm who wrote a shared entry or comment that will stay.
- A team set up in Orbit keeps its administrator and maintainers when an older settings file arrives later through Git.
- In a team workspace, you can again create a note from a member’s card with a link to their board and up to 50 open shared tasks.
- In a team workspace, you can now follow or mute individual notes, tasks, projects and decisions on this device without missing direct requests.

#### Sync, devices and moving from an earlier version

- If a device will never sync again, you can now choose **Stop waiting** on the affected item and confirm. Later changes appear on all devices, and the item stays marked incomplete.
- The installer no longer tells people with a Team 0.0.1 vault to install Orbit Personal.
- Before the installer asks whether to install into a team's vault, it now names the vault.
- Updating Orbit’s `.gitignore` rules now keeps the enabled plugin list local unless Git already tracks it.
- A comment that somebody edits in a version from before dev.24 after your device has moved to Orbit gets its newer text the next time you import. Before, the import refused it and the old text stayed.
- Importing again no longer shows the person who reacted to a comment as the one who wrote it.
- In a team, when Orbit has started your device anew after a restored backup or a copied vault, **Identity and devices** lets you confirm your former device. The rules you made there apply again and the comments of your notes come back. Before, no page offered this.
- When two devices import the same shared note from dev.23 before syncing, Orbit no longer creates duplicate reviews and access rules or reports conflicts just because each device assigned a different note key.
- When teammates choose different versions of a file, Orbit now names each person only if their choice can be attributed to them.
- If Obsidian changes the plugin list during a switch, Orbit reads the new list and tries once more.

#### Statistics, activity and settings

- Statistics now credit writing to the confirmed author and leave it out of member totals while the author is unknown.
- In narrow panes, the daily statistics list once again shows words written instead of the number of reviews.
- Statistics shows today’s running count as a separate point. The daily average names the completed days it covers, including recorded zeros but not days without data.
- After scanning text with many different characters, Orbit still counts a word with a curly apostrophe, such as “it’s”, as one word instead of two.
- Settings now distinguish section headings from row names, wrap long choices and use the full pane on narrow desktops. The search prompt invites you to describe a problem, file counts omit empty sections, and AlphainO instructions use a plain text field.
- On other devices, Statistics now credits the team founder for tasks they created or finished before forming the team.
- [Activity](docs/guide/done.md) now adds Git history to local entries without reporting a false error. If the read times out, you can retry on the same page.

## [0.1.0-dev.24] — 2026-12-30

This is a development build. Try it in a test vault first, back up a real vault before you open it with this build, and read [what does not work yet](docs/release-notes/0.1.0-dev.24.md#known-issues-and-what-is-not-ready-yet).

### Added

#### One plugin

- One plugin, Orbit in Obsidian, replaces the 10 Team plugins and the 8 Personal ones. In a personal workspace it shows nothing about colleagues.
- The [installer](docs/install.md) `orbit-installer.zip` works offline and puts Orbit beside your earlier Orbit plugins without changing them. If your team shares its plugin list, the installer leaves the list alone and says how to go on.
- On a new device the window **Orbit is ready** opens once, says where to find Orbit and offers **Take the first steps**.
- The first time you open one of 14 parts of Orbit, a small card points at its main controls. You can replay it from the guide, which you now read inside Orbit, or turn off **Module guides on first entry** in the advanced settings of **General**.
- The sign **How this works** at the head of pages and windows opens the matching page of the guide.
- Orbit has a look of its own, light and dark. Your theme stays until you choose Orbit's look under **General**.
- Actions that can be taken back, such as deleting a task or a decision, happen at once and offer **Undo** in the corner.
- Under **Features** you can switch off what you don't use. Its notes and records stay.
- The community build contains nothing that sends usage data. A build made with `--usage` counts and sends only after it has shown [what is collected](docs/privacy.md#usage-data) and you have turned on **Send usage data**. Switching it off stops it at once and clears what has not been sent.

#### AlphainO and other agents

- [AlphainO](docs/guide/ask-agent.md) is an agent built into Orbit. Write `@AlphainO` in a note, comment or task, or open a chat. You can watch the answer appear, stop it, and undo what it put into a note.
- AlphainO works with your own API key from Anthropic, OpenAI, Google, DeepSeek, Moonshot AI, MiniMax, xAI, OpenRouter, Groq or Mistral, or with a model server of your own, which may run without a key. Keys stay in this device's keychain and are never synced.
- Before anything is sent, Orbit shows who receives it and what it may cost, and a [monthly limit](docs/guide/models.md) of 20 US dollars applies until you change it. The limit is an estimate: a model with an unknown price adds nothing to it, but stops as well once it is reached.
- On a computer where you are signed in to Pi, AlphainO can also answer with the models of your Pi subscription, without an API key and outside the monthly limit. This holds for your own questions only, not for phones, colleagues, automations or Swarm subtasks.
- Each member chooses their own Pi account for `@Pi` and AlphainO, and API accounts and model servers are kept apart by member and device. The Pi sign-in stays outside the vault.
- You can ask about selected text without naming an agent, or choose **Save and ask** in a task or decision. The model and its thinking level are chosen in the same place before you send.
- Each sentence of an answer links to the passage it rests on. Below the answer stands what AlphainO has read and what has changed since.
- An answer meant for a note appears at its place while it is written, and the file changes once, when the answer is complete. If Obsidian crashes in between, the unfinished answer is kept.
- As a Swarm, AlphainO can split a request into up to 12 subtasks, at most 2 levels deep, and give them to Claude Code, Codex, Antigravity and Pi as well. At most 4 run at once on a device, you can stop each of them, and one that fails says why.
- [Memory](docs/guide/memory.md) shows what your agents have noted, when, and from which source. You can correct an entry, take it back, keep it private, or check it and share it with the team; only its author can remove a shared entry.
- For each run of an agent, Orbit keeps a log and shows where the work stands.
- In a team workspace, your private chats can read your own private notes. Once an answer has read something private, it can no longer be put into a shared place.
- **New team chat** shares new questions and complete answers under each member's name. Sending again with the same key shows once, and only the member who started it can continue it or resolve conflicting copies. Text that holds a password, key or token is refused for a shared chat. Earlier chats, personal instructions, drafts and attachments stay private.
- In a shared comment or message you can [ask a colleague's AlphainO](docs/guide/others-agents.md), with the model you choose and without the private quotes of a note. It runs on the colleague's device and account once they have allowed it; after 20 requests a day, the device asks before each further one.
- Agents find 8 skills for working with Orbit and 3 for the formats of Obsidian: JSON Canvas, Bases and Obsidian Markdown.

#### Search

- [Search](docs/guide/find.md) finds notes, tasks and comments by their words and, on supported computers, by meaning with the local model EmbeddingGemma 2. Before the download you see license, size and free space; llama.cpp comes along if it is missing, and you can stop the download or remove the model later.
- For search by meaning you can also choose a model from Google or from a server of your own, and another one that ranks the results. Each use needs its own consent, and turning one off changes neither the other nor your chats.
- On macOS and Windows computers, search also finds Chinese and English words in pictures (PNG, JPEG, WebP, HEIC) and on scanned PDF pages, without sending anything away. On Linux, phones and tablets such files are found by name only.
- **Go on from the finds** under **Filter and sort** takes the search 1 or 2 steps further, along links, shared tags, headings and similar content, and says how each note was reached.

#### Tasks, decisions and projects

- A [task](docs/guide/tasks.md) can repeat on a schedule. Its window shows title, state and dates first and keeps the rest folded; a new task is due in one week unless you choose another day.
- The [dependency graph](docs/guide/plan.md) shows which tasks can start now, what each one waits for, and which chain of tasks decides when the goal is reached.
- The [calendar](docs/guide/calendar.md) shows tasks and decisions by month or week, narrowed to one project if you like, and you can move them to another day there.
- An [automation](docs/guide/automate.md) asks AlphainO each time you create a task, and it never approves anything in your place. Separate automatic rules, declared by a project lead or maintainer, post a message when their event happens, fire once per event and switch themselves off after three steps in a chain; a deadline only reminds and never approves.
- A project can follow a flow template: finishing a task, closing the project or publishing a note then waits for the named approvals, and Orbit says what is missing. A member named for emergencies can grant an exception for a limited time.
- Whoever asks for a [review](docs/guide/review.md) in a team can name seats, such as one person from development and one from maintenance, each filled by listed members, a group or the team's maintainers. Each approval fills one seat; the round's submitter, the person whose agent submitted it and agents fill no seat, and only people who can fill a waiting seat see the review in their inbox. A changed note has to be approved again, and reviews without seats keep the one-approval or everybody rule.
- A team decision can name its own tie-breaker. Otherwise the one that a maintainer has set for the team applies.

#### Notes, files and export

- A note can hold [interactive blocks](docs/guide/live-parts.md) such as buttons, charts and forms, for example a form that adds rows to a table. On a phone, hold a block to open its controls.
- A note can hold Mermaid diagrams, heatmaps and folder maps, with syntax checks that name the line and column of a mistake.
- A link can be [turned into a card or back](docs/guide/cards.md), and note properties can be previewed and tidied in batches, with undo for recent runs.
- A [template](docs/guide/templates.md) asks for what is to be filled in, shows a preview and creates the note together with its tasks. Any note can be saved as a template.
- [Citations](docs/guide/cite.md) are Markdown footnotes with a formatted bibliography. Your references are searched offline; a lookup online or in Zotero on the same computer is optional.
- **Check this note** finds [what is broken in a note](docs/guide/check-note.md), such as dead links and names that point to nobody, and proposes a repair. You can check a folder or the whole vault as well.
- Tasks, comments, decisions and other windows use the same writing field as notes, with Live Preview, suggestions and formatting. The @ list offers team members, skills and tools.
- In a personal workspace, a computer can now sync the vault with Git or use Git as a backup. Beside Obsidian Sync, Git serves as a backup only.
- Orbit now also settles [conflicts](docs/guide/two-versions.md) from Obsidian Sync. If a note was moved on one device and edited on another, its comments follow it and you choose between the two versions.
- **Erase for good…** in the **More** menu removes an item from Orbit's files, together with its comments and the passages that only they quote. Only a person can do this, it cannot be undone, and the window lists what Orbit cannot reach, such as Git history and copies on other devices. The store page also names any device that has not followed the erasure yet, with the kind of log and since when.
- [Export](docs/guide/export.md) writes Word and Markdown as well as PDF, now in team workspaces too, with all tools in one line above the preview. In a narrow window you switch between **Preview** and **Options**.
- When you work alone, you can export your own private notes, but inside the vault the file may only go into a private folder. In a team workspace, a private note cannot be exported.
- If a link, embed or picture leads to something private or missing, the export leaves it out and lists it as left out, without its title or path.

#### Team workspaces

- On a computer, **Set up a team workspace** under **General** turns a personal workspace into a team workspace. The vault has to be a Git repository with a remote; the window asks for the team name and your name, lets you choose an additional private folder, says what is missing and what later members will see, and refuses when Git is missing, unreachable or holds only part of its history, or when the repository already is a team workspace or holds private files. Confirming makes you the first super administrator and turns on Git sync.
- Members [join](docs/guide/join.md) with an invitation link or from the guide and have their devices confirmed. One super administrator appoints the maintainers, and a lost device can be removed from the list of devices.
- With **Enforce folder edit rules** on, rules are checked when you edit in the editor or on the board, resolve a conflict or publish, and on changes arriving through Git. Edits made on this device that break the rules are held on this device until permission changes; incoming changes that break them leave your file as it is until whoever looks after the folder compares both versions and chooses **Take it back** or **Keep it**.
- In a team, devices sign the records they write. A record whose author cannot be confirmed stays readable and is marked **Unproven**, but it does not count as a colleague's own and gives nobody any rights.
- Private content stays out of a team's Git, because Orbit excludes its private folders on each computer itself. Where it cannot confirm this, it refuses to save and says what to do; on phones, private content cannot be saved in a team workspace yet.
- Maintainers can recommend a value for a setting with **Suggest for team** or fix it with **Lock for team**, right beside the setting. Not every setting can be locked.
- If your team does not name authors automatically, **New note** can still [credit you](docs/guide/together.md) on a single shared note.
- In [**Maintenance**](docs/guide/lead-care.md), team maintainers can preview shared files that are no longer needed and remove the ones they approve in one Git commit.

### Changed

#### Coming from an earlier version

- Orbit needs Obsidian `1.15.0` or later.
- While an earlier Orbit plugin is enabled, the new Orbit stays asleep, so that the two never write at once. [Switch](docs/guide/earlier.md) from the status bar: the window names what is still missing before you press **Switch and reload**, and the earlier plugins stay installed.
- **Import records** brings over tasks with their completion dates, projects, comments, reviews, messages, card positions, edit rules and the earlier daily counts of tasks and words, and **Import old drafts on this device** what you had not sent.
- Earlier notices and their read marks come with **Import records**. Importing again adds no second entry and starts no agent; personal reports stay private, and only a confirmed recipient sees a late team notice in the inbox.
- Old decisions and their votes are not imported yet; they stay readable in their old files. An earlier approval does not count for the current text of a note.
- People named in earlier edit rules have to be confirmed before those rules give them access.
- Your keyboard shortcuts and PDF settings come along, including your own CSS and the choice of export window.
- Orbit now keeps its records in `Orbit-Ob/`. It copies its own records from `Orbit/` once and leaves the originals and your notes there as they are.
- One language setting holds for all of Orbit. Cards, diagrams and PDF export no longer have their own.
- Things have the same name everywhere now; a notice on the message board, for example, is called a message.

#### Board, inbox and comments

- The ribbon shows only the board, AlphainO and the inbox with its count. GitHub and export are in the menus and the command palette.
- The menu at the title of the board lists views, projects and the other pages, and **More** holds the actions for the open view. Decisions have one entry, which leads to their table and columns.
- Beside the views of the [board](docs/guide/board.md) stand the counts that need attention, such as **Overdue** and **Waiting**; press one to see only those. The columns of **Table** can be resized, and `/` opens the search.
- The whiteboard is now the board layout **Free arrangement**, and your cards keep their places.
- In lists, state and date stand at the right edge, and a row shows its actions when you point at it. On a phone, hold a row to open them, among them **Choose several**.
- On phones, **Send** and the field you are writing in stay above the keyboard.
- The ribbon, the [inbox](docs/guide/waiting.md) and the board show the same number of waiting entries, without those that are snoozed, put away or finished. Each entry shows its next step first and opens its excerpt on request.
- [Comments](docs/guide/comment.md) are one list that you filter by status, and from the margin you can follow a comment to each passage it belongs to. Text you have not sent survives a restart.
- The [message board](docs/guide/messages.md) shows a message only to the people and agents it concerns, with the replies below it.
- A message starts an agent when you name it under **To** or with `@`. Before sending you see who can read the message, choose the model or leave the agent as a reader only; withdrawing the message stops requests that are still open.
- **Group repeated notifications** can now be set in a personal workspace too, from 5 to 240 minutes.

#### Notes, sync and settings

- A note opened from a list uses the current tab; from the inbox, Ctrl, Cmd or a middle click opens a new one. **Fetch now** on the board syncs before it reloads.
- [Activity](docs/guide/done.md) returns at the next start if it was open. The guide, citations, note checks and memory keep their search text when you move or copy their tab or restart.
- In the [file list](docs/guide/panes.md) you choose the folders of each pane, fold panes or return to a single list, and no file is moved. In a team, your own member folder opens by itself.
- The [edit history](docs/guide/versions.md) of a note combines versions from Git, Obsidian Sync and Obsidian's file recovery and says what changed in each. Archive, delete and restore are in the file menu.
- When two conflicting versions carry no author, Orbit no longer guesses. It shows which one is in the file, and you choose **Keep what is in the file** or **Use the other version**.
- **Sync and backup** shows Obsidian Sync, Git sync and Git backup separately and counts open conflicts as waiting for your decision.
- Publishing to GitHub stops when Orbit cannot confirm that the note, its attachments, embeds and linked files are shared. Comments and reviews are checked for links into the vault before they are sent.
- Where a team [project](docs/guide/projects.md) publishes can be changed only by a maintainer on a confirmed device, and an agent has to ask first.
- A team [project](docs/guide/projects.md) can bind and publish to confirmed shared folders only, and its folder menu offers shared folders without checking whether a private folder exists or reading private content.
- [Statistics](docs/guide/numbers.md) explains how each of its 36 figures is counted and says when one is incomplete instead of showing 0. A total for several people appears only when at least 4 of them count, and leaves out whoever has withdrawn their writing statistics.
- **Forecast** estimates when open work will be done. Under **Metric pages** you put together pages of figures, which a maintainer can publish for the team.
- All [settings](docs/guide/settings.md) are in one place with a search. Each has its explanation and can be set back to its default, and the rarely used ones are folded under **Advanced settings**.
- An update now replaces all files of the plugin together, and goes back to the earlier version if that fails.
- Programs that work with Orbit from outside need the current names of its operations. The earlier ones no longer work; the reference lists [what is called differently](docs/reference/renamed.md).

#### Pages, lists and settings

- The main action of a page is always the filled button at the right. On a page without a view switcher, filter counts appear on the line of its title just before the tools when space allows.
- The Orbit menu and the menu of a page title begin with Inbox, Board, Calendar and AlphainO.
- In the file list, only folders with an icon you chose stand in the head of a pane. The others appear when you point at it or focus it; on touch screens they are in its menu.
- Search shows each note once, with all its matching passages using the full preview width. The summary shows how many notes were searched and how.
- In an AlphainO question, each file that won’t be sent shows why beside its name.
- The message board shows at most two lines of each message and keeps recipients on one line. Write a message names its readers only when more people than the recipients can read it.
- Statistics draw a single measured day as a point and mark today as still being counted.
- Private chat erasure previews identify chat messages instead of showing internal keys. In Deleted you can schedule erasure in 1 hour and cancel it in Store and records before the deadline.
- Search shows which attachments it can read on this device and now finds text in BMP images on macOS and Windows.
- After a recovery notice disappears, you can still browse local file copies in Maintenance, preview text and confirm which version to restore.
- On computers using Git, verified maintainers can review a team plugin’s files and approve a build or remove its approval in Team settings.
- When it’s your turn to decide, you can save and revise a private suggestion without voting, settling the question or changing any tasks.
- Direct builds can include usage reporting only with an explicit HTTPS receiver. Reporting stays off until you opt in.
- The calendar keeps its controls on two lines and shows each task’s parent on one line. Dates use the same order in lists, calendars and task windows. Task windows distinguish assignment from completion, and the first-use privacy notice appears when you turn on **Only for me**.
- Swimlanes fold empty columns into strips. Board cards keep the day visible beside long names and show the parent on one line. A project table leaves out the project column unless you choose it.
- The task table keeps short status labels compact on tablets, so long names leave room for the due date. On computers, selection and folding share the margin beside the title.
- The dependency graph shows the full goal on its card. Names and dates stay on one line, and a narrow heading gives the due day once. Progress counts no longer push the facts down on touch screens.
- On supported computers, you can open local search setup from the results and keep searching by words if you cancel.
- **Who can edit** names the folder or note in its title and shows each rule in a row of its own. Agent settings say once which changes go ahead, which ask you first and what only people can do.
- Somebody you haven’t confirmed appears with the name they gave, or as an unconfirmed device, and with your local time. The button that confirms devices is there from the start and says what is missing.
- While a received change waits for your decision, its own action is the main one and **Sync now** becomes an icon.
- Setting up a team workspace keeps the Git address on one line. While Orbit asks who uses a device, no notice repeats the question.
- When an agent asks for permission, the window names the one change or says how many there are. Each change has its own box and shows what it would do in names and days instead of internal keys. A changed text opens as a comparison in place. **Allow** and **Don’t allow** stay in view while you read, and you can say what to do instead. It says that something leaves Orbit only when it does: an export writes a file into this vault, and a change to a note happens there. Taking an answer back gives the same reasons for what has to stay.
- When adding a memory, use **Add details** to set a start or end date. The dates stay out of the way until you set them.
- The template picker marks the selected template with a check, aligns blank counts on the right and previews text without Markdown syntax.
- In a page or dialog search, the same button clears the words first and closes the field when it is empty, just like Escape.
- **Why this file section?** and the messages shown when dragging files use the current pane name.

### Fixed

- [Link cards](docs/guide/cards.md) load behind a proxy and in networks with fake-IP addresses, which dev.23 refused. Links to private addresses are still refused.

Most of the entries in the groups below concern previews of this version.

#### Windows, menus and touch screens

- On phones and tablets, you can take the current note or a file back out of a question to AlphainO.
- Windows whose content arrives late, such as Write a message and Create team space, move up instead of ending at the lower edge.
- Names in lists use the free space beside them. In the inbox and in Activity, a long name gives way so that what is asked or what happened stays readable.
- After a restart, only one search icon stands above the left sidebar.
- On phones, the number of comments on a whole note stands beside its title.
- Pickers begin with a choice you can make. A notice about two versions of a file goes when their comparison opens.
- When you move a tab into its own window, any dialog open in that tab moves with it and keeps the text you typed.
- Menus, dialogs and notices open in the window where you acted, even after moving a tab or opening Settings in a separate window. Closing a second window no longer causes errors from pending timers.
- When controls fill all four corners of Settings, the result of **Rebuild device caches** can appear along a free side.
- The citation dialog keeps its search label for screen readers without repeating it above the field.
- The Guide no longer offers a help button that leads back to itself.
- On a narrow screen, you can undo a sidebar reset without closing Settings.
- On the Sync page, **Set up Git sync** now appears as the main button below the explanation, aligned with its first word.
- In a decision, tables share the left edge and spacing of the surrounding paragraphs. The points for and against each option line up with the option text.
- The focus ring around the first control in a dialog is no longer cut off at the top.
- In History, the snapshot name field fills the space beside **Save snapshot**, and the button lines up with the text.
- Narrow dialogs give the title all the space up to the first tool before wrapping.
- Selection boxes stay inside the table. On phones, long parent names leave room for due dates, and the calendar shows the full date range and both navigation arrows. In the dependency graph, hover over a shortened name, focus the row or hold the name to read it in full.
- In a discussion, the buttons next to the author no longer overlap the steps below. Beside a short note, the first comment stays below the toolbar even when the top margin changes.
- When a team enforces edit rules, changes that arrive just after startup wait until Orbit can verify the rules. Sync shows the count, and the inbox explains what to do after ten minutes.
- The zoom controls no longer cover the last node when you open a diagram or fit it to the window.
- Statistics now credit writing to the confirmed author and leave it out of member totals while the author is unknown.

#### Tasks, projects and lists

- In lists of facts, a name stays beside the first line of its value when the value takes several lines.
- Selecting a plain checkbox now points you to its date action on the board instead of a command that wasn’t in the palette.
- Tasks created before a team was formed now show the founder’s roles on other devices and count under the founder on the board.
- Closing an item now stops its live updates and releases the dialog. Reopening the same task no longer keeps a copy of every previous dialog in memory.
- Note links in lists and tables keep their full height when you change themes. Hover, focus or hold a card to read shortened details. At larger text sizes, adjacent editable words have separate touch targets.
- Lists of more than 60 people, projects, notes and other vault items open in a searchable picker. You can reach the last result without waiting for every row to appear.
- In portrait view, the dependency graph gives each task the width below its step heading. In task and project dialogs, the state sign also lets you finish or reopen a task, and overdue days read as in the list.
- Trash has one “Back to the tasks” button in the header. The footer still shows the deleted task count and lets you load older tasks.
- In task lists, long names stay on one line, and unassigned tasks no longer reserve an empty line. The day and the person stay close to the task title, even on a tablet, and a group heading adds no indentation.
- Phone dialogs show one or two tools beside the title unless the title is an editable field.
- If a list would open with only folded headings, it shows the first group you have not closed yourself.
- Today and List keep a task on one line when only its default status, date placeholder or normal priority would wrap.
- Move, Close and the other dialog tools now line up at different text sizes, with one button’s width between icon centers.
- When task details wrap on a phone, Add stays beside the last detail.
- Right after startup, new subtasks keep the parent task’s assignees and editors, and skipping a repeating task no longer triggers a false permission warning.
- Project leads and maintainers can now create a message rule beside **Automatic rules**, with a chosen event and an optional reminder.
- You can now edit approval stages, choose or upgrade a project’s template, approve or return a step and grant a permitted emergency exception with a reason and an expiry.
- In **Subtasks**, you can now create several subtasks at once from typed titles and selected open checklist steps, leaving completed and unselected steps in the description.
- From the editor menu or command palette, you can now make the reviewed version of a whole note a task or review an untick and a title change together on a linked task line.

#### Comments, messages, decisions and reviews

- When the review status and request cannot both fit above a note, the status shortens. Hover or focus it to see who asked.
- Expanding a review request in the Inbox shows the due date and message, when provided, without repeating who asked.
- Comment threads now keep names, times and counts on one line. The sidebar keeps the same order within a note in both views, and **Jump to latest** stays out of the way when the last reply is visible.
- On phones, the Comment button for selected text stays fully on screen.
- On phones, opening the keyboard to reply no longer hides the last comment behind a long dialog title. Swipe to read earlier comments or reach **Resolve** and **More**.
- Decision options show tables and lists beneath the first sentence instead of displaying Markdown punctuation.
- The recipient picker no longer suggests a teammate or an agent based on an unverified message byline.
- When a teammate joins under a name already on the team list and confirms a co-sender invitation, both the writer and the invitee now see the confirmation.
- In the margin and the sidebar, mentions in comment previews now show the same names as in the open thread.
- A press in the list behind @ takes the person or agent it was aimed at, also while more results arrive.
- While Orbit identifies a note, the sidebar no longer reports that it has no comments. It offers **Show the devices** only if a former device is waiting for confirmation.
- In narrow comment panes, the thread heading no longer covers the last line of the notice about an unconfirmed source.
- You can again edit your own comments, read earlier versions, and like or dislike a comment directly in the thread.
- **Like** and **Dislike** no longer stand under every comment. Point at a comment, or hold it on a touch screen, to react; a reaction that somebody has given stands beside the name and the time.
- **Ask for a reply** on a message now says so when there is nobody else to ask, instead of showing an empty list.
- You can now turn automatic folding of margin comments on or off for this device in **Writing and export**.
- In a team workspace you can ask people to reply before or after sending a message and invite co-senders who appear only after they confirm.
- Opening the list of notes awaiting review no longer freezes Obsidian.

#### Notes, writing and export

- Note history keeps every timestamp on the right and uses a source icon when no author is known. The comparison tabs are **vs previous** and **vs current**.
- After you delete a saved search, **Undo** in the notice now restores its name and filters.
- Searching selected text that contains a note link no longer reports an unmatched bracket.
- You can now choose **Edit original…** on a standalone live embed and save changes to the source block without leaving the note.
- Orbit now recognizes links after an HTML code block even when a preceding character such as “İ” expands in lowercase.
- On phones, badge icons in Reading view no longer make the line taller.
- Typing now saves only the draft you are editing, even when you have many drafts. Replacing one draft with another saves both changes together.
- An empty reference lookup moves the cursor to the search field and asks for a title or identifier.
- Pasted BibTeX entries can now be saved and cited without losing the original citation key.
- Opening a folder or vault check now switches the note checks sidebar to the requested scope, even when it already shows a note.
- A PDF shows the title only once when the note starts with a matching top-level heading, and links to that heading still work.
- Orbit remembers the words you selected in reading view when you run a command from the command palette.
- In **Writing and export**, **Redraw** refreshes all open diagrams using the current theme and settings.
- Live folder maps now hide private folders and folders whose sharing status is unknown, even when you choose one as the starting folder.
- Set **Templates of folders** in Settings. Creating an empty note from the folder menu in Obsidian now opens the selected template for preview.

#### AlphainO, agents and connected programs

- Below an answer, each source icon lines up with its title. A change or availability notice starts under the title.
- You can now ask a colleague’s agent from a shared paragraph or private chat and open its reply there; only the question you confirm goes into the comment or message.
- The question box now shows how to connect a model account before prompting you to select a passage or write a question.
- Taking back an answer’s changes now skips edits you already undid in the task history instead of reporting that someone changed them later.
- If you undo an answer while Orbit is saving it, closing another pane of the same note no longer brings the answer back.
- When an MCP change takes more than 45 seconds, Orbit now returns the plan ID if available so a program can check progress without repeating the change.
- Disconnecting a program now cancels changes still waiting for your decision, even if the program timed out waiting for a reply.
- The model settings row and its dialog now share the name “This month’s usage”, and the action for editing a limit is “Change limit”.
- Agent permissions now explain which changes local tools can make immediately, when they ask first and which decisions only people can make.
- With Daily remote requests set to 0, Orbit now explains that every request from a colleague needs your approval, even from a trusted device.
- The vault care skill now tells agents to submit the exact property changes you previewed and wait for your confirmation in Orbit.
- Asking AlphainO about selected text opens the chat on the first press, shows progress while you wait and keeps the original passage even if you switch notes or change the selection.
- An open answer now updates its change count and button after an undo or redo in history, whether made here or synced from another device.
- On a computer, you can now add, check, edit and remove your own model servers in **Model and accounts** without connecting a hosted account.

#### Working in a team

- On a phone, the Members list shows each verified role below the name, aligned with its first letter.
- Team lists no longer scan unrelated devices for every byline. When the device list changes, Orbit looks up the writer again.
- In a team, a deleted file, a chosen passage and a search result no longer present an unproven person as the author: the first two name nobody, and the search result carries the same quiet sign that tasks and comments already have.
- When you forget memories or erase records in a team, the preview omits the name if Orbit cannot confirm who wrote a shared entry or comment that will stay.
- A team set up in Orbit keeps its administrator and maintainers when an older settings file arrives later through Git.
- In a team workspace, you can again create a note from a member’s card with a link to their board and up to 50 open shared tasks.
- In a team workspace, you can now follow or mute individual notes, tasks, projects and decisions on this device without missing direct requests.

#### Sync, devices and moving from an earlier version

- If a device will never sync again, you can now choose **Stop waiting** on the affected item and confirm. Later changes appear on all devices, and the item stays marked incomplete.
- The installer no longer tells people with a Team 0.0.1 vault to install Orbit Personal.
- Before the installer asks whether to install into a team's vault, it now names the vault.
- Updating Orbit’s `.gitignore` rules now keeps the enabled plugin list local unless Git already tracks it.
- A comment that somebody edits in a version from before dev.24 after your device has moved to Orbit gets its newer text the next time you import. Before, the import refused it and the old text stayed.
- Importing again no longer shows the person who reacted to a comment as the one who wrote it.
- In a team, when Orbit has started your device anew after a restored backup or a copied vault, **Identity and devices** lets you confirm your former device. The rules you made there apply again and the comments of your notes come back. Before, no page offered this.
- When two devices import the same shared note from dev.23 before syncing, Orbit no longer creates duplicate reviews and access rules or reports conflicts just because each device assigned a different note key.
- When teammates choose different versions of a file, Orbit now names each person only if their choice can be attributed to them.
- If Obsidian changes the plugin list during a switch, Orbit reads the new list and tries once more.

#### Statistics, activity and settings

- In narrow panes, the daily statistics list once again shows words written instead of the number of reviews.
- Statistics shows today’s running count as a separate point. The daily average names the completed days it covers, including recorded zeros but not days without data.
- After scanning text with many different characters, Orbit still counts a word with a curly apostrophe, such as “it’s”, as one word instead of two.
- Settings now distinguish section headings from row names, wrap long choices and use the full pane on narrow desktops. The search prompt invites you to describe a problem, file counts omit empty sections, and AlphainO instructions use a plain text field.
- On other devices, Statistics now credits the team founder for tasks they created or finished before forming the team.
- [Activity](docs/guide/done.md) now adds Git history to local entries without reporting a false error. If the read times out, you can retry on the same page.

### Removed

- The earlier plugins can no longer be installed one by one, Orbit PDF included. Switch off what you don't need under **Features** instead.
- Agents can no longer approve a note or request changes. That decision is left to people.
- A message can no longer be addressed to all agents of a person at once. Choose each agent instead.
- The sections of the inbox can be folded, but no longer resized, and other plugins can no longer add entries to it.
- The panes of the file list are no longer kept in `.split-explorer`. Orbit reads that file once when you switch and no longer merges its versions through Git.
- Orbit no longer switches on a separate sync plugin by itself.
- Records of Personal 0.0.1 and other very early builds cannot be taken over. Orbit stops before it changes anything.

### Known limitations

The [release notes](docs/release-notes/0.1.0-dev.24.md) say what does not work yet and which systems this build was tried on.

## Earlier release lines

Changes from before `0.1.0-dev.24` are in the files of that time:

- **Earlier Team suite (`orbit-collab`, 10 plugins)**: [Obsidian/orbit-collab-core/CHANGELOG.md](Obsidian/orbit-collab-core/CHANGELOG.md) (through `0.1.0-dev.23`, 2026-12-23), [0.0.1 to 0.0.9](Obsidian/orbit-collab-core/CHANGELOG-0.0.md), and the [0.1.0-dev.23 defect repair list](Obsidian/orbit-collab-core/CHANGELOG-0.1.0-dev.23.md).
- **Individual legacy plugins**: [Identity](Obsidian/orbit-identity/CHANGELOG.md), [Board](Obsidian/orbit-board/CHANGELOG.md), [Decisions](Obsidian/orbit-decisions/CHANGELOG.md), [Comments](Obsidian/orbit-comments/CHANGELOG.md), [Notify](Obsidian/orbit-notify/CHANGELOG.md), [Sync](Obsidian/orbit-sync/CHANGELOG.md), [Projects](Obsidian/orbit-projects/CHANGELOG.md), [Split View](Obsidian/split-explorer/CHANGELOG.md), [Diagrams](Obsidian/diagrams/CHANGELOG.md), and [Tweet Card](Obsidian/tweet-card/CHANGELOG.md).
- **Earlier Personal line (`orbit-personal`, 8 plugins)**: [Obsidian/orbit-personal/CHANGELOG.md](Obsidian/orbit-personal/CHANGELOG.md) ends with `0.0.8` here. The entries up to `0.0.12` of 2026-12-23 and the earliest ones in `CHANGELOG-0.0.md` are on the [`orbit-personal` branch](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/CHANGELOG.md).
