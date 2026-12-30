# Chapter 6: AlphainO, search and memory

English | [简体中文](06-alphaino-agent-search-memory.zh-CN.md)

Your notes stay in the vault until you send them. Before the first send, Orbit shows what goes to whom and what it costs. Changes an agent makes can be taken back, while voting, approving and deciding stay with people.

After this chapter you can ask beside a note, check what leaves this device and to whom, read what an answer cites, take back what it changed, and see what it remembered and what it cost.

<!-- markdownlint-disable MD033 -->
<!-- picture: assistant -->
<p align="center">
  <img src="../assets/readme/plate-assistant-en.png" alt="Four windows of AlphainO for one person. Top left: who receives what you ask, with the model, its prices, the address and the monthly limit, and the button “Agree”. Top right: the search for “severe weather” finds notes by meaning that don’t contain these words. Bottom left: the answer to why B2 lost so many mussels; it names the gale of 26–27 October, links two field logs and says what is not proven yet. Bottom right: the memory with short facts about the survey, its equipment and methods." width="100%"><br>
  <em>AlphainO answers from your notes and names its sources; before anything is sent, you see where it goes and what it may cost.</em>
</p>
<!-- markdownlint-enable MD033 -->

## The modules of this chapter

| Module | What it does | Can it be switched off | Read more |
| --- | --- | --- | --- |
| [AlphainO (`alphaino`)](#alphaino-alphaino) | Orbit's built-in agent: holds private or team chats and writes answers from what it read. | Yes | [Talk with AlphainO](../guide/chat.md) |
| [Agent (`agent`)](#agent-agent) | Carries a confirmed request to an agent and follows it to a placed or kept answer. | Yes | [Decide what agents may do](../guide/agents.md) |
| [Models (`model`)](#models-model) | Chooses which model and account answer, within consent and spending limits. | Yes | [Choose models and limit the cost](../guide/models.md) |
| [Search (`search`)](#search-search) | Finds notes, attachments and items by words or meaning on this device. | Yes | [Find something again](../guide/find.md) |
| [Memory (`memory`)](#memory-memory) | Keeps facts worth knowing with their sources and lends fitting ones to a question. | Yes | [See what agents remember](../guide/memory.md) |
| [Context (`context`)](#context-context) | Packs a citable, version-checked packet for a request under the caller's rights. | Yes | [Ask an agent from a note](../guide/ask-agent.md) |
| [Logs and state (`logs`)](#logs-and-state-logs) | Shows what happened, how one agent run went and what stands still now. | Yes | [See what was done](../guide/done.md) |
| [Tools (`tool`)](#tools-tool) | Lets agents read how to work and make reversible changes with one combined ask. | Yes | [Decide what agents may do](../guide/agents.md) |
| [Remote requests (`delivery`)](#remote-requests-delivery) | Carries a signed request from a shared comment or a message to another device and tracks receipts. | Yes | [Ask somebody else's agent](../guide/others-agents.md) |

Switches live in **Features** in settings. Switching a module off hides its views and commands and stops modules that need it, while notes and records stay. Context and Remote requests have no page of their own. You meet context when a question is prepared, and remote requests under shared comments.

## How they work together

Beside an autumn survey report, you open **AlphainO** and select the paragraph on tidal gauges. You add last November's field sheet with **Attach** and ask which measurements to repeat. Nothing is packed or sent before you press **Send**, and the passage stays marked across open panes without changing the note.

On this device, [Search](#search-search) finds earlier station notes by words and meaning, [Memory](#memory-memory) adds fitting memories you allow, and [Context](#context-context) gathers the passage, headings, nearby rows and visible threads under your current rights. Private sources enter only your own private question. Excluded folders and unreadable pictures stay out and are named beforehand.

Above **Send**, the terms line names the agent, model, thinking level, paying account and destination. [Models](#models-model) checks consent and reserves the highest estimated cost against your monthly limit. If you have not approved this receiver, **Who receives what you ask** opens first, and nothing leaves until you agree.

Before writing, AlphainO records which sources and versions went to the model. **What was read** links each cited passage and flags any that changed (**Changed since it was read**), vanished or lost your access. Press **Put into the note** to reuse the answer without asking again. A question in a note goes through [Agent](#agent-agent), landing below an unchanged passage or waiting under **Waits for your decision**. Further edits follow [Tools](#tools-tool), **Undo the answer** reverts unchanged work, [Memory](#memory-memory) may save one sourced private fact, and [Logs and state](#logs-and-state-logs) keeps the run and settled cost in **This month’s usage**.

```mermaid
sequenceDiagram
    participant You as You
    participant Alpha as AlphainO
    participant Local as Local search and context
    participant Model as Model and account
    participant Note as Note and changes
    participant Mem as Memory and logs

    You->>Alpha: Ask beside the report and press Send
    Alpha->>Local: Search and pack with your rights
    Local-->>Alpha: Give sources, versions and omissions
    Alpha->>Model: Check consent, receiver and cost limit
    Model-->>You: Ask first if terms changed
    You->>Model: Confirm sending question and sources
    Model-->>Alpha: Stream the answer
    Alpha->>Alpha: Record sources and versions read
    Alpha-->>You: Show answer and what was read
    You->>Note: Put into note or check and write
    Note-->>You: Undo while unchanged
    Alpha->>Mem: Keep sourced memory and run cost
```

## AlphainO (`alphaino`)

AlphainO is Orbit's built-in agent, running inside Orbit on its own worker through the model chosen in [Models](#models-model). Meet it in the **AlphainO** view, via **Open AlphainO**, or via **Ask AlphainO about this** on a selection or note (which only drafts a question after any existing draft). Steps are in [Talk with AlphainO](../guide/chat.md).

### Ask and read the answer

Select a passage, start **New chat**, **New private chat** or **New team chat** (or mention notes with `@`), and add files with **Attach**, drag or paste. The passage stays underlined across open panes without changing the note. The preview keeps out and lists unreadable pictures, oversized, locked or damaged files, image-only scans, unsupported types, excluded folders and files not yet here.

AlphainO packs the marked passages and the newest complete exchanges into 60,000 characters and says how many earlier entries were left out. While the [Tools](#tools-tool) module is on, it can also look up how Orbit works, read more, make changes under your rules and ask you back; with the module off, it answers only from what was read. Before the call it rechecks rights, consent and keys; any change stops the run unsent. Before writing, **What was read** records sources and versions (**Changed since it was read**, **No longer there**, **Not on this device yet**); unviewable sources hide titles and addresses, and other-viewer checks live in [Context](#context-context). The line below the answer also names the notes AlphainO read by itself while answering, each with the version it read; a private note read that way stays out of an answer others can see.

Reuse an answer once with **Put into the note**, **As a comment**, **New note** or **Copy**, without calling the model again. New questions wait while busy (press **Stop** first to redirect). Stopped or interrupted runs keep partial words with **Go on** (same question only) and **Undo** unless place or sharing needs review. While an answer for a place in a note is being made, its text grows at that place over the editor and not in the file; the note changes once, when the finished answer is put in. Undo reverts only unchanged edits, names what stayed and why, and can redo once more.

### Save chats and set how it answers

Chats sort by latest exchange and search by letters or pinyin; each tab's open chat stays on this device, outside the vault layout file. **Rename the chat**, **Delete chat** (hides across devices while keeping record files) and **Restore** apply to private chats; team chats group by member. Each private chat remembers its own model and thinking level for next questions.

Under **Agents** settings and **Answers and spending**, **Answer length** offers **As needed**, **Short** or **Thorough** (your question wins). **Instructions for AlphainO** stays private and never goes to team chats; re-enter any earlier text that reached shared history. Advanced **Enter key sends message** defaults on (Shift+Enter adds a line; Mod+Enter sends when off; touch Enter adds a line).

In a personal workspace, private chats follow your private records via Obsidian Sync, and via Git only when included. In a team, Git carries new team questions and complete replies while private chats and attachments stay local. A private chat in a team is answered on your own device and stays in your private records; an answer meant for others is refused once the run has read something private. Team replies run on the starter's local AlphainO, keeping stopped runs and answers with keys local; replies from another device show as not yet arrived ([Sync](02-sync-history-security.md#sync-and-backup-sync)). On a phone, **Attach** opens the system picker and shows the passage above the field.

### What an agent can do

Agents read chats under your rights and cannot start team chats (only you supply a team sending key; others read). `alphaino.create-question` writes a question without calling a model; opening requests wait for **Open the chat** or **Look at it**.

| Purpose | Operations |
| --- | --- |
| Open or find and read chats and their sources | `alphaino.open`, `alphaino.open-new`, `alphaino.list-chats`, `alphaino.get-chat`, `alphaino.get-sources` |
| Write a question into a chat without calling the model | `alphaino.create-question` |
| Rename a chat or set model and thinking level for next questions | `alphaino.update-chat` |
| Keep or clear passages, files and choices for the next question here | `alphaino.set-next`, `alphaino.clear-next` |
| Delete or restore a private chat | `alphaino.delete-chat`, `alphaino.restore-chat` |
| Take back changes of an answer, after your yes | `alphaino.undo-run` |

Fields, results, refusals and run-only operations are in the [AlphainO reference](../reference/alphaino.md).

## Agent (`agent`)

Agent carries one confirmed request on this device to an answer, below a note paragraph, in a comment or reply thread, or on a task or decision page. [Mention](05-collaboration-comments-messages.md#mention-mention) handles the `@` list; typing or pasting a name asks nobody. **Who is asked when you send** (or **Who is asked**) shows agent, model, thinking level, payer and destination. Steps live in [Ask an agent from a note](../guide/ask-agent.md) and [Decide what agents may do](../guide/agents.md).

A dry preview seals words, place, model, account, limit and latest start time before sending. Local requests start only after saving and your click here, rejecting requests addressed elsewhere. One request key prevents duplicate runs across copies, crashes or devices, and outbound calls never resend without a fresh yes. One request runs at a time, with up to 5 waiting and rechecking terms.

### Follow, stop or recover a run

If you close a pane mid-stream, the run continues. Every view shares **Waiting in line**, **Working**, **Writing the answer**, **Answered**, **Stopped** or **Not finished**, with reason, next step and unread reply count. **Stop** ends running or unarrived requests until writing begins; **Ask again** replaces an expired, failed or off-target run.

**Longest run** under **Run limits** defaults to 60 minutes (1 to 240). After a crash or closing Obsidian, nothing restarts alone: unfinished runs read interrupted (writing reads uncertain), previews stay here, and only **Resume** continues (`agent.resume-request` rechecks rights and allowance). **Try again after an interruption** defaults off because retries cost another call; agents ask before changing these advanced settings. For a clarifying question (one per request, clock paused, no model call), edit **Your answer** or keep the suggestion and press **Answer and continue** (rules and daily caps are rechecked).

### Place, undo or propose changes

An agent writes only where asked; votes, approvals, conclusions and acceptance stay with people ([Decisions](03-tasks-board-workflow.md#decisions-decision)). Previews save locally first, and complete answers write once under the run key. Unchanged note passages get the answer below; replacement, private sources, missing sources, uncertain places or unshared remote sources hold under **Waits for your decision**. Placement, diff, copy and discard buttons are listed in [Ask an agent from a note](../guide/ask-agent.md).

**Undo the answer** reverts unchanged text, even after headings move elsewhere when the place stays provable. For interrupted writes or undos, **Check the note** records state without editing; matching text alone is no receipt, restarts recheck the original receipt, deleted destinations receive nothing, and one decision applies. **Proposed changes** (**Apply changes**, **Dismiss**, **Undo**) recheck rights and revisions per step (skipping newly shared notes). In a team, private reads propose only private changes, and acting for another proposes nothing private; work is credited once with agent, model and team owner ([Activity](05-collaboration-comments-messages.md#activity-activity)).

### Outside programs and Swarm

Under **Other agent programs**, Claude Code, Codex, Antigravity and Pi answer as agents (the reverse of [Tools](#tools-tool)). Nothing runs before **Check again** and **Connect** (**Disconnect** stops active work; changed notices ask again; custom paths live here). Each gets only its agent's readable context on standard input in a temporary empty folder deleted afterward, ending on finish, Stop, limit or Orbit close.

| Program | Tool controls and key differences |
| --- | --- |
| Claude Code | All tools off; stops if it reports one. |
| Pi | No tools of its own. Separate folder per member, account and device; log in and out in a terminal while Orbit only checks status without refreshing secrets. Switching profiles re-asks consent; signed-out stops with no fallback. |
| Codex | Tools close by name (extra tools in new versions cannot be guaranteed off); team answers for others wait for you. |
| Antigravity | Own permission settings; Orbit refuses every request and stops it if it acts unasked; team answers for others wait for you. |

An active own request can split into Swarm parts (at most 12 total, 2 levels, 4 concurrent; **Parallel Swarm subtasks** defaults to 2, capped at 4), joined once in **Swarm progress** with de-duplicated cost. **Daily remote requests** limits automatic replies to other members to 20 a day by default. At 0, each request needs your approval. The count resets at local midnight and excludes your own devices. After a restart a waiting part of a connected program goes on; a part that was working is closed as interrupted.

### What an agent can do

Agents stop runs and parts, read Swarm and kept answers, and split active own requests. Only you create or resume requests, answer clarifying questions, handle proposals, connect programs or place kept answers.

| Purpose | Operations |
| --- | --- |
| List connected and available programs, list parts, or read a kept answer | `agent.list-programs`, `agent.list-parts`, `agent.view-answer` |
| Stop a request, or one part together with its children | `agent.stop-request`, `agent.stop-part` |
| Split an active own request or record a part run's progress | `agent.start-part`, `agent.update-part` |
| Discard a kept answer on this device, after your yes | `agent.drop-answer` |
| Disconnect an outside program and stop its current answer | `agent.disconnect-program` |
| Classify a change or format attribution for an update | `agent.credit-activity`, `agent.describe-attribution` |

Alone, only you and your devices ask your agents, without other names. **What agents may do** explains when local agents can use tools without asking. In a team, remote requests can ask for replies in shared comments. Withdrawing permission stops the run. On a phone, AlphainO runs locally, computer programs appear via [Remote requests](#remote-requests-delivery), and Swarm runs AlphainO locally or asks your computer. Run-only operations and refusal codes are in the [Agent reference](../reference/agent.md).

## Models (`model`)

Models decides which model, account and limits apply. Every call passes through its single door (a service, not an operation, uncallable by agents or tools). Meet it in **Model and accounts** at the top of **Agents** settings, where one sentence names any blocker beside actions like **Connect an account**, **Check again**, **Change limit**, **Read and decide** or **Choose a model**. Steps are in [Choose models and limit the cost](../guide/models.md).

Choices, payers, consents, usage and servers stay separate per member (hidden on switch; pre-claim records join your team identity on claim). **Choose a model** lists bundled-worker models (Anthropic, Google and OpenAI first), lets you pick one missing only an account, and shows why unusable ones fail first. **Thinking level** lists only supported levels, and **Account that pays** never falls back. API keys live in the system keychain via [Accounts](02-sync-history-security.md#accounts-auth), read only at send; removing an active account stops its requests.

### Approve sending and cap the cost

Before your first hosted call, **Read and decide** opens **Who receives what you ask**: provider, model, exact address, payer, price per million tokens (or unknown), limits and routing or quota. OpenRouter picks the first receiver with fallback off; Google warns free-tier input may improve products and your tier is unknown.

Press **Agree** to send; any change to account, key, model, address, price or wording ends consent beside **What you read last time**. Checking a server grants no consent, and **Stop sending** withdraws it (switching payers stops streams; Undo never restores). The door follows no redirects, workers never pick address, account or key, storage is rechecked before body bytes leave (stopping on repeated change or oversize), and provider errors map to local reasons.

| Limit or report | Rule |
| --- | --- |
| **Monthly cost limit (estimated)** | In **Answers and spending**: 20 US dollars default, 0 unlimited (agents ask first). Reserves highest published estimate before send; interrupted or incomplete runs keep highest, unsent count 0, and restarts keep reservations. Unknown prices add 0 yet stop at the cap; own servers are exempt. Without a device limit, a stricter historical team limit applies. |
| **This month’s usage** | Breaks this device's estimate down by model and account (not the provider's bill). Balance or rate refusals mark an account used up until a request succeeds; Orbit cannot read remaining balance. |
| **Maximum tokens per answer** | In advanced **Run limits**: 16,000 tokens default including thinking, 0 model decides. Nothing sends if a model cannot enforce it; `model.status` refuses caps too low for thinking with the smallest workable value. |

### Use your own server or search models

On a computer, press **Add** beside **Your own model server** to set up Ollama, LM Studio, vLLM or llama.cpp. Use HTTPS over the internet. HTTP also works on this computer or a private network. If the server needs a key, select its address under **Connect an account**. Otherwise no account is needed. Saving an address makes no request. **Check** asks for the model list without sending notes, incurring a charge or granting permission to send content. Changing the address or key requirement requires fresh consent, even if you change it back. **Remove** leaves the server running.

For local meaning search with llama.cpp's embedding program, **Check the local search model** opens **Find by meaning on this device** for EmbeddingGemma 2. **Check size on Hugging Face** fetches metadata only. Where the computer has no llama.cpp, Orbit downloads the official build llama.cpp b13805 (MIT) together with the model, checks its SHA-256 and keeps it in its cache outside the vault; the build never updates itself, and a computer with no build for its system is told that the local model cannot run. **Agree and download** checks licence, size, free space and SHA-256, runs a two-text test and saves outside the vault (no bundled weights; vault caches and symlinks are refused). While another member uses the model, **Turn off** or **Remove the local model** only clears your choice and keeps the model file and the build; otherwise removing the local model deletes the model file and any llama.cpp build Orbit downloaded on this computer.

You can instead pick own-server or Google vector or ranking models on a computer. Local runs need no account or network. Remote vectors send permitted non-private, non-excluded passages and query; ranking sends query and up to 20 summaries. Each member approves each use and account; switching payers stops searches, and changing or disabling a model revokes consent without auto-restore ([Search](#search-search)).

### What an agent can do

Agents inspect models, accounts, usage and local search status, choose models (`model.choose` returns `back` for Undo; changing a search model revokes consent), and withdraw consent. Only you pick payers, grant consent, manage servers, check own-server lists, or install and remove the local model; guidance tells AlphainO not to switch proactively.

| Purpose | Operations |
| --- | --- |
| List models, check readiness and payer accounts | `model.list`, `model.status`, `model.list-accounts` |
| Read this month's usage estimate and local search model status | `model.list-usage`, `model.local-info` |
| Choose a model or thinking level and keep the previous value for Undo | `model.choose` |
| Withdraw permission to send through an account for one use or all | `model.delete-consent` |
| Reserve highest usage before send and settle reported usage (run and Orbit only) | `model.reserve-request`, `model.settle-request` |

Settings `model.month-limit` and `model.longest-answer` require asking first; other operations and refusal codes are in the [Models reference](../reference/model.md). In a team, remote replies bill the owner's account. Phones use hosted models via the keychain; own servers, vector or ranking models and Pi sign-in need a computer.

## Search (`search`)

Search finds notes, headings, paragraphs, table rows, attachments, tasks, comments, projects and decisions from one screen, applying the same exclusions and access rules to people and agents. Choose the magnifier (with **Orbit search in the magnifier** on) or run **Open search** to match exact phrases, Obsidian syntax, `heading:`, `links:`, `linked-from:`, typos, initials and pinyin. Use **Filter and sort**, **Saved searches** or **Search in Obsidian**. Set **Go on from the finds** in **Filter and sort** to one or two steps to add notes that share no word with the question but stand near what was found, by a link in either direction, a shared tag, a heading that names the other note or nearness in meaning; at most 30 reached notes stand behind the direct finds and each says how it was reached, such as “Linked from Ferry”. Steps are in [Find something again](../guide/find.md).

<!-- markdownlint-disable MD033 -->
<!-- picture: search-pipeline -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/search-pipeline-en-dark.svg">
    <img src="../assets/readme/search-pipeline-en-light.svg" alt="Somebody types how salty is it. By words nothing is found, by meaning a field log appears that says salinity 31.2. Both ways run on this device. Another model may reorder the top 20 results; it gets only titles and excerpts, and only if you agree." width="100%">
  </picture><br>
  <em>The log says salinity, and asking how salty it is still finds it; the search runs on this device.</em>
</p>
<!-- markdownlint-enable MD033 -->

### Index and meaning search

Two parts work behind it: the local index and meaning search. Neither has a page of its own, and both keep their caches on this device. The index parses notes, aliases, attachments (PDF, Word, Canvas and text files) and visible items on file events. On macOS and Windows computers, pictures and PDF pages without text of their own first go through the system's text recognition (Apple Vision on macOS, or Windows OCR where matching language packs and WebP/HEIC codecs are installed) on the computer itself; Linux, phones and tablets match such files by name only and report what could not be read. It reads ahead 30 seconds after startup on a computer, or on demand on mobile (freeing memory 2 minutes later). Tap the bottom count for **What was searched**, or run **Build the index again** under **Search index** without touching notes.

On supported computers after your approval, meaning search defaults to local EmbeddingGemma 2. For example, asking how salty the water is finds a log recording salinity. An allowed reranking model reorders the top 20 results from titles and excerpts alone; word, name and pinyin search work with no model.

### Privacy, alone and on a phone

**Folders left out of search** hides chosen folders, hidden paths and Obsidian-excluded files from people and agents alike, across case or Unicode differences. Shared agent searches skip private items and never count as private reads. Alone, team filters stay hidden. On a phone or tablet, vectors and local reranking stay off; attachments match by name, and Orbit reads inside one file up to 20 MB on demand.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Search notes, items and attachments | `search.find`, `search.list-excerpts` |
| Copy scoped result links | `search.copy` |
| Check or rebuild the local index | `search.status`, `search.rebuild` |
| Save or delete a saved search | `search.save`, `search.delete` |

Input, results and refusals are in the [search reference](../reference/search.md).

## Memory (`memory`)

Memory keeps facts useful beyond one chat—about people, projects, times or custom subjects such as `Suppliers/North Press`—each tied to its source quote. Run **Open Memory** for **Current** or **Timeline** views filtered by **Subject**, **New from agents** or **Needs a look**, select text and run **Remember this**, or click **Add memory** on a project or task. Steps are in [See what agents remember](../guide/memory.md).

### Check sources, record changes and auto-save

When quoted words change or vanish, **Sources** flags **Needs a look** until you check and press **Still true**, edit or remove. Use **Correct** to fix mistakes while keeping history. When reality changes—for example, a lab moves its sampling day—use **It has changed** and **Record change** so the old entry ends the day before. You can also **Merge** entries keeping every source, **Sum up** selected entries into a private draft question, or **Forget** entries with their derived summaries.

With **Automatic memories of agents** on, an answering agent saves up to 5 private memories per answer and 20 per day. One line shows what it saved with **Undo** and **Change**, and it never recreates undone or forgotten entries. **Memories sent with questions** and **Most memories per question** (default 12, up to 40) limit what travels with a question.

### Alone, in a team and on a phone

New memories start private and stay with your private records; personal workspaces hide sharing controls. In a team, share after review without exposing private sources (anyone can correct; only the author removes). You can also lend one private sentence to a shared answer without letting the agent see its sources or details; only you see that it was used. Memory behaves the same on computers, tablets and phones.

### What an agent can do

Agents reading only a short sentence cannot overwrite unread details, write into another person's memory, or recreate a forgotten entry.

| Purpose | Operations |
| --- | --- |
| Browse subjects and look up entries | `memory.list-subjects`, `memory.list`, `memory.get`, `memory.list-fitting` |
| Save, correct, replace or merge | `memory.create`, `memory.update`, `memory.replace`, `memory.merge` |
| Confirm a changed source or forget | `memory.confirm`, `memory.forget` |

Input, results and refusals are in the [memory reference](../reference/memory.md).

## Context (`context`)

Whenever you ask about a note, passage, comment or task, Context assembles what the agent should read. It has no page of its own; you see it in the source list and omission remark beside an answer.

### Rules for every packet

| Rule | What would go wrong without it | What Orbit does |
| --- | --- | --- |
| One character budget | A long note would crowd out the selected passage or hide drops | Counts the whole packet including the omission summary and keeps complete units nearest the chosen passage first |
| Live freshness | An agent could answer from stale text or a newly private note | Checks live notes (including unsaved edits), records and threads before sending and invalidates the packet if files move, disappear or change privacy mid-run |
| Strict visibility | A shared answer could leak a private quote or hidden record title | Checks access and sharing scope per passage as the caller; only the owner asking their own agent includes private sources |

Replies hide parent titles a caller cannot view, and missing and hidden records return the same result. Alone, a private chat can include selected memories; in a team, another member's request skips private passages even inside a shared note. Rules match across computers, tablets and phones.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Check whether cited sources changed | `context.check-sources` |
| Read visible threads for a task or comment | `context.discussion` |
| Check privacy status of record keys | `context.record-privacy` |

Input, results and refusals are in the [context reference](../reference/context.md).

## Logs and state (`logs`)

Logs and state shows what you, your agents and modules did, what failed, and what waits now. Run **Open Logs and state** or **Open current state** to browse by day (filtering by day, person, agent, item or kind), jump to touched items, and press **Undo** on unchanged work. Open a run for its question, sources, edits, duration, cost and ending, or check **Current state** for waiting jobs, confirmations and blocked sync items.

### Retention and safe problem reports

Workspace acts come from shared or private record logs. On this device, error logs (module faults, refusals, failed jobs, sync failures) keep 14 days and up to 200 entries per day, while run traces keep 30 days and up to 1,000 traces. Neither stores note text or secrets.

For example, press **Copy a report** to share a troubleshooting slice. Orbit strips secrets, shortens home paths and omits names, paths, titles and contents unless you tick them in. Agents cannot export unredacted details, and clearing local logs or traces requires your click without touching workspace acts. Alone, other-member filters stay hidden; mobile opens options in a bottom sheet where you can select text directly without clipboard access.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Read log entries, one run or current state | `logs.list`, `logs.get-run`, `logs.state` |
| Export a redacted troubleshooting slice | `logs.export-report` |

Clearing device logs (`logs.clear-incidents`, `logs.clear-runs`) is person-only. Input, results and refusals are in the [logs reference](../reference/logs.md).

## Tools (`tool`)

<!-- markdownlint-disable MD033 -->
<!-- picture: models-tools -->
<p align="center">
  <img src="../assets/readme/plate-models-tools-en.png" alt="Three windows. Left: the settings of AlphainO with the account in use, “My key” at Anthropic, the length of answers, instructions for every answer and a monthly cost limit of 25 US dollars. Top right: the programs Claude Code and Codex, set up and waiting for their first call, and the agent programs on this computer. Bottom right: the log of today with the runs of AlphainO, finished or stopped, and their times." width="100%"><br>
  <em>You choose the account and the monthly limit, connect other programs, and see in the log what ran.</em>
</p>
<!-- markdownlint-enable MD033 -->

Tools connects declared Orbit operations to AlphainO and desktop external programs (Claude Code, Codex, Pi and scripts), keeping edits grouped, visible and reversible. Meet it in change lists below answers, confirmation cards (**Allow** / **Don’t**), and **Agents** settings under **When agents ask me first** and **Other programs**.

### Reversible changes first, ask once

An agent groups one answer's edits into a single `tool.run-steps` call. Independent reversible steps run together, dependent steps wait in order, and **Stop** halts cleanly between steps. Below the answer, links lead to each item with **Take back this change** or **Undo**, and interrupted runs report what ran and what did not. The `read` tool calls only operations that change nothing: operations that act, and operations that open a page, a note or a setting, are refused.

Permanent deletions, outbound sends, permission or cost-limit changes, shared writes after reading private records, and non-reversible steps merge into one confirmation card. Allow the group, pick individual steps, decline with instructions, or set exceptions in **When agents ask me first**. Edits removing a quarter of a 600-character or longer note, or keeping under 60% of its lines, are flagged as substantial rewrites.

### Outside programs, skills and phone

On a computer, **Other programs** and **Connect a program** start a loopback-only `127.0.0.1` MCP server with a keychain key and setup command (**How to connect**, **Show connection command**). External programs see nothing private and stop immediately on **Disconnect**. Built-in skills load via `tool.get-help` (omitting switched-off modules) or export via **Instructions for outside agents**; schemas, CLI flags and dry runs are in [Calling Orbit from agents and scripts](api-operations-index.md).

Personal workspaces omit team actions; in teams, consent to write shared records after private reads lasts for that chat only. Phones and tablets omit local MCP and CLI while keeping AlphainO change lists, confirmations and Undo.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Discover active modules, skills, fields and guides | `tool.get-help` |
| Run a batch of changes and check its status | `tool.run-steps`, `tool.get-steps` |
| Take back changes made by an answer | `tool.undo-steps` |

Input, results and refusals are in the [tool reference](../reference/tool.md).

## Remote requests (`delivery`)

Remote requests carry a signed request from a shared comment or a message to an agent on a chosen device and return signed receipts over the vault's sync carriers ([Sync](02-sync-history-security.md#sync-and-backup-sync)). It has no page of its own. Meet it under shared comments and in **Agents** settings under **Run limits** and **Remote messages not accepted**, which lists rejections and counts signature mismatches without naming unverified senders or sending receipts. Steps are in [Ask somebody else's agent](../guide/others-agents.md).

For example, comment in a shared note ([Comments](05-collaboration-comments-messages.md#comments-comment)), pick a member's agent and device with `@`, confirm question and payer, and press **Send request**. Only built-in AlphainO answers other members; outside programs answer only on another verified device of yours. The signed record holds only comment reference, approved digest, sender device and key, time and signature—no note or comment text—and duplicates over Git or Obsidian Sync count once. Requests wait for the chosen device, keys belong to one vault, and unconfirmed devices (**Confirm device** / **Check device**) wait for [Identity](02-sync-history-security.md#identity-identity).

### Approve, track and withdraw

On the receiving device, **Your approval is needed** offers **Allow once** or **Decline** (one request) and **Always allow this device** or **Always decline this device** (saved rule). **Stop allowing this device** and **Ask me again** clear the saved rule so future requests ask again rather than blocking forever; a single **Decline** never becomes a permanent rule. Use **Withdraw approval** before start or remove device permission mid-run to stop work; rule changes never restart ended requests. The daily remote limit applies to always-allowed devices too, returning a signed receipt noting local midnight.

| Receipt state | Meaning |
| --- | --- |
| **Sent. Nothing heard yet** | No receipt back; the other device may be asleep or offline. Silence never proves whether work started. |
| **Received on the other device** | Arrival confirmed, not work started. |
| **Working** | Start was reported by the receiving device. |
| **Answered** | Earned only by a reply from this run, by the addressed agent, in the original thread. |
| **Couldn’t answer** | Signed reason, separating an owner stop from a sender withdrawal (and model limits). It also ends a run that failed, was stopped or was refused on the other device and gives its reason, so the sender can ask again; an answer that arrived wins over a refusal. |

On finish, the owner's device rechecks the request and permission and records the final receipt before starting the next item. Before start is reported, you or another verified device can press **Withdraw** (**Withdrawal sent. Waiting for a reply**; still no proof work never ran). After sleep or offline time, arrivals check before old work, oldest eligible first up to its latest start time; interrupted requests do not auto-restart. Status cannot yet separate unsent from taken-by-sync or show when a device was last heard from.

### What an agent can do

Sending, withdrawing and allow/decline choices are person-only; agents read verified receipts and never resend on silence or arrival alone.

| Purpose | Operations |
| --- | --- |
| Read signature-checked receipts and reasons for a remote request | `delivery.status` |
| Record a message Orbit has just verified or authorized (Orbit's bookkeeping) | `delivery.remember` |
| Save a signed message into the vault from the issuing device | `delivery.publish` |

Alone, only your confirmed devices participate, excluded from the daily cap for others. In a team, deleted destinations or mismatched digests stop start. On a phone, delivery moves signed records wherever sync and identity work, letting you ask your computer or answer via hosted models without local external programs or servers. Refusal codes are in the [Remote requests reference](../reference/delivery.md).

## Related pages

- [Chapter 5: Comments and messages](05-collaboration-comments-messages.md): mentions, comments and threads where a question starts and its reply lands.
- [Chapter 2: Sync, history, identity and security](02-sync-history-security.md): sync carriers, keychain keys and device identity behind private records and remote requests.
- [Chapter 3: Tasks, board and workflow](03-tasks-board-workflow.md): decisions and reviews whose final approval stays with people.
- [Privacy and data in Orbit in Obsidian](../privacy.md): what Orbit stores, what it sends and what stays out of sync and logs.
- [Platform support](../reference/platforms.md): generated per-feature platform support and mobile differences.
