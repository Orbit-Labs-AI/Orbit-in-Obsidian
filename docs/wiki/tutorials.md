# Practical Tutorials

English | [简体中文](tutorials.zh-CN.md)

These are six walkthroughs. Tutorial 5 needs the vault of an existing team; the others start from a fresh vault where Orbit is already installed. Follow them in order or pick the workflow you need. Every bold phrase matches the button, page or command shown on screen. If you have not installed Orbit yet, start with [Install](../install.md).

| Tutorial | What you finish with | Time |
| --- | --- | --- |
| [1. First fifteen minutes: a note, a task and the board](#1-first-fifteen-minutes-a-note-a-task-and-the-board) | A field note, two linked tasks, a customized board layout and a search filter | 15 minutes |
| [2. Writing with AlphainO and checking its sources](#2-writing-with-alphaino-and-checking-its-sources) | A connected model account with a cost limit, an AlphainO answer, a verified citation and a sourced memory | 15 minutes |
| [3. Two devices with Obsidian Sync and Git as backup](#3-two-devices-with-obsidian-sync-and-git-as-backup) | Two synced devices, live Git backup, a resolved conflict and a restored paragraph | 20 minutes |
| [4. A report that leaves as PDF and Word without private things](#4-a-report-that-leaves-as-pdf-and-word-without-private-things) | Clean PDF and Word files with internal links screened and private drafts left inside the vault | 15 minutes |
| [5. A small team space with review and a decision](#5-a-small-team-space-with-review-and-a-decision) | Confirmed team devices, a folder edit rule, an approved note version and a settled team vote | 25 minutes |
| [6. Connecting and disconnecting an outside agent](#6-connecting-and-disconnecting-an-outside-agent) | Claude Code, Codex, Pi or a local script connected to Orbit, tested with Undo and cleanly disconnected | 15 minutes |

## 1. First fifteen minutes: a note, a task and the board

At the end of this walkthrough, your test vault holds an intertidal survey note, a task created directly on the board, a second task promoted from a note checkbox, and a board layout that fits how you read. Plan about 15 minutes. You need only Obsidian with Orbit enabled in a test vault.

<!-- markdownlint-disable MD033 -->
<!-- picture: first-steps -->
<p align="center">
  <img src="../assets/readme/plate-first-steps-en.png" alt="Two windows of Orbit. Left: the Guide page. One of the four first steps is done, the next one is “Comment on a note” with the button “Write a comment”, and the chapters of the guide stand below. Right: the task list with the guide card “Search and filter”, step 2 of 5, which points at the search button and offers a back arrow and “Next”." width="100%"><br>
  <em>The guide works offline, and the module guides explain each place on your own tasks, as often as you like.</em>
</p>
<!-- markdownlint-enable MD033 -->

1. Create a new note named `Autumn Survey.md` and write a short paragraph plus one checkbox line: `- [ ] Check salinity log for Station B`.
   You should see an ordinary Markdown note with an unticked checkbox and no extra markup added by Orbit.
2. Open the command palette with Cmd+P on macOS (Ctrl+P on Windows and Linux) and run **Open the board**.
   You should see the board open in a tab, with a first-entry guide card pointing out the layout buttons; move through it step by step, or skip the rest to close it.
3. Press **New task**, enter `Compile autumn survey summary` as the title, inspect the default due date seven days ahead (or click the date and pick **Tomorrow**), then press **Create**.
   You should see the new task appear on the board under **Today** and **Todo**, while your note stays untouched.
4. On the board, expand **Checkboxes in notes**, find `Check salinity log for Station B`, and turn it into a task by giving it a due date.
   You should see the checkbox join the board as a task, and back in `Autumn Survey.md` the same line carries a task reference while staying readable Markdown.
5. Switch across **Today**, **List**, **Table** and **Columns** at the left of the toolbar, then drag `Compile autumn survey summary` from **Todo** into **In progress** in **Columns**.
   You should see the same tasks update immediately across every layout, with the dragged card sitting in **In progress**.

<!-- markdownlint-disable MD033 -->
<!-- picture: board-layouts -->
<p align="center">
  <img src="../assets/readme/plate-board-layouts-en.png" alt="Three layouts of the same tasks. Top left: Today with what can start and what waits. Top right: the list of the autumn report with subtasks. Bottom: the table with status, assignee, due date, priority, project and what each task waits for." width="100%"><br>
  <em>Today, list and table show the same tasks; switching the layout changes nothing in them.</em>
</p>
<!-- markdownlint-enable MD033 -->

6. Open **Display** to hide or reorder columns, then press the magnifier (or press `/`) and type `salinity`.
   You should see the board narrow immediately to the matching task, with the search field highlighted until you press Escape twice.
7. Run **Open search** from the command palette (or click the magnifier in the left ribbon) and search for `Station B`.
   You should see both `Autumn Survey.md` and the task appear in one result list, with the matching passage previewed.

### Check the result

Open **Today** on the board and confirm both tasks are listed, one in **In progress** and one in **Todo**. Open `Autumn Survey.md` and confirm the checkbox line still renders cleanly.

### When it looks different

- If **Open the board** is missing from the command palette, open Obsidian settings, check Community plugins and confirm Orbit in Obsidian is enabled.
- If the magnifier opens Obsidian's built-in search instead of Orbit's, run **Find in settings** from the command palette, search for magnifier, and turn on Orbit search for that icon.
- If **Table** turns into **List**, widen the pane; narrow panes collapse the table automatically so rows remain readable.

For every board filter and saved view, see [Arrange the board](../guide/board.md) and [Keep track of tasks](../guide/tasks.md).

## 2. Writing with AlphainO and checking its sources

At the end of this walkthrough, your device keychain holds one model account with a monthly spending cap. Beside your survey note stand an AlphainO answer with checked sources, a cited reference and a sourced memory entry. Plan about 15 minutes. You need an API key from a supported model provider (or a local model server).

1. Run **Find in settings** from the command palette, open **Agents**, and go to **Model and accounts** at the top.
   You should see a summary sentence explaining that no account is connected yet, with **Connect an account** beside it.
2. Press **Connect an account**, choose a **Provider**, enter an **Account name**, paste your **API key**, and press **Connect**.
   You should see Orbit store the key in your device keychain and verify it with the provider; the row clears its warning once the provider accepts the key.
3. Press **Choose a model**, pick a model, and press **Use this model**. Then under **Answers and spending**, set **Monthly cost limit (estimated)** to an amount you are comfortable spending on this device.
   You should see the chosen model and spending estimate appear in the summary sentence at the top of **Agents**.

<!-- markdownlint-disable MD033 -->
<!-- picture: agent-collaboration-flow -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/agent-collaboration-flow-en-dark.svg">
    <img src="../assets/readme/agent-collaboration-flow-en-light.svg" alt="One question in four steps. You select a sentence in a note and type @AlphainO. It finds a note, a task and a memory on this device; a private note is left out if others see the answer. Before the first request you see who receives what, who pays and at what price, and agree. The answer names its source and can be put into the note or undone." width="100%">
  </picture><br>
  <em>From a selected sentence to an answer with sources: the search happens on this device, sending needs your agreement, and you decide what enters the note.</em>
</p>
<!-- markdownlint-enable MD033 -->

4. Open `Autumn Survey.md`, select a sentence about salinity, and run **Ask AlphainO about this** from the command palette (or type `@` in a paragraph, pick AlphainO, and press **Ask**).
   You should see Orbit pause before the first outbound call and display who will receive the text, which account pays and the estimated price.
5. Read the disclosure summary carefully and confirm sending.
   You should see AlphainO stream an answer with a source list below it showing every note or memory it drew on; press **Stop** at any time if the answer drifts off track.

<!-- markdownlint-disable MD033 -->
<!-- picture: assistant -->
<p align="center">
  <img src="../assets/readme/plate-assistant-en.png" alt="Four windows of AlphainO for one person. Top left: who receives what you ask, with the model, its prices, the address and the monthly limit, and the button “Agree”. Top right: the search for “severe weather” finds notes by meaning that don’t contain these words. Bottom left: the answer to why B2 lost so many mussels; it names the gale of 26–27 October, links two field logs and says what is not proven yet. Bottom right: the memory with short facts about the survey, its equipment and methods." width="100%"><br>
  <em>AlphainO answers from your notes and names its sources; before anything is sent, you see where it goes and what it may cost.</em>
</p>
<!-- markdownlint-enable MD033 -->

6. Expand the source list under the answer and click a cited note to confirm the passage matches what AlphainO claimed. If AlphainO proposed a reversible edit, try pressing **Undo** below the answer to confirm it rolls back cleanly.
   You should see the original passage highlighted in your note, and any undone edit disappear without touching your own words.
7. Place the cursor after a claim in `Autumn Survey.md`, run **Cite…** from the command palette (or type `[^`), and pick or enter a reference; then select one key fact and run **Remember this** followed by **Remember**.
   You should see a numbered footnote and bibliography entry inserted together, and the saved fact listed when you run **Open Memory**.
8. Run **Open Memory**, open the new row and click **Sources**.
   You should see the exact quote and link back to `Autumn Survey.md`. If the quoted text ever changes later, the entry shows **Needs a look** until you check it and press **Still true**.

### Check the result

Open **Agents** in settings and confirm the account shows no key warning and the monthly cost estimate reflects the single request. Run **Open Memory** and confirm your saved fact links back to `Autumn Survey.md`.

### When it looks different

- If the account row reports a refused key, press **Check again** after verifying the key at your provider, or replace it with a valid key. Never paste a subscription login token into the **API key** box.
- If AlphainO refuses to send a request, read the single sentence at the top of **Model and accounts** and press the action beside it, such as **Read and decide** or **Choose a model**.
- To stop Orbit from sending anything to that provider later, open the provider link in the summary sentence and press **Stop sending**.

For details on local models, Pi subscriptions and memory timelines, see [Choose models and limit the cost](../guide/models.md), [Talk with AlphainO](../guide/chat.md) and [See what agents remember](../guide/memory.md).

## 3. Two devices with Obsidian Sync and Git as backup

At the end of this walkthrough, two devices sync through Obsidian Sync while your computer keeps automatic Git backups without pulling over Obsidian Sync. You will also resolve a conflicting edit and restore an earlier paragraph from edit history. Plan about 20 minutes. You need Obsidian Sync on both devices and a Git repository initialized in the vault folder on your computer with a pushed remote.

<!-- markdownlint-disable MD033 -->
<!-- picture: sync-privacy-boundary -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/sync-privacy-boundary-en-dark.svg">
    <img src="../assets/readme/sync-privacy-boundary-en-light.svg" alt="How far six kinds of things travel. Notes, attachments, tasks and comments reach your other devices and team members. Private records reach your other devices only in a personal vault and never the team's Git. The search index, drafts and API keys stay on this device. Passages in a question go to the model service you chose only once you agree." width="100%">
  </picture><br>
  <em>Notes and shared records travel with sync, private records stop before the team's Git, and the index and keys never leave this device.</em>
</p>
<!-- markdownlint-enable MD033 -->

1. Connect both devices to the same remote vault inside Obsidian Sync and wait until the initial download finishes on the second device.
   You should see `Autumn Survey.md` and `Orbit-Ob/` present on both devices before you start editing.
2. On your computer, open Orbit settings, go to **Sync and backup**, and inspect the Obsidian Sync status card.
   You should see whether Obsidian Sync carries all record files and how it handles conflicts; if either setting is off, Orbit offers **Turn on “Sync all other types”** and **Save a separate copy on conflict**.
3. Confirm both offered settings with your consent, then repeat the check on your second device.
   You should see the warnings clear on both devices so tasks, comments and conflict copies travel reliably alongside your notes.
4. Back on your computer under **Sync and backup**, leave **Git sync** off and turn on **Live backup with Git** instead.
   You should see Git begin backing up snapshots to your remote repository while Obsidian Sync remains the sole two-way sync carrier.

<!-- markdownlint-disable MD033 -->
<!-- picture: sync -->
<p align="center">
  <img src="../assets/readme/plate-sync-en.png" alt="Top left: the sync page, which says that this device syncs through Git and that one conflict waits for a decision. Below it: the two versions of one sentence in the autumn report, with their differences marked and the choice to keep what is in the file, use the other version or keep both. Right: a version from the history of the report compared with the one before; removed words are red and struck through, added words green and underlined, with a button that restores the version." width="100%"><br>
  <em>If two devices change the same words, Orbit shows both versions and a person decides. Every earlier version can be compared and restored.</em>
</p>
<!-- markdownlint-enable MD033 -->

5. Run **Show the state of sync** from the command palette and expand **Files that aren't in step**.
   You should see the current status of Obsidian Sync and your latest Git backup receipt; anything skipped on purpose, such as folders named `private` or `Orbit-Ob/private`, is listed with its reason.
6. To rehearse a conflict safely, edit the same heading in `Autumn Survey.md` differently on each device while one device is briefly offline, reconnect, and run **Review sync conflicts** from the command palette.
   You should see both versions side by side for that passage while edits in other paragraphs merge automatically; pick **Keep what is in the file**, **Use the other version** or **Keep both**.
7. Open `Autumn Survey.md` and run **Show the history of this note** from the command palette. Pick an earlier timestamp, choose **With note now**, and compare both versions.
   You should see each version labeled by source (Obsidian Sync, File recovery, local copy or Git commit), and you can recover a single paragraph or press **Restore this version** while Orbit keeps a 30-day local safety copy.

### Check the result

Create a small task on device two and verify it appears on device one's board after sync. On your computer, confirm **Show the state of sync** reports a confirmed Git backup and zero pending conflicts.

### When it looks different

- If tasks do not reach the second device, check **Sync and backup** on both devices and confirm **Turn on “Sync all other types”** is active and `Orbit-Ob/` is not in Obsidian Sync's excluded folders.
- If a conflict cannot be merged paragraph by paragraph (such as a binary file or no common base), Orbit keeps both files so you can compare them side by side before choosing which stays.
- Never turn on **Git sync** and Obsidian Sync for two-way sync on the same personal vault at the same time; use **Live backup with Git** when Obsidian Sync is already carrying the vault.

For every sync state and conflict rule, see [Keep your computers in step](../guide/devices.md), [When two devices changed the same thing](../guide/two-versions.md) and [Get an earlier version back](../guide/versions.md).

## 4. A report that leaves as PDF and Word without private things

At the end of this walkthrough, you have checked a report note for broken markup, confirmed that private drafts, margin comments and vault paths stay out, and saved clean PDF and Word files on your computer. Plan about 15 minutes. You need a note with at least one heading, one internal link to another note, and one margin comment (or a separate note inside a `private` folder).

<!-- markdownlint-disable MD033 -->
<!-- picture: export-gate -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/export-gate-en-dark.svg">
    <img src="../assets/readme/export-gate-en-light.svg" alt="On the left the note in the vault, on the right the exported file. The text goes out letter by letter, a chart keeps its result of now, an internal link becomes words, with other choices for PDF, and a mention loses its @. Hidden comments, margin comments and private embeds stay in the vault. The export to Markdown lists this beforehand." width="100%">
  </picture><br>
  <em>Only what is meant for others goes out. The export to Markdown lists beforehand what stays; for PDF, a line below the preview names what it leaves out; for Word, the differences stand under Options.</em>
</p>
<!-- markdownlint-enable MD033 -->

1. Open `Autumn Survey.md`, add a link to another note such as `[[Station B Raw Notes]]`, and add a quick margin comment by selecting a sentence and running **Comment on the selection or the note** then **Comment**.
   You should see the comment stand in the margin beside the text without altering the Markdown body.
2. Run **Check this note** from the command palette.
   You should see a list split into **Broken** (such as an unclosed code block or missing heading link) and **Suggestions**; review and fix any **Broken** item before exporting.
3. Run **Export this note** from the command palette to open Orbit's export window with **PDF** selected at the top left.
   You should see a live page preview on the left, paper and page controls on the right, and your margin comment absent from the preview.

<!-- markdownlint-disable MD033 -->
<!-- picture: export -->
<p align="center">
  <img src="../assets/readme/plate-export-en.png" alt="Two export dialogs. Top: the autumn report as a PDF, its 2 A4 pages side by side, with paper size, orientation, pages and file size above them. Bottom: the recount summary as Markdown; a list at the right names what stays in the vault, four properties and three links to other notes that became plain words." width="100%"><br>
  <em>The preview shows what the file will look like. For Markdown, a list beside it names what stays in the vault; for PDF, a line below the preview names what it leaves out.</em>
</p>
<!-- markdownlint-enable MD033 -->

4. Look above the **Export** button for the internal-link warning, and open **Options** to inspect **Links and saving** and **Properties of the note**.
   You should see **Properties of the note** off by default so internal properties stay out, and **Links to other notes** warning that **Open in Obsidian** embeds `obsidian://` addresses with your vault name.
5. Press **Preview linked notes** to inspect which links are present, then switch **Links to other notes** to **Keep the text only** (or choose **Path text** or **Embed linked notes** if appropriate).
   You should see the warning clear and every link to an external note render as plain readable words inside the preview.
6. Turn on **Open when saved** if you want to inspect the output immediately, then press **Export** and choose a folder outside your vault.
   You should see the saved PDF open with clickable heading bookmarks, selectable Chinese and English text, and zero margin comments or private embeds.
7. Run **Export this note to Word** from the command palette, inspect **Going along** and **Stays in the vault** beside the preview, then press **Export**.
   You should see the exact list of included assets and excluded internal items before saving, and a clean `.docx` file written where you chose while internal links automatically become plain text.

### Check the result

Open both the PDF and the Word file and verify three things: your headings and text match the note, no margin comment or private note text appears, and clicking former internal note links reveals no `obsidian://` vault path.

### When it looks different

- If Orbit refuses to export with a privacy warning, check whether the note embeds or attaches a file inside `private/` or `Orbit-Ob/private/`; remove the private embed or move the non-private asset out first.
- If Obsidian's built-in PDF dialog opens instead of Orbit's window, search for PDF export in **Find in settings** and re-enable Orbit's PDF export option.
- If Chinese, Japanese or Korean glyphs look wrong on Windows or Linux, open **Options** in the export window and pick an installed CJK font before pressing **Export**.

For page ranges, custom headers, Markdown bundles and batch folder export, see [Check a note](../guide/check-note.md) and [Make a PDF, Word or Markdown file](../guide/export.md).

## 5. A small team space with review and a decision

At the end of this walkthrough, two members share a Git-backed team vault with confirmed devices, one protected folder rule, a note reviewed and approved at a specific version, and a settled team vote recorded with its reason. Plan about 25 minutes. Both people need a computer with Git installed and access to the same shared Git repository. Team spaces require Git; disconnect Obsidian Sync from this vault first.

1. On the first person's computer, open the vault in Obsidian, go to Orbit settings under **General**, and press **Set up a team workspace** in the **Workspace** row. Enter the team's name and your own, read what the others will see, and confirm; [Set up a team space](../guide/lead-start.md#start-team-setup) explains each step. Then open **Sync and backup** and check that **Git sync** is on.
   You should see the **Workspace** row name a team space, and **Synced** once the first Git pass completes.
2. Under **Sync and backup**, check **Additional private folder** if your team keeps another local-only folder beyond `private/` and `Orbit-Ob/private/`.
   You should see in its description that folders of that name stay private at any depth, along with the built-in private folders and files that Git ignores.
3. Run **Open identity and devices** from the command palette, switch to **Members**, press **Copy invitation link**, and send it to the other member (who has cloned the same Git repository).
   You should see the invitation link copied without granting repository access by itself; that member opens it inside the same vault to display matching verification codes.

<!-- markdownlint-disable MD033 -->
<!-- picture: people-access -->
<p align="center">
  <img src="../assets/readme/plate-people-access-en.png" alt="Members, groups and folder rules of a team vault. Top left: the three members; Qing Lin is super administrator, Yining Shen maintainer. Bottom left: three groups of two people each. Top right: the dialog Who can edit for the field log with its rules unfolded: Yining Shen and Mu Zhou can edit, Yining Shen is in charge, the folder is unlocked and agents may edit. Bottom right: the same dialog for the methods, which Qing Lin can edit." width="100%"><br>
  <em>The page lists members and groups, and for each folder plain sentences say who can edit it.</em>
</p>
<!-- markdownlint-enable MD033 -->

4. On both computers under **My devices**, compare the verification codes out of band and press **It’s mine** for your own devices or **Confirm as their device** for the other member's device.
   You should see both devices marked confirmed, allowing signed team records and optional cross-device agent requests.
5. Right-click the `Reports/` folder in the file list, choose **Who can edit…**, name the people responsible for that folder, and turn on **Enforce folder edit rules** in team settings when you want read-only protection rather than reminders.
   You should see folder ownership and permissions displayed on the folder and inherited by notes inside it.
6. Open `Reports/Autumn Survey.md` and run **Ask for a review** (or **Submit for review**) from the command palette, pick the other member under **Reviewers**, and submit.
   You should see the review bar appear above the note showing **Needs review** and the request arrive in that member's Inbox.

<!-- markdownlint-disable MD033 -->
<!-- picture: decide-review -->
<p align="center">
  <img src="../assets/readme/plate-decide-review-en.png" alt="Left: the decision whether to survey B2 earlier because of the gale, with three options, the reasons for and against each, the chosen one (keep to the plan) and why. Right: the report compared with the version that was approved; removed words are red and struck through, added words green and underlined, with the button Approve again below." width="100%"><br>
  <em>A decision keeps its reason, and a note that changed after approval shows exactly which words are new.</em>
</p>
<!-- markdownlint-enable MD033 -->

7. On the reviewer's computer, open the note from the Inbox. Press **Request changes**, enter a short note in **What should change?**, and confirm; after the author updates the note and presses **Mark revised**, the reviewer opens **What changed** and presses **Approve**.
   You should see the status move to **Revised, ready for re-review** and then **Approved**, locked to that exact version; any later edit marks the approval outdated and notifies the reviewer.
8. Run **New decision** from the command palette, enter `Next sampling site for winter survey`, and press **Create**. In **New option, Enter to add**, type `North Reef` and press Enter, then add `South Pier` the same way.
   You should see the draft decision open with both options ready for team input.
9. Set **Voters** (default **Everyone**) and **Minimum voters**, then press **Start the vote**. Each voter clicks an option to cast a ballot; once quorum is met, press **End the vote**, enter a short **Reason**, and press **Decide**.
   You should see the decision move from **Voting** to a settled outcome with votes, reason and history preserved; agents cannot cast votes or press **Approve** on your behalf.

### Check the result

Run **Show the state of sync** and press **Sync now** on both computers. Confirm both computers show the note as **Approved** and the decision settled with its recorded reason.

### When it looks different

- If **Git sync** stays blocked on startup, open Obsidian settings and disconnect Obsidian Sync from this vault; team spaces use Git exclusively.
- If a member edits a restricted folder while **Enforce folder edit rules** is on, Orbit holds the edit locally and offers to request edit access instead of silently overwriting shared files.
- If two reviewers answer at once—one approving and one requesting changes—the request for changes takes precedence until the author revises and the reviewer approves the new version.

For full team setup and voting rules, see [Set up a team space](../guide/lead-start.md), [Say who may change what](../guide/lead-rules.md), [Have a note approved](../guide/review.md) and [Decide together](../guide/vote.md).

## 6. Connecting and disconnecting an outside agent

At the end of this walkthrough, you have connected Claude Code, Codex, Pi or a local script to Orbit on your computer and tested reversible edits, confirmations and Undo. You then disconnect the program so its token stops working immediately. Plan about 15 minutes. You need a computer running Obsidian with Orbit enabled, plus Claude Code, Codex, Pi or Node.js for a local script.

<!-- markdownlint-disable MD033 -->
<!-- picture: models-tools -->
<p align="center">
  <img src="../assets/readme/plate-models-tools-en.png" alt="Three windows. Left: the settings of AlphainO with the account in use, “My key” at Anthropic, the length of answers, instructions for every answer and a monthly cost limit of 25 US dollars. Top right: the programs Claude Code and Codex, set up and waiting for their first call, and the agent programs on this computer. Bottom right: the log of today with the runs of AlphainO, finished or stopped, and their times." width="100%"><br>
  <em>You choose the account and the monthly limit, connect other programs, and see in the log what ran.</em>
</p>
<!-- markdownlint-enable MD033 -->

1. Run **Find in settings** from the command palette, open **Agents**, and go to **Other programs** (this section is available on computers only).
   You should see an empty list explaining that connected local programs can read non-private content and make reversible changes with Undo, along with **Connect a program** and **Instructions for outside agents**.
2. Press **Connect a program**, pick **Claude Code**, **Codex**, **Pi** or **Other program**, and press **Connect**.
   You should see Orbit open its loopback-only MCP door on `127.0.0.1`, store a fresh Bearer secret in your device keychain, and display a ready-to-run setup command.
3. Press **Copy**, paste the command into your terminal and run it once (below is the exact shape Orbit generates for each client; replace the placeholder port and token with the values shown in Orbit):

```bash
# Claude Code
claude mcp add --transport http orbit http://127.0.0.1:<port>/mcp \
  --header "Authorization: Bearer <token-from-orbit>"

# Codex
export ORBIT_MCP_TOKEN="<token-from-orbit>"
codex mcp add orbit --url http://127.0.0.1:<port>/mcp \
  --bearer-token-env-var ORBIT_MCP_TOKEN

# Pi
pi mcp add orbit --url http://127.0.0.1:<port>/mcp \
  --header "Authorization=Bearer <token-from-orbit>"
```

   You should see the client register the `orbit` MCP server without writing any key into your vault.
4. Optional: if you prefer a plain terminal script instead of MCP, check the command-line bridge usage in your repository checkout before sending JSON requests (see [Calling Orbit from agents and scripts](api-operations-index.md) for full request files):

```bash
node Obsidian/orbit/agent.mjs --help
```

   You should see the usage lines for the vault, path, input and ticket flags, confirming the bridge is ready.
5. In your connected agent, ask it to inspect what modules are enabled and create a test task in your vault; then return to **Other programs** in Orbit settings.
   You should see the program row change from **Waiting for first call** to a recent timestamp, and the new task appear on your board with Undo available.
6. Ask the agent to perform an action that requires confirmation (such as removing a record permanently or changing a limit), then inspect the approval card in Orbit.
   You should see Orbit pause and show **Allow** and **Don’t** for the whole batch in one card; you can also review standing preferences under **When agents ask me first** or press **Take back this change** to undo a completed step.
7. When you finish, return to **Other programs** in Orbit settings and press **Disconnect** beside the program row.
   You should see the program disappear from the list, its secret removed from the keychain, any in-flight request aborted immediately, and the loopback server shut down once no connected programs remain.

### Check the result

Ask the disconnected client to read your vault once more. It should fail immediately with an unauthorized or connection-refused error, confirming the old token no longer works.

### When it looks different

- If you closed the connection dialog before copying the command, click **How to connect** on the program row and press **Show connection command** to reveal it again in the window.
- If the external client reports a timeout while you are reading an approval card, finish pressing **Allow** or **Don’t** in Orbit; the client can check the status of the pending batch without resending the change.
- If you want an external agent that does not read MCP instructions automatically to follow Orbit's rules, press **Instructions for outside agents** in **Other programs** and save `orbit.md` where your agent reads project skills.

For exact MCP tool definitions, CLI flags, dry runs and refusal handling, see [Calling Orbit from agents and scripts](api-operations-index.md).
