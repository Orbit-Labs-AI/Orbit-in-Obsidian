# Practical tutorials

English | [简体中文](tutorials.zh-CN.md)

[Install Orbit](../install.md) in a test vault on a computer. Start with the board or choose a tutorial below. For tutorials 2–4, reuse `Autumn Survey.md` from tutorial 1 or prepare a note with a heading and a sentence about salinity at Station B. Use a separate test vault for the team exercise.

| Tutorial | What you need | Allow about |
| --- | --- | --- |
| [1. Take a note to the board](#1-take-a-note-to-the-board) | A personal workspace | 15 minutes |
| [2. Check an AlphainO answer against its sources](#2-check-an-alphaino-answer-against-its-sources) | A model provider's API key | 15 minutes |
| [3. Sync two devices and back up with Git](#3-sync-two-devices-and-back-up-with-git) | Obsidian Sync and a Git remote | 20 minutes |
| [4. Check a report before sharing PDF and Word files](#4-check-a-report-before-sharing-pdf-and-word-files) | A computer with PDF export | 15 minutes |
| [5. A small team space with review and a decision](#5-a-small-team-space-with-review-and-a-decision) | Two people, two computers and a shared Git repository | 25 minutes |
| [6. Connecting and disconnecting an outside agent](#6-connecting-and-disconnecting-an-outside-agent) | An MCP client on this computer | 15 minutes |

## 1. Take a note to the board

Create one task on the board and another from a checkbox. Only the second task links back to the note.

1. Create `Autumn Survey.md`. Add a heading, then a sentence such as “At Station B we measured salinity at low tide.” On a new line, type `- [ ] Check salinity log for Station B`.
2. Open the command palette with Cmd+P on macOS or Ctrl+P on Windows and Linux. Run **Open the board**. If the command is missing, check that Orbit in Obsidian is enabled in Obsidian's community plugins.
3. Choose **New task**, enter `Compile autumn survey summary` and check the due date. Keep the default of seven days from now or choose **Tomorrow**. Press **Create**. The note stays unchanged.

<!-- markdownlint-disable MD033 -->
<!-- picture: first-steps -->
<p align="center">
  <img src="../assets/readme/plate-first-steps-en.png" alt="The offline guide shows how to write a comment. On the board, a tour card points to the search button and explains how to filter tasks." width="100%"><br>
  <em>You can skip the tour and replay it later. On an empty board, create a task first to see the layout controls.</em>
</p>
<!-- markdownlint-enable MD033 -->

4. In **Today**, look for the new task under **Ready**. Switch to **List** or **Table**. If the table turns into a list, widen the pane.
5. Open **Display** and set **Checkboxes in notes** to **All**. Expand the checkbox list below the tasks and give the salinity checkbox a due date. Reopen the note: the Markdown line now includes a task reference.
6. In **Columns**, group by status and drag the summary from **Todo** to **In progress**. The salinity task should still be in **Todo**.

<!-- markdownlint-disable MD033 -->
<!-- picture: board-layouts -->
<p align="center">
  <img src="../assets/readme/plate-board-layouts-en.png" alt="Today groups tasks by whether they can start. List indents subtasks. Table shows status, dates, priority and prerequisites in separate columns." width="100%"><br>
  <em>Switching layouts does not edit tasks. Moving a card between status columns does.</em>
</p>
<!-- markdownlint-enable MD033 -->

7. In **Table**, use **Display** to hide or reorder fields. Click the board's magnifier or press `/` and search for `salinity`. Check that the matching task remains. Press Escape twice to clear the search and close it.
8. Run **Open search** and look for `Station B` across the vault. Once indexing finishes, look for the note and the visible task and check the matching text. If the ribbon magnifier opens Obsidian search, run **Find in settings**, search for the magnifier and enable Orbit search for it.

For filters and saved views, see [Arrange the board](../guide/board.md). For the link between a task and its checkbox, see [Keep track of tasks](../guide/tasks.md).

## 2. Check an AlphainO answer against its sources

Use only text you are willing to send to the provider. These steps use an API key. On a computer you can instead add your own model server by address or [connect a Pi subscription](../guide/models.md). Subscription use is separate from the estimated monthly limit.

1. Run **Find in settings**, open **Agents** and look under **Model and accounts**. Press **Connect an account**, choose a **Provider**, enter your **API key**, then press **Connect**. Never enter a subscription login or token in the key field. Orbit generates an account name that you can change later with **Rename**.
2. Orbit stores the key in Obsidian Secret Storage and checks it with the provider. If a check does not finish, **Check again** on the account row retries the stored key; it does not check a replacement key. To replace a rejected key, choose **Enter another key**, enter the new **API key**, then press **Save and check**. This check is separate from agreeing to send note content.
3. Press **Choose a model**, pick a model and press the button showing its name. Before a choice, that button reads **Use this model**. The summary tells you whether agents can answer.
4. Under **Answers and spending**, set **Monthly cost limit (estimated)**. The default is 20 US dollars per device; 0 removes the limit. Orbit can count an interrupted request or one with incomplete usage data at its highest estimate. The provider's bill may differ.

<!-- markdownlint-disable MD033 -->
<!-- picture: agent-collaboration-flow -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/agent-collaboration-flow-en-dark.svg">
    <img src="../assets/readme/agent-collaboration-flow-en-light.svg" alt="A question about a selected sentence draws on a note, task and memory. The example excludes a private note from a shared answer and shows the provider and price before sending." width="100%">
  </picture><br>
  <em>This example uses local search. If you choose a remote search or ranking model, check separately what that service receives.</em>
</p>
<!-- markdownlint-enable MD033 -->

5. Select the salinity sentence in `Autumn Survey.md` and run **Ask AlphainO about this**. In the draft chat, ask “When was salinity measured, and which sentence says so?” and press **Send**. You can also type `@` in a paragraph, choose AlphainO and press **Ask**.
6. If prompted, check what will be sent, the recipient, paying account and prices. Press **Agree** only if those terms are acceptable, then resend if needed. If sending is blocked, follow the prompt under **Model and accounts**, such as **Read and decide**. You can press **Stop** while the answer is arriving.

<!-- markdownlint-disable MD033 -->
<!-- picture: assistant -->
<p align="center">
  <img src="../assets/readme/plate-assistant-en.png" alt="The example shows the provider's terms, local results for severe weather, an answer about mussel loss with links to field logs, and saved memories." width="100%"><br>
  <em>Compare the answer with the original observations. In this example, the logs suggest a gale but do not establish exactly when the loss occurred.</em>
</p>
<!-- markdownlint-enable MD033 -->

7. Expand the sources if listed. Open an available note and check whether the passage supports the answer. If a source is missing, changed or inaccessible, verify the claim independently. If you applied an edit, choose **Undo** on the notice or **Take back this change** in the completed plan when offered, and check what was restored.
8. Place the cursor after a claim, run **Cite…** or type `[^`, and choose or enter a reference you checked. Inspect the footnote and bibliography entry. Formatting a reference does not verify it.
9. Select a fact in the note, run **Remember this** and press **Remember**. Run **Open Memory**, open the new entry and check **Sources** for the excerpt and link back. If **Needs a look** appears, use it to find entries to verify. Choose **Still true** only after checking the source.

After a metered request, check **This month’s usage** in **Agents**. To withdraw consent, open **Who receives what you ask** and choose **Stop sending**. See [Talk with AlphainO](../guide/chat.md) and [See what agents remember](../guide/memory.md).

## 3. Sync two devices and back up with Git

Use a personal workspace. Obsidian Sync will move changes both ways. Only the computer will send Git backups. Do not enable two-way **Git sync** alongside Obsidian Sync. Before sending any notes, check who has access to the remote.

1. Connect both devices to the same test vault in Obsidian Sync. Under **Sync and backup** on each device, check whether Sync includes other file types and saves a separate copy on conflict.
2. If needed, review **Turn on “Sync all other types”** and **Save a separate copy on conflict**. Enable them if you agree. If Orbit cannot offer the controls, use Obsidian Sync settings directly. Check that `Orbit-Ob/` is not excluded.
3. Wait for the initial download before editing. Confirm the survey note arrived. Create a test task on the second device and check that it reaches the first device's board.

<!-- markdownlint-disable MD033 -->
<!-- picture: sync-privacy-boundary -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/sync-privacy-boundary-en-dark.svg">
    <img src="../assets/readme/sync-privacy-boundary-en-light.svg" alt="Notes and shared records can travel between devices. A personal workspace can sync private records. Orbit excludes them from team Git. Search indexes, drafts and API keys stay local." width="100%">
  </picture><br>
  <em>Check the exclusions of any other sync software separately. Sending material to a model is a separate choice.</em>
</p>
<!-- markdownlint-enable MD033 -->

4. On the computer, use a Git repository rooted in the test vault with a remote you have already pushed to. Under **Sync and backup**, leave **Git sync** off and enable **Live backup with Git**. If asked, verify the repository, branch and remote before pressing **Use this destination for backup**.
5. Run **Show the state of sync**. Check for a confirmed remote backup, not just a local commit. If **Files that aren't in step** appears, expand it to see why files are held. It does not list every private file.

<!-- markdownlint-disable MD033 -->
<!-- picture: sync -->
<p align="center">
  <img src="../assets/readme/plate-sync-en.png" alt="Left: a Git sync conflict and two versions of the same sentence. Right: edit history compares a selected report with its predecessor." width="100%"><br>
  <em>The example shows Git sync. Keep Obsidian Sync as the two-way service for this exercise. Use the comparison to decide which words to keep.</em>
</p>
<!-- markdownlint-enable MD033 -->

6. To try a conflict, take one device offline briefly. Give the same heading in the test note different wording on each device, then reconnect. If Sync makes a conflict copy, run **Review sync conflicts**.
7. Orbit can merge independent changes when it verifies a common version. For conflicting text, compare the choices offered: **Keep what is in the file**, **Use the other version** or **Keep both**. For binary files or when a common version is missing, compare the separate files before choosing.
8. Open the note and run **Show the history of this note**. Choose an available version by time and source, such as Obsidian Sync, File recovery, a local copy or Git. Select **With note now** and choose the earlier wording of a paragraph. Use **Restore this version** only for the whole note. Orbit keeps a local copy of the note it replaces for 30 days.

Check that both devices show the intended wording and that sync shows no unresolved conflict. See [Device setup](../guide/devices.md), [Conflicting versions](../guide/two-versions.md) and [Edit history](../guide/versions.md).

## 4. Check a report before sharing PDF and Word files

Use a non-private report on a computer. Orbit excludes content from private link targets, but in a personal workspace you can export a private note itself. You cannot do so in a team workspace. Read the source and check the destination before sharing.

1. Create `Station B Raw Notes.md` with some test text. In the survey note, add `[[Station B Raw Notes]]`. Select a sentence, run **Comment on the selection or the note**, write a comment and press **Comment**. The thread appears beside the text without changing the body.
2. Run **Check this note**. Fix **Broken** items such as an unclosed code block, then review **Suggestions**.

<!-- markdownlint-disable MD033 -->
<!-- picture: export-gate -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/export-gate-en-dark.svg">
    <img src="../assets/readme/export-gate-en-light.svg" alt="A chart keeps its current result, a mention loses its at sign, and an internal link can become plain text. Hidden comments, margin comments and private embeds stay out." width="100%">
  </picture><br>
  <em>An export can still include sensitive words you wrote directly in the report. Check the text as well as the links.</em>
</p>
<!-- markdownlint-enable MD033 -->

3. Run **Export this note** and select **PDF** if needed. Check the paper controls above the preview and the omissions below it. Expand **Options**. In a narrow window, switch between preview and options.
4. Under **Links and saving**, check **Links to other notes**. The initial **Open in Obsidian** setting can include `obsidian://` addresses with the vault name. Use **Preview linked notes** for resolved links. Leave **Properties of the note** off, its initial setting.
5. Choose **Keep the text only** in the warning, or **Text only** in the link options. **Path text** shows paths and **Embed linked notes** adds content. For this exercise, check that only the link text remains.
6. Select **Open when saved** if you want to inspect the result immediately. Press **Export** and save outside the vault.

<!-- markdownlint-disable MD033 -->
<!-- picture: export -->
<p align="center">
  <img src="../assets/readme/plate-export-en.png" alt="Above, a PDF preview with paper and page controls. Below, the Markdown preview lists omitted properties and links converted to text." width="100%"><br>
  <em>The list next to the Markdown preview belongs to that format. For Word, review the differences under Options.</em>
</p>
<!-- markdownlint-enable MD033 -->

7. Run **Export this note to Word**. Check **Options** for differences, then press **Export** and save the `.docx` file. Internal note links become plain text.
8. Open both files. Check the headings, text and link wording. Look for any comment, private excerpt or `obsidian://` address that should not be there. In the PDF, also check text selection and heading bookmarks.

If export stops for privacy reasons, check the source, destination and any linked files, including those under `private/` and `Orbit-Ob/private/`. Remove unintended embeds. Do not move private material into a shared folder to get past a warning.

If Obsidian's own PDF dialog opens, run **Find in settings** and check Orbit's PDF export option. For missing Chinese, Japanese or Korean characters on Windows or Linux, select an installed font that supports them in **Options**. Native mobile PDF export lacks bookmarks, page ranges and batch export. See [Note checks](../guide/check-note.md) and [Export settings, headers and Markdown bundles](../guide/export.md).

## 5. A small team space with review and a decision

Use two computers with Git. Each person needs a separate clone of the same disposable test repository. A team workspace requires Git. Disconnect Obsidian Sync for this vault first. Check the shared files and Git history before giving anyone access. Never convert a working personal vault for this exercise.

### Set up the team and check devices

1. On the first computer, open the test vault. In **General**, find **Workspace** and press **Set up a team workspace**. If this is already a team workspace, skip setup. Never set up the team independently on both computers.
2. Enter the team name and your name. Review what others will see. Under **Advanced settings**, confirm any additional private folder before sharing. That folder name applies at any depth, alongside the built-in private folders and Git exclusions. Later, a maintainer can check **Additional private folder** under **Sync and backup**. Unconfirmed protection can pause sending.
3. Confirm setup and check **Git sync** under **Sync and backup**. Wait for **Synced**. Run **Open identity and devices**, open **Members** and press **Copy invitation link**. Send the link privately. It grants no repository access.
4. After the first sync, the other person opens an up-to-date clone as a vault and [joins the team](../guide/join.md). Open the invitation in that vault. Compare the displayed code with the device owner in person or by phone. Select only the verified device and confirm the named owner. If a device is missing, check the vault and sync again.
5. Verify devices in both directions. On individual rows, use **It’s mine** only for your own device and **Confirm as their device** for the other person's. Confirmation alone does not authorize spending or override limits on remote agent requests.

<!-- markdownlint-disable MD033 -->
<!-- picture: people-access -->
<p align="center">
  <img src="../assets/readme/plate-people-access-en.png" alt="The member and group lists sit beside two examples of folder rules. Two members may edit the field log, but only one is responsible for it." width="100%"><br>
  <em>Choosing who is responsible for a folder does not set who may edit it.</em>
</p>
<!-- markdownlint-enable MD033 -->

6. Create the `Reports/` folder and write a short paragraph in a new note named `Autumn Survey.md` inside it. Right-click the folder and choose **Who can edit…**. Select the permitted editors, including the author, and name the person responsible. Notes inherit the nearest applicable rule.
7. A maintainer can enable **Enforce folder edit rules** to make restricted notes read-only instead of merely warning. Sync may hold an existing unauthorized edit for review. Request access if offered.

### Review a specific version

1. As the author, open the shared note, run **Ask for a review** and select the other eligible member under **Reviewers**. Submit and check for **Needs review**. The author cannot review their own request.
2. After sync, the reviewer opens the note from the Inbox and presses **Request changes**. Enter a specific request in **What should change?** and confirm.
3. The author edits the note and chooses **Mark revised**. When the status is **Revised, ready for re-review**, the reviewer checks **What changed** and presses **Approve** if satisfied. Look under **More** if necessary. Short labels include **Revised** and **Changes**.

An outstanding request for changes takes precedence over another reviewer's approval. **Approved** applies to one version. If that version changes, Orbit waits for 5 minutes without further edits before reminding the relevant reviewer.

<!-- markdownlint-disable MD033 -->
<!-- picture: decide-review -->
<p align="center">
  <img src="../assets/readme/plate-decide-review-en.png" alt="A decision records why the survey date stayed the same. Beside it, a report shows what changed since approval and offers another review." width="100%"><br>
  <em>A decision keeps its reason. Reviewers can compare versions when both texts are available. Very long notes may not have a full saved copy.</em>
</p>
<!-- markdownlint-enable MD033 -->

### Vote on the next site

1. Run **New decision**, enter `Next sampling site for winter survey` and press **Create**. In **New option, Enter to add**, type `North Reef` and press Enter. Add South Pier the same way.
2. In the draft, check **Voters** (initially **Everyone**) and **Minimum voters**, then press **Start the vote**. During **Voting**, each voter selects an option. Only people can cast ballots, settle the vote or approve a review.
3. When enough people have voted, the owner can press **End the vote** if voting is still open. Wait for the count and follow any tie-breaking prompt. For a result decided by votes, use **Add the reason** when offered.
4. On both computers, run **Show the state of sync** and choose **Sync now** if available. Check that both show the approved version, the same outcome and the recorded reason.

See [Team setup](../guide/lead-start.md), [Edit rules](../guide/lead-rules.md), [Review](../guide/review.md) and [Voting rules](../guide/vote.md).

## 6. Connecting and disconnecting an outside agent

Use an MCP client you trust on the same computer. It can read permitted content and make some changes without prompting. Use a test vault with no sensitive material. A [command-line script](api-operations-index.md#try-it-in-a-test-vault) uses the Obsidian CLI instead and needs no MCP connection.

<!-- markdownlint-disable MD033 -->
<!-- picture: models-tools -->
<p align="center">
  <img src="../assets/readme/plate-models-tools-en.png" alt="On the left, the selected model account, answer settings and monthly limit. On the right, Claude Code and Codex await their first calls above a log of AlphainO runs." width="100%"><br>
  <em>A program can be configured before it has ever called Orbit. Check its last use after the first request.</em>
</p>
<!-- markdownlint-enable MD033 -->

1. Run **Find in settings**, open **Agents**, expand **Advanced settings**, then open **Other programs**. Choose **Connect a program**. Select **Claude Code**, **Codex** or **Pi**, or choose **Other program** and enter its name. Press **Connect**.
2. For a preset, use **Copy** if a setup command is available. Check it against your client's version and run it privately, without saving it in shell history. Codex needs `ORBIT_MCP_TOKEN` in its environment. For **Other program**, configure the supplied local URL and authorization header in the client. Keep credentials out of the vault, screenshots and shared files.
3. If you close the dialog too soon, choose **How to connect**, then **Show connection command**. For clients that do not read MCP instructions, choose **Save** beside **Instructions for outside agents** to save `orbit.md` where the client reads skills.
4. Ask the agent to list active modules and create one disposable task. Check that **Waiting for first call** changes to a recent time and that the task appears on the board. Open the completed change, choose **Take back this change** if offered and verify the task is gone.
5. To try an approval without deleting anything or raising a spending limit, ask the agent to switch the window's appearance. Review the proposed change and choose **Don’t** rather than **Allow**. Confirm that the appearance stayed the same. Review standing choices under **When agents ask me first**.
6. If the client times out, do not resend the change. If the reply includes a `plan`, check it with `tool.get-steps` in the same session; if not, ask the person to check Orbit. [MCP recovery rules](api-operations-index.md#mcp-on-this-computer) explain when a repeated request counts as a retry.
7. In **Other programs**, press **Disconnect** next to that client. Orbit revokes its token and signals active requests to stop. Try reading again with the same connection: the request should fail. Remove the client's saved configuration separately.

Disconnecting an MCP client does not disable the command line. See [Calling Orbit from agents and scripts](api-operations-index.md) for connection limits, permissions, previews and refusal codes.
