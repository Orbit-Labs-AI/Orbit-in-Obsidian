# Chapter 6: AlphainO, search and memory

English | [简体中文](06-alphaino-agent-search-memory.zh-CN.md)

Use a private chat to ask AlphainO about a passage or file. Use a team chat for a text question and answer everyone in the team may read. Before using a hosted model, check who receives the material and which account pays. [Remote search](#search-search) has separate permissions and can send excerpts even when you aren’t asking a question.

<!-- markdownlint-disable MD033 -->
<!-- picture: assistant -->
<p align="center">
  <img src="../assets/readme/plate-assistant-en.png" alt="The consent dialog names the receiver, prices and limits. A local search finds field logs about a storm. AlphainO cites two logs and explains why the cause of the mussel loss at B2 is uncertain. Memory lists survey facts." width="100%"><br>
  <em>The field logs support the storm hypothesis, but there was no count immediately after the gale. Open the cited notes to check the evidence.</em>
</p>
<!-- markdownlint-enable MD033 -->

## The modules of this chapter

| Module | What it does | Can you turn it off? | Guide |
| --- | --- | --- | --- |
| [AlphainO (`alphaino`)](#alphaino-alphaino) | Answers questions in private or team chats and cites sources. | Yes | [Talk with AlphainO](../guide/chat.md) |
| [Agent (`agent`)](#agent-agent) | Tracks a request until the answer is placed or held for your decision. | Yes | [Decide what agents may do](../guide/agents.md) |
| [Models (`model`)](#models-model) | Checks the model, paying account, consent and limits. | Yes | [Choose models and limit the cost](../guide/models.md) |
| [Search (`search`)](#search-search) | Finds notes, attachments and items by words or meaning. | Yes | [Find something again](../guide/find.md) |
| [Memory (`memory`)](#memory-memory) | Keeps facts for later questions. | Yes | [See what agents remember](../guide/memory.md) |
| [Context (`context`)](#context-context) | Checks which sources the agent may read and whether they changed. | Yes | [Ask an agent from a note](../guide/ask-agent.md) |
| [Logs and state (`logs`)](#logs-and-state-logs) | Shows what a run did, what failed and what still needs attention. | Yes | [See what was done](../guide/done.md) |
| [Tools (`tool`)](#tools-tool) | Lets agents look up instructions and request changes. | Yes | [Decide what agents may do](../guide/agents.md) |
| [Remote requests (`delivery`)](#remote-requests-delivery) | Delivers a signed request to another device and tracks its receipts. | Yes | [Ask somebody else's agent](../guide/others-agents.md) |

Use **Features** in settings to switch modules off. Dependent modules stop too. [Chapter 1](01-architecture-kernel-store.md) explains what happens to views, commands and records.

## How they work together

Why did the mussel count fall? Use [Search](#search-search) to find the field logs. In a private chat, select the passage in the autumn report and attach the logs you want AlphainO to compare. [Context](#context-context) checks the sources you chose and may add relevant [memories](#memory-memory). Drafting the question does not call the model.

Before sending, check the agent, model, thinking level, paying account and destination above **Send**. If consent is missing, choose **Set up** beside the request or **Read and decide** in Agents settings. [Approving a model](#models-model) saves permission. You still need to send the question. [Models](#models-model) reserves the highest estimated cost against your monthly limit before sending.

Open **What was read** to check the answer against the logs before you use it. [Logs and state](#logs-and-state-logs) shows what happened during that run. For an estimate across runs, open **This month’s usage** in the model settings.

```mermaid
sequenceDiagram
    participant You as You
    participant Chat as Private chat
    participant Sources as Context
    participant Account as Model account
    participant Page as Report
    You->>Chat: Select the passage and attach field logs
    Chat-->>You: Show the destination and account
    You->>Chat: Send after granting permission
    Chat->>Sources: Check access and source versions
    Sources-->>Chat: Return available passages and omissions
    Chat->>Account: Check consent and reserve estimated API cost
    Account-->>Chat: Return the answer
    Chat-->>You: Show sources and any changes
    You->>Page: Insert the answer after checking the evidence
```

## AlphainO (`alphaino`)

AlphainO is Orbit’s built-in agent. Run **Open AlphainO** to chat. **Ask AlphainO about this** adds a question about the selection or note to the end of your draft without sending it.

### Private and team chats

In **New chat** or **New private chat**, select a passage, name a note with `@`, or add a file with **Attach**, drag or paste. A selection stays underlined across panes without changing the note. On a phone, **Attach** opens the system picker and the passage appears above the input field.

The preview explains why each file will be left out: oversized, locked, damaged, unsupported or unavailable files, excluded folders, unreadable pictures and image-only scans. Search may recognize text in a scan that chat cannot read.

In **New team chat**, type a text-only question and choose **Send to team chat**. There are no attachments, selected passages, source picks or per-question model choices. Do not enter secrets. Orbit blocks detected secrets.

In a team workspace, the starter’s AlphainO answers on their device. Git syncs new team questions and complete replies. Other members can read them and see who started the chat. Private chats and attachments, stopped runs and answers containing detected secrets stay local. A reply that hasn’t synced is marked accordingly. A run that has read private material cannot post a shared answer.

In a personal workspace, chats travel with your private records through Obsidian Sync, or through Git if you included them there. See [Sync and backup](02-sync-history-security.md#sync-and-backup-sync).

### Check and reuse the answer

**What was read** lists the sources of an answer with their versions, including notes the agent found while answering. Look for **Changed since it was read**, **No longer there** or **Not on this device yet**. Orbit hides titles and addresses you can no longer access.

**Put into the note**, **As a comment**, **New note** and **Copy** reuse the answer without calling the model again. If the destination or its sharing has changed, check it first. **Undo** reverses edits that nobody has changed since and explains what remains. You can redo an undo.

While AlphainO answers, new questions wait in line. Press **Stop** to change direction. An interrupted answer keeps the text written so far, and **Go on** continues the same question.

### What AlphainO can take into account

The supplied material and the chat history each have room for 60,000 characters. If the history is longer, AlphainO keeps the newest complete exchanges that fit and says how many it left out. With [Tools](#tools-tool) on, it can look up instructions, search, read more, request changes or ask you for clarification. Otherwise it answers only from the material it was given. Just before calling the model, Orbit checks access, consent and keys again and stops if something has changed.

### Chat history and preferences

Chats group by activity and date, with deleted private chats listed separately. Search by text or pinyin. This device remembers the chat open in each tab outside the vault layout file. Each private chat remembers its model and thinking level for future questions. **Rename the chat**, **Delete chat** and **Restore** apply to private chats. Deleting hides a chat on all synced devices but keeps its records. Erasing it for good, where available, is a [separate action](01-architecture-kernel-store.md#deleting-and-erasing).

In **Agents**, under **Answers and spending**, set **Answer length** to **As needed**, **Short** or **Thorough**. Instructions in the question take priority. **Instructions for AlphainO** applies only to private chats. If earlier instructions ever reached the shared history, enter them again.

**Enter key sends message** is on by default. Shift+Enter adds a line. If you turn the setting off, use Mod+Enter to send. Touch keyboards use Enter for a new line.

### What an agent can do

Agents read chats with your permissions but cannot start team chats. Creating a question does not call a model. To accept an agent’s suggestion to open a conversation or question, choose **Open the chat** or **Look at it**.

| Purpose | Operations |
| --- | --- |
| Find chats and check sources | `alphaino.list-chats`, `alphaino.get-chat`, `alphaino.get-sources` |
| Draft a question | `alphaino.create-question` |
| Rename a chat or change future model choices | `alphaino.update-chat` |
| Prepare or clear the next question’s sources | `alphaino.set-next`, `alphaino.clear-next` |
| Delete or restore a private chat | `alphaino.delete-chat`, `alphaino.restore-chat` |
| Undo an answer’s edits with your permission | `alphaino.undo-run` |

See the [AlphainO reference](../reference/alphaino.md) for access rules and operations available only during a run.

## Agent (`agent`)

To get an answer in a note, comment, task or decision, [choose an agent](05-collaboration-comments-messages.md#mention-mention) there. Check **Who is asked** or **Who is asked when you send**. The preview shows the wording, destination, model, paying account, limits and latest start time.

A local request starts after you confirm it and Orbit has saved it on the intended device. Each request has an ID of its own, so it never runs twice. One request runs at a time and up to 5 can wait. Orbit checks the terms again when a request starts.

```mermaid
flowchart LR
    A[Confirmed] --> B[Waiting]
    B --> C[Running]
    C -->|Question to you| D[Paused for your reply]
    D --> C
    C -->|Passage unchanged| E[Answer in the note]
    C -->|Destination needs a choice| F[Waits for your decision]
    F --> E
    C -->|Obsidian closes| G[Interrupted]
    G -->|Resume| C
```

### Follow, stop or recover a run

Closing a pane does not stop a run. Each view shows the same status, reason, next step and unread reply count. **Stop** works until writing begins, even if a request hasn’t arrived. Use **Ask again** for an expired request, a failure or an answer that missed the point.

Under **Run limits**, **Longest run** defaults to 60 minutes (1 to 240). If the agent needs clarification, it asks one question at a time. Edit **Your answer** or keep the suggestion, then choose **Answer and continue**. While it waits, the timer is paused and no model is called.

After a restart, unfinished work is marked as interrupted. If a write was in progress, its outcome may be uncertain. Previews stay on this device, and **Resume** checks access and allowance again. **Try again after an interruption** is off by default. If you turn it on, Orbit retries an interrupted local request once, provided that no action was taken and no answer written. This can cost another model call. Agents need your permission to change these settings.

### Place, undo or propose changes

While the agent writes, its answer appears over the editor and the file does not change. Once it is finished and the passage is unchanged, Orbit writes the answer below it. In some cases the answer waits under **Waits for your decision**: if it would replace text, if a source is private or missing, if the location is uncertain, or if a remote source is no longer shared. See [how to compare, insert, copy or discard an answer](../guide/ask-agent.md).

**Undo the answer** removes the text if nobody has changed it and Orbit can still find it, even after a heading has moved. After an interrupted write or undo, **Check the note** shows the result without editing anything. Orbit goes by its record of the write, because identical text alone proves nothing. It never writes to a deleted destination or applies the same decision twice.

For **Proposed changes**, choose **Apply changes**, **Dismiss** or **Undo**. Orbit checks access and versions at each step and skips notes that have been shared in the meantime. In a team, a run that has read private material can propose only private changes, and a run for another member can never propose private ones. [Activity](05-collaboration-comments-messages.md#activity-activity) names the agent, its model and its owner. Only people can vote, approve, reach a final decision or accept a task result.

### Outside programs and Swarm

Under **Other agent programs**, use **Check again** and **Connect** to let a desktop program answer questions from Orbit. [Tools](#tools-tool) works in the other direction: an outside program asks Orbit to read or change something.

Orbit starts the program in an empty temporary folder and hands it only the permitted context. The folder does not keep a program from opening other files on the computer. It is removed when the program ends. **Disconnect** stops active work. Custom paths stay on this device. If the notice you agreed to changes, Orbit asks for your consent again.

| Program | What to check |
| --- | --- |
| Claude Code | Orbit disables tools and stops the run if the program reports tool use. |
| Pi | Its own tools are off. It can use permitted Orbit tools. Each member, account and device has a separate profile. Sign in or out in a terminal. Orbit checks status without refreshing credentials. Switching profiles requires consent. Signing out stops work without switching accounts. |
| Codex | Orbit disables tools by name. New tools may remain available. Check replies for other members before sharing. |
| Antigravity | Orbit refuses its permission requests, but the program’s own permissions may still let it read other files. Check replies for other members before sharing. |

Swarm can split your own running request into up to 12 parts across 2 levels. **Parallel Swarm subtasks** accepts 1 to 8 (default 2), but at most 4 run at once across this device. A Pi subscription cannot power Swarm subtasks. Choose an API model for AlphainO instead.

**Swarm progress** combines results and costs without counting a part twice. After a restart, queued parts for connected programs can continue; running parts are marked interrupted.

### What an agent can do

Agents can inspect and stop runs or subtasks, read held answers and split your active requests. Only you can initiate or resume a request, answer a clarification, decide on proposals, connect a program or place a held answer.

| Purpose | Operations |
| --- | --- |
| List programs or parts, or read a held answer | `agent.list-programs`, `agent.list-parts`, `agent.view-answer` |
| Stop a request, or one part together with its children | `agent.stop-request`, `agent.stop-part` |
| Split an active own request or record a part run's progress | `agent.start-part`, `agent.update-part` |
| Discard a local answer with your permission | `agent.drop-answer` |
| Disconnect an outside program and stop its current answer | `agent.disconnect-program` |
| Classify a change or format attribution for an update | `agent.credit-activity`, `agent.describe-attribution` |

See the [Agent reference](../reference/agent.md).

### Alone, in a team and on a phone

In a personal workspace, only you and your devices can ask your agents, and no other names appear. **When agents ask first** says which changes agents on this device make without asking and which wait for you. Votes, approvals and conclusions always stay with people.

In a team, **Requests from teammates** decides, for each device, who may ask for replies in shared comments. Once the daily limit is reached, or if it is 0, each request waits for **Allow once** or **Decline**.

On a phone, AlphainO runs on the phone itself. Programs on your computer appear through [Remote requests](#remote-requests-delivery). Swarm can use AlphainO on the phone or ask your computer.

## Models (`model`)

In **Agents** settings, **Model and accounts** shows what needs attention and offers the next action. [Choose a model and account](../guide/models.md) before sending. Orbit’s estimated monthly limit covers hosted API calls on this device. A Pi subscription uses its own account outside that limit and only answers questions you ask directly on the signed-in computer. Connected programs use their own accounts. Model settings also show **This month’s usage** and **Change limit**.

**Choose a model** lists supported models, starting with Anthropic, Google and OpenAI. You can select a model before adding its account. Unavailable models say why. **Thinking level** offers only supported choices. Orbit never substitutes another **Account that pays**.

Model choices, accounts, permissions, usage and servers are separate for each member. When you claim a team identity, your earlier settings come with you. [Accounts](02-sync-history-security.md#accounts-auth) stores API keys outside the vault in Obsidian Secret Storage. Orbit reads them at send time. Removing an active account stops its requests.

### Approve sending and cap the cost

**Read and decide** opens **Who receives what you ask**. Check the provider, model, address, payer, price per million tokens (or unknown), limits, routing and quota. OpenRouter chooses the first receiver with fallback disabled. Google may use free-tier inputs to improve products. Orbit cannot tell which tier applies.

**Agree** saves permission without sending the question. Changes to the account, key, model, address, price or notice invalidate consent. Compare **What you read last time** before agreeing again. **Stop sending** revokes consent. Switching payers stops streaming answers. Undo does not restore permission.

For hosted API calls, Orbit itself sets the address, account and key and follows no redirects. It checks your saved choices again before sending and stops if they keep changing or the request is too large. If the provider reports an error, Orbit explains it in plain words.

| Limit or report | Rule |
| --- | --- |
| **Monthly cost limit (estimated)** | Under **Answers and spending**, the default is 20 US dollars. Set 0 for no limit. Without a device setting, a stricter limit from an earlier team setup applies. |
| **This month’s usage** | This device’s estimates by model and account, not a provider bill. A balance or rate refusal marks the account exhausted until a request succeeds. Orbit cannot see the remaining balance. |
| **Maximum tokens per answer** | Under **Run limits**, the default is 16,000 including thinking, tool calls and retries. Set 0 to let the model decide. If a model cannot keep to the limit, nothing is sent. If thinking alone needs more, `model.status` names the minimum. |

Before sending, Orbit reserves the highest cost the call can have at published prices. If the provider does not report the full usage, that estimate stays, even after a restart. A call that was not sent counts as 0, and so does a call whose price is unknown; the latter is still refused once the limit is reached. The limit does not cap your bill across several devices, nor does it cover charges Orbit does not know. Your own servers are exempt.

### Use your own model server

On a computer, press **Add** beside **Your own model server** to set up Ollama, LM Studio, vLLM or llama.cpp. Over the internet the address must use HTTPS; on this computer or a private network, HTTP is allowed. Saving the address makes no request.

If the server needs a key, verify the address under **Connect an account**; the key is tied to that address. A server without a key needs no account. Press **Check** to request the list of models. The check is free, sends no note text and grants no consent, and only you can start it. If the address, the key setting or the list changes, your consent ends, even if you undo the change. **Remove** leaves the server itself running.

### Models for search by meaning

To search by meaning on your computer, choose **Check the local search model**, which opens **Find by meaning on this device**. **Check size on Hugging Face** fetches only information about the model. **Agree and download** shows the size before you start. Orbit then checks the license, the free space and the downloaded file, and tries out the model, EmbeddingGemma 2. The model is stored outside the vault; a folder inside the vault or a symbolic link is refused.

The model runs in llama.cpp. If the computer does not have it, Orbit downloads and verifies an official build (MIT license), which does not update itself. If no build fits the computer, Orbit says that the model cannot run. **Turn off** clears your choice. **Remove the local model** deletes the model and any llama.cpp build Orbit downloaded unless another member still uses them. In that case, only your choice is cleared.

A computer can also use a vector or ranking model from your server or Google. Each member approves the account separately for each use. Changing payers stops searches. Changing or disabling a search model revokes permission until you grant it again. See [what a search sends](#search-search).

### What an agent can do

An agent can read the usage and see what is ready, select a model or thinking level and withdraw consent. `model.choose` returns the previous choice in `back`, so that it can be undone. AlphainO is told not to switch models on its own. Only you can grant consent, select the payer, manage servers and install or remove a local model.

| Purpose | Operations |
| --- | --- |
| List models, check readiness and payer accounts | `model.list`, `model.status`, `model.list-accounts` |
| Read this month's usage estimate and local search model status | `model.list-usage`, `model.local-info` |
| Choose a model or thinking level and keep the previous value for Undo | `model.choose` |
| Withdraw permission to send through an account for one use or all | `model.delete-consent` |

Changing `model.month-limit` or `model.longest-answer` requires your permission. Phones can use hosted models. Pi sign-in, your own servers and search models require a computer. See the [Models reference](../reference/model.md) for all operations, including cost reservation and settlement.

## Search (`search`)

Run **Open search** or enable **Orbit search in the magnifier**. Search covers notes, headings, paragraphs, table rows, attachments, tasks, comments, projects and decisions. It recognizes exact phrases, Obsidian syntax, spelling variants, initials and pinyin. Try `heading:` to limit matches to headings, or `links:` and `linked-from:` for links. Matching passages appear under a single note title. Press the summary below the results to check coverage. Use **Saved searches** to repeat a query. With Orbit in the magnifier, **Search in Obsidian** opens a temporary tab until you select another tab in that sidebar.

In **Filter and sort**, **Go on from the finds** extends results by one or two steps. It follows links in either direction, common tags, headings naming another note and similarities in meaning. Up to 30 related notes follow direct matches, each with a reason such as “Linked from Ferry”.

<!-- markdownlint-disable MD033 -->
<!-- picture: search-pipeline -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/search-pipeline-en-dark.svg">
    <img src="../assets/readme/search-pipeline-en-light.svg" alt="With a local model, “how salty is it” finds a field log that says “salinity 31.2”. With consent, the ranking model receives the query, titles, headings and excerpts for up to 20 results." width="100%">
  </picture><br>
  <em>The local model matches “salty” to “salinity”. Sending results to a ranking model requires separate consent.</em>
</p>
<!-- markdownlint-enable MD033 -->

### Index and meaning search

The index stays on this device and is updated as files change. It covers notes, aliases, visible items and PDF, Word, Canvas and text attachments. On a computer it is loaded shortly after startup; on a phone or tablet it is read when needed and released again soon after. Select the count at the bottom to see **What was searched**. **Build the index again** under **Search index** refreshes the cache without editing notes.

Before typing, choose **What can I find in attachments?** to check what this device reads. Orbit matches words or filenames, not visual similarity.

For PNG, JPEG, WebP, HEIC and BMP images and PDF pages without text, macOS uses Apple Vision. Windows uses Windows OCR with matching language packs and, for WebP or HEIC, the required codecs. Recognition runs on the computer. Linux, phones and tablets match these files by name only and report what they cannot read.

Word, name and pinyin search need no model. On supported computers, meaning search defaults to local EmbeddingGemma 2 after you approve the download. Once installed, it needs neither an account nor a network connection.

### What can leave this device

After you approve a remote vector model, indexing can send eligible passages and a search can send your query. Private and excluded passages stay out. An agent’s own query goes only to a local model. Shared agent searches skip private items and don’t count as private reads.

For both people and agents, **Folders left out of search**, hidden paths and Obsidian exclusions apply even across differences in case or Unicode. Personal workspaces omit team filters. Phones and tablets use no vector or ranking models. They match attachments by name and can read one file of up to 20 MB on demand.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Search notes, items and attachments | `search.find`, `search.list-excerpts` |
| Copy scoped result links | `search.copy` |
| Check or rebuild the local index | `search.status`, `search.rebuild` |
| Save or delete a saved search | `search.save`, `search.delete` |

See the [search reference](../reference/search.md).

## Memory (`memory`)

Memory keeps facts beyond one chat. Use **Remember this** on a selection or **Add memory** on a task or project. Use **Details (optional)** for context. Under **Add details**, set **Since** or **Until** only when a date matters. You may write an entry without a source. An agent must give the source and quote the exact words.

Run **Open Memory** for **Current** or **Timeline**. Filter by **Subject**, **New from agents** or **Needs a look**. Subjects can be people, projects, dates or your own categories such as `Suppliers/North Press`.

### Correct a mistake or record a change

If a quote changes or disappears, **Sources** marks the entry **Needs a look**. Check it and select **Still true**, edit it or remove it. If the sampling day was entered incorrectly, **Correct** fixes the entry and keeps its history. If the lab moved sampling to another day, choose **It has changed** and **Record change**. The old entry ends the day before the change.

**Merge** keeps all sources. **Sum up** drafts a private question from selected entries. **Forget** removes entries and summaries derived from them.

**Automatic memories of agents** and **Memories sent with questions** start on. An agent can save up to 5 private entries per answer and 20 per day. Those limits don’t apply to entries you write. **Undo** and **Change** appear below the answer. The agent won’t recreate undone or forgotten entries. **Most memories per question** defaults to 12 and allows up to 40.

### Alone, in a team and on a phone

New entries are private. Personal workspaces hide sharing controls. In a team, you can check and share an entry without its private sources. Anyone in the team may correct it; only its author can remove it. You may also lend a single private sentence to a shared answer. The agent sees no details or sources, and only you see the usage notice. The same rules apply on mobile.

### What an agent can do

An agent that has read only a short sentence cannot overwrite unseen details or write into another person’s memory.

| Purpose | Operations |
| --- | --- |
| Browse subjects and look up entries | `memory.list-subjects`, `memory.list`, `memory.get`, `memory.list-fitting` |
| Save, correct, replace or merge | `memory.create`, `memory.update`, `memory.replace`, `memory.merge` |
| Confirm a changed source or forget | `memory.confirm`, `memory.forget` |

See the [memory reference](../reference/memory.md).

## Context (`context`)

When you ask about a passage, note, comment or task, Context gathers what the agent can read, including nearby headings, table rows and visible discussions. It has no separate page. Check the sources and omissions beside the answer.

| Check | Why it matters |
| --- | --- |
| Length | If there is too much material, Orbit keeps complete passages, starting with those nearest your selection, and says what it left out. |
| Version | Orbit checks notes, unsaved edits, records and threads before sending. Moving or deleting a file or changing its privacy invalidates the earlier selection. |
| Access | Orbit checks each passage against the caller’s rights. Only your own private question to your agent can include private sources or selected private memories. |

A request from another member skips private passages even inside shared notes. Replies omit inaccessible parent titles. A hidden record and a missing one produce the same result on all devices.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Check whether cited sources changed | `context.check-sources` |
| Read visible threads for a task or comment | `context.discussion` |
| Check privacy status of record keys | `context.record-privacy` |

See the [context reference](../reference/context.md).

## Logs and state (`logs`)

Run **Open Logs and state** to filter by date, person, agent, item or event. Open a run to check its question, sources, edits, duration, cost and outcome. Follow an item link or use **Undo** on reversible edits that haven’t changed. **Open current state** shows jobs, pending confirmations and blocked sync items.

### What a report can contain

Workspace history comes from shared or private records. This device also keeps errors, refusals, failed jobs and sync failures for 14 days, up to 200 per day, and the course of up to 1,000 runs for 30 days. Such a record can contain the titles of sources and the first 400 characters of the question, including any quoted text.

Check **Copy a report** before sharing. Orbit filters recognized secrets, shortens home directory paths and omits names, paths, titles and content unless you include them. Agents can export only a redacted report. Personal workspaces omit member filters. On mobile, use the bottom sheet to select text if the clipboard is unavailable.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Read log entries, one run or current state | `logs.list`, `logs.get-run`, `logs.state` |
| Export a redacted troubleshooting slice | `logs.export-report` |

Only you can clear device logs or traces. This leaves workspace history intact. See the [logs reference](../reference/logs.md).

## Tools (`tool`)

<!-- markdownlint-disable MD033 -->
<!-- picture: models-tools -->
<p align="center">
  <img src="../assets/readme/plate-models-tools-en.png" alt="Three windows. Left: the settings of AlphainO with the account in use, “My key” at Anthropic, the length of answers, instructions for every answer and a monthly cost limit of 25 US dollars. Top right: the programs Claude Code and Codex, set up and waiting for their first call, and the agent programs on this computer. Bottom right: the log of today with the runs of AlphainO, finished or stopped, and their times." width="100%"><br>
  <em>A program can call Orbit’s tools or answer a question from Orbit. These connections have separate controls.</em>
</p>
<!-- markdownlint-enable MD033 -->

Tools lets AlphainO, scripts and connected desktop programs such as Claude Code, Codex and Pi use Orbit's operations. Below each answer you find the changes that were made and any steps that need your permission.

### Which changes need permission

Changes that can be undone are carried out directly. Orbit asks first when a step would send something out of the vault, change permissions or cost limits, write to shared records after private ones were read, or do something that cannot be undone. Set exceptions in **When agents ask me first**. Some actions, such as erasing for good, are reserved for people, and no permission passes them to an agent.

```mermaid
flowchart TD
    A[An agent requests a step] --> B{Reserved for people?}
    B -->|Yes| C[Refused]
    B -->|No| D{Sends out, changes rights or cannot be undone?}
    D -->|Yes| E{You allow it?}
    D -->|No| F[Carried out, can be undone]
    E -->|Yes| G[Carried out]
    E -->|No| H[Skipped]
```

One change is the title of the window; several are listed there, each with its own box and what it would change. Choose **Allow** for all or selected changes, or **Don’t allow** to decline. The menu beside them lets you say what to do instead.

An agent submits the changes of one answer together, with `tool.run-steps`. Independent steps that can be undone run at the same time; the others wait their turn. **Stop** takes effect between steps. The result lists completed and skipped steps with links to the items, and offers **Take back this change** or **Undo** where possible. The `read` tool refuses changes and requests to open pages, notes or settings.

If a change shortens a longer note by a quarter or more, or replaces a large part of its lines, Orbit marks it as a major rewrite so that you look at it more closely.

### Connect an outside program

On a computer, **Connect a program** under **Other programs** starts an MCP server that only programs on this computer can reach, at `127.0.0.1`. Its key stays outside the vault in Obsidian Secret Storage. Find the setup command under **How to connect** and **Show connection command**. This connection exposes no private records. **Disconnect** revokes access immediately.

Built-in skills omit disabled modules. Read them through `tool.get-help` or export **Instructions for outside agents**. For schemas, CLI options and dry runs, see [Calling Orbit from agents and scripts](api-operations-index.md).

Personal workspaces omit team actions. In teams, permission to write shared records after reading private material lasts only for the current chat. Phones and tablets retain change lists, confirmations and undo but have no local MCP or CLI.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Discover active modules, skills, fields and guides | `tool.get-help` |
| Run a batch of changes and check its status | `tool.run-steps`, `tool.get-steps` |
| Take back changes made by an answer | `tool.undo-steps` |

See the [tool reference](../reference/tool.md).

## Remote requests (`delivery`)

When you [ask another member’s agent](../guide/others-agents.md), the agent owner’s account pays. Only the built-in AlphainO can answer another member. An outside program can answer on another verified device of your own. A phone can request help from your computer or use a hosted model where sync and device identity are available.

```mermaid
sequenceDiagram
    participant You as You
    participant Page as Shared comment
    participant Dev as Other device
    participant Own as Agent owner
    You->>Page: Post the comment with a signed request
    Page-->>Dev: Arrive by sync
    Dev->>Dev: Check sender, device and content
    Dev->>Own: Ask for approval if no rule applies
    Own-->>Dev: Allow once
    Dev-->>You: Send receipts, received and working
    Dev->>Page: Answer in the thread
```

The signed request names the shared comment or message, the sender, the destination device and agent, the latest start time and any model or thinking level you chose. It carries no text from the note, comment or message, only a checksum with which the other device can tell whether the content has changed. Its signing key belongs to one vault. If the same request arrives twice, it counts once.

The chosen device checks the sender's [identity](02-sync-history-security.md#identity-identity) and compares the synced content with the checksum. Unconfirmed devices need **Confirm device** or **Check device**. If the destination was deleted or the content differs, nothing runs. In **Agents** under **Run limits**, **Remote messages not accepted** counts invalid signatures without naming unverified senders or issuing receipts. For team Git and personal sync options, see [Chapter 2](02-sync-history-security.md#sync-and-backup-sync).

### Approve, track and withdraw

Under the shared comment or message, **Your approval is needed** offers **Allow once** or **Decline** for this request. **Always allow this device** and **Always decline this device** set ongoing rules. **Stop allowing this device** and **Ask me again** clear a rule. **Withdraw approval** before work begins or revoke device permission mid-run to stop it. Changing a rule never restarts finished work.

**Daily remote requests** defaults to 20 requests from others per device and resets at local midnight. Your own devices don’t count. At the limit, requests wait for **Allow once** or **Decline**, even if you set the limit to 0 or previously trusted the device.

| Receipt state | Meaning |
| --- | --- |
| **Sent. Nothing heard yet** | No receipt. The device may be offline or asleep. Work may or may not have started. |
| **Received on the other device** | Delivery confirmed. No confirmation of work yet. |
| **Working** | The receiving device reported a start. |
| **Answered** | The selected agent replied in the original thread during this run. |
| **Couldn’t answer** | The signed reason distinguishes withdrawal, an owner stop, refusal, a model limit or failure. You can ask again. A verified answer takes precedence. |

Before a start is reported you can **Withdraw**, including from another verified device. **Withdrawal sent. Waiting for a reply** does not prove the request never ran. Status cannot distinguish a request awaiting sync from one already picked up, or show when a device was last online.

After waking or reconnecting, Orbit checks arrivals first, then handles eligible requests in the order sent. A request expires after its latest start time. Interrupted requests do not restart automatically. The receiving device rechecks the request and permission and records a final receipt before starting the next one.

### What an agent can do

Only people can send, withdraw, allow or decline requests. An agent can read verified receipts, but must not resend just because a receipt is missing or only confirms arrival. Orbit itself records and publishes signed messages.

| Purpose | Operations |
| --- | --- |
| Read signature-checked receipts and reasons for a remote request | `delivery.status` |

See the [remote requests reference](../reference/delivery.md) for receipt details and refusal codes.

## Related pages

- [Chapter 5: Comments and messages](05-collaboration-comments-messages.md): mentions, comments and threads where a question starts and its reply lands.
- [Chapter 2: Devices, history and access](02-sync-history-security.md): how devices sync and establish trust.
- [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md): which decisions and approvals require a person.
- [Privacy and data in Orbit in Obsidian](../privacy.md): what Orbit stores, what it sends and what stays out of sync and logs.
- [Platform support](../reference/platforms.md): generated per-feature platform support and mobile differences.
