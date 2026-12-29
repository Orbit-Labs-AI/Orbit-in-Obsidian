# Chapter 6: AlphainO, search and memory

English | [简体中文](06-alphaino-agent-search-memory.zh-CN.md)

Your notes stay in the vault unless you send them. Private material goes to a model only in your own private question, after you have seen who receives it and agreed. Hosted models stop at the monthly estimate limit you set. Agents make reversible changes by rules you choose, while votes, approvals and conclusions stay with people. These modules belong together because one question crosses all of them. After this chapter you can ask beside a note, check what leaves this device and to whom, read what an answer cites, take back what it changed, and see what it remembered and what it cost.

<!-- PLATE: assistant -->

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
| [Remote requests (`delivery`)](#remote-requests-delivery) | Carries a signed request about a shared comment to another device and tracks receipts. | Yes | [Ask somebody else's agent](../guide/others-agents.md) |

Switches live in **Features** in settings. Switching a module off hides its views and commands and stops modules that need it, while notes and records stay. Context and Remote requests have no page of their own. You meet context where a question is prepared, and remote requests under shared comments.

## How they work together

Beside the autumn survey report you open **AlphainO** and ask which measurements the November visit has to repeat. You select the paragraph on tidal gauges, attach last November's field sheet with **Attach**, and write the question. The passage stays marked on screen in every open pane without changing the note. Before you press **Send**, nothing is packed for sending and nothing goes to a model.

On this device, [Search](#search-search) finds earlier station notes and readings by words and meaning. [Memory](#memory-memory) supplies fitting memories you allow, and [Context](#context-context) gathers the passage, headings, nearby table rows and visible threads. Each piece is read with your permissions at the moment of sending. Private sources enter only your own private question. Files in excluded folders, or pictures the chosen model cannot read, stay out and are named before sending.

Above **Send** the terms line names who is asked, on which model and thinking level, which account pays and where the words go. [Models](#models-model) checks that your consent still matches this account, address, model and price. It also reserves the highest estimated cost against the monthly limit. If you have not agreed to this receiver, **Who receives what you ask** asks first. Nothing leaves until you agree.

While the answer streams, its state line moves through working and writing. Before the answer is written, AlphainO records which sources and versions went to the model. Under **What was read** you open cited passages and see whether they changed (**Changed since it was read**), are gone, or can no longer be viewed by you. If a source loses its shared status before a team reply is published, the reply stays on this device.

You press **Put into the note** to reuse the finished answer without asking again. A question asked in a note goes through [Agent](#agent-agent): it lands below an unchanged passage, or waits under **Waits for your decision** with a comparison when replacement or private material is involved. Further edits follow [Tools](#tools-tool). **Undo the answer** takes back what still stands unchanged. Afterwards [Memory](#memory-memory) may keep one durable fact privately with its source, and [Logs and state](#logs-and-state-logs) keeps the run's steps and cost. **What models used this month** shows the cost after reservation is settled to reported usage, or kept at its highest estimate when an answer broke off.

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

AlphainO is Orbit's built-in agent. It runs inside Orbit on its own worker, with no outside program to install, and answers through the model chosen in [Models](#models-model). You meet it in the **AlphainO** view beside your notes, from the command palette with **Open AlphainO**, or with **Ask AlphainO about this** on a selection or note. The second command only prepares a new chat: it puts a suggested question in the field, keeps your earlier draft before it, and writes nothing. Steps are in [Talk with AlphainO](../guide/chat.md).

Start with **New chat**, **New private chat** or **New team chat**, or type `@` in the field to name notes. **Attach** adds files from the vault or from outside by button, drag or paste. A passage you ask about stays underlined on screen in every open pane and window, even after edits, without touching the note. Before sending, the preview says what cannot go: pictures a model cannot see, oversized, locked or damaged files, image-only scans without words, unsupported types, files in folders left out of search, and files not yet on this device. Those stay in your draft.

### How an answer is made

AlphainO gives the model marked passages to read and answer, with no tools offered. It packs the question and the newest complete exchanges that fit into a total of 60,000 characters, and notes how many earlier entries were left out. Right before the network call it reads again with the agent's current rights. If the passage, comment or permission changed since you confirmed, or consent or the key was withdrawn, the run ends without sending. **Go on** continues only the same unfinished answer.

Before the answer is written, Orbit records the sources and versions given to the model. **What was read** under the answer lists them and marks cited items. You see **Changed since it was read**, **No longer there** or **Not on this device yet** when a source moved on. A source you may no longer view comes without its title or address. Each item opens at the place so you can check the claim against the text. Checking saved versions as another viewer uses the operations in [Context](#context-context).

To use an answer you already have, choose **Put into the note**, **As a comment** or **New note**, or press **Copy**. Each acts on that existing answer once and never sends the question again. A question typed while AlphainO is busy waits its turn; press **Stop** first if you want the new direction answered now. An answer stopped or broken off keeps its partial words with **Go on** and **Undo** unless its place or sharing needs review. For changes made during a run, Undo takes back only what still stands as the agent left it, names what stayed and why, and can bring it back with one more press. Placing answers to requests in notes and threads belongs to [Agent](#agent-agent).

### Chats and how AlphainO answers

The chat list orders chats by their latest exchange and finds titles by letters or pinyin. Rename, delete and restore apply to private chats. **Rename the chat** and **Delete chat** change your private chat; deletion hides it on all your devices while its words stay in your record files, and **Restore** brings the chat and its exchanges back. Team chats are listed by member. Which chat a tab shows is remembered only on this device and is never written into the vault's layout file.

On the **Agents** settings page, under **Answers and spending**, **Answer length** offers **As needed**, **Short** or **Thorough**; a length stated in the question wins. **Instructions for AlphainO** holds your private standing requests, which shared chats never send. Earlier instructions that reached shared history are not used, so enter them again. Under advanced settings, **Enter key sends message** is on by default: Enter sends and Shift+Enter starts a line, or Mod+Enter sends when off; a touch keyboard's Enter always starts a line. Each private chat remembers its own model and thinking level, and a later change affects next questions only.

### What an agent can do

An agent finds and reads chats under your rights. It cannot start a team chat for you: only the person supplies a team sending key, and other members only read. `alphaino.create-question` writes a question into a chat and never calls an agent by itself. When an agent asks to open a chat or a new question, you see a prompt with **Open the chat** or **Look at it**, and nothing opens until you press it.

| Purpose | Operations |
| --- | --- |
| Open or find and read chats and their sources | `alphaino.open`, `alphaino.open-new`, `alphaino.list-chats`, `alphaino.get-chat`, `alphaino.get-sources` |
| Write a question into a chat without calling the model | `alphaino.create-question` |
| Rename a chat or set model and thinking level for next questions | `alphaino.update-chat` |
| Keep or clear passages, files and choices for the next question here | `alphaino.set-next`, `alphaino.clear-next` |
| Delete or restore a private chat | `alphaino.delete-chat`, `alphaino.restore-chat` |
| Take back changes of an answer, after your yes | `alphaino.undo-run` |

Fields, results and refusals are in the [AlphainO reference](../reference/alphaino.md), with the operations reserved for the active run or Orbit's own bookkeeping.

### Alone and on a phone

In a personal workspace, private chats and their deletion follow your private records to your other devices over Obsidian Sync, and over Git only when you include them. In a team workspace, Git carries new team chat questions and complete replies, while private chats and attachments stay on this device; see [Sync](02-sync-history-security.md#sync-and-backup-sync) for carriers. Team questions run on the starter's local AlphainO with their own configuration. Only complete local AlphainO replies go to a team chat: stopped replies and answers containing keys stay local. An answer given on another device shows as not yet arrived here. On a phone, **Attach** opens the phone's own photo and file picker, and a passage is shown in words above the field because the drawer covers the note.

## Agent (`agent`)

This module carries one confirmed request to an agent on this device and follows it to an answer. You meet it below the question: in a note under the paragraph, in a comment or reply thread, or on a task or decision page. Choosing an agent in the `@` list is the job of [Mention](05-collaboration-comments-messages.md#mention-mention); simply typing or pasting a name asks nobody. Above the button, **Who is asked when you send** (or **Who is asked** in a note) names the agent, model, thinking level, paying account and destination. Steps are in [Ask an agent from a note](../guide/ask-agent.md) and [Decide what agents may do](../guide/agents.md).

Before Send, Orbit runs a dry preview of the terms: the words, place, model, account, limit and latest start time are sealed together. A local request starts only after it has been saved and you click on this device; a local entry refuses a request addressed elsewhere. Previews, refusals and failed saves start nothing. Each request has one key, so a copy arriving twice, a crash or two devices holding it still runs it once. What leaves Orbit is never repeated without a fresh yes. One request runs at a time on this device, with up to 5 more waiting and rechecking their terms before they start.

### States, stopping and interruptions

Every view shows the same states: **Waiting in line**, **Working**, **Writing the answer**, **Answered**, **Stopped**, or **Not finished** with a plain reason and what to do next. If replies arrived after the last check, the line says how many are unread. Words grow below the question and on task pages; closing one view stops updates there without interrupting the run. **Stop** ends a working request and withdraws one that has not arrived so it never begins. Once writing has started, Stop is too late and the button goes away. **Ask again** starts a new request that names and replaces an expired, failed or off-target one.

A run has a longest time of **Longest run** in **Run limits** under advanced settings, 60 minutes by default and adjustable from 1 to 240. At the limit it stops with its work kept. After a crash or after Obsidian closed, nothing continues by itself: an unfinished request is marked interrupted, or uncertain when it was writing. The last saved preview stays on this device. Only you can press **Resume** (`agent.resume-request` checks rights and allowance again). **Try again after an interruption** is off by default because a retry can cost one more model request. An agent may change these advanced settings only after asking you.

When an agent needs a detail before it can go on, it asks back. One live question stands per request, and the run's clock rests while it waits, with no model call being made meanwhile. You read the question and pre-filled suggestion, type in **Your answer** or leave it for the suggestion, and press **Answer and continue**. Permission rules and daily caps are checked again when work resumes.

### What an answer may change

An agent writes its answer where you asked and changes nothing else. Votes, approvals, conclusions and final acceptance stay with people; see [Decisions](03-tasks-board-workflow.md#decisions-decision). Orbit saves each preview on this device before showing it and writes the complete answer once, keyed to that run so a crash never writes it twice. A note answer lands below the original passage only while that passage and its place are still certain. Replacement always waits for you. Private material, a missing source, an uncertain place or a remote source that is no longer shared holds the answer under **Waits for your decision**.

For a kept answer choose **Insert below the paragraph**, **Add at the end of the note**, **Post reply**, or **Replace the passage**. Replacement shows **This will be removed** struck through and **This will be written there** underlined. If the passage changed since the question, **Compare and replace** writes nothing and lets you read both versions first; only **Replace what stands there now** then writes. **Copy the answer** always copies the original text, even when the preview added a closing line for an open code block. **Throw it away** removes the local kept copy.

**Undo the answer** takes back only the agent's own answer that nobody has edited. A heading edit elsewhere does not defeat it when the exact place can still be proved; once that is impossible, the button gives way to the reason. When a write or undo breaks off with an uncertain result, **Check the note** shows the note's current words and you choose **It is there** or **It isn’t there**. That records the state without editing the note, and matching words alone never pass as a receipt. File changes, pane openings and restarts re-check the original receipt without repeating the edit. A deleted destination receives nothing, and only one decision takes effect.

What an agent may not change itself comes back as **Proposed changes**: **Apply changes**, **Dismiss**, or **Undo** after applying. Each proposal step is checked again against current rights and revisions as it runs, so a note made shared meanwhile is not touched. In a team, a run that read private material proposes only changes to private records and private notes, and a run acting for another person proposes nothing from private sources. Edits, comments, messages and activity credit agent work once with the agent, model and, in a team, its owner; see [Activity](05-collaboration-comments-messages.md#activity-activity).

### Outside programs and Swarm

Under **Other agent programs**, Claude Code, Codex, Antigravity and Pi on this computer can answer as agents. This is the opposite direction from [Tools](#tools-tool): here Orbit hands your question to a program, rather than letting an outside program call Orbit. None runs before you press **Check again**, read what it receives and who pays, and press **Connect**. A changed explanation asks again; **Disconnect** also stops an answer in progress. Connected programs offer their own models and thinking levels in the `@` list.

A program receives only what its own agent may read, packed like AlphainO's context, and gets the question on standard input rather than on the command line. It runs in an empty folder of its own that is removed at the end, and ends with its answer, Stop, the time limit or Orbit closing. Claude Code runs with all its tools off and is stopped if it reports one. Pi has no tools of its own. Codex tools are closed by name, so a new version's extra tool cannot be guaranteed off. Antigravity follows its own permission settings while Orbit refuses every request and stops it if it acts without asking. Answers from Codex and Antigravity that others would read wait for your confirmation in a team.

Each member keeps separate Pi sign-in folders per account on each device. Pi keeps its sign-in secrets outside Orbit; you log in and out with Pi's own command in a terminal, and Orbit only checks status without refreshing secrets. Picking another profile asks for a new agreement, and a signed-out profile stops the request rather than falling back to another account or API key. **Other agent programs** settings also hold custom program paths when Orbit cannot find an installed program.

An active request of your own can split into Swarm parts given to your other own agents. At most 12 parts run in all across at most 2 levels, with at most 4 running at once. **Parallel Swarm subtasks** defaults to 2 and the runtime never lets it exceed 4. The answers are joined once. **Swarm progress** shows each part's state, work and de-duplicated cost. Daily requests from other members to your device have a separate cap, **Daily remote requests** (20 by default, 0 refuses all, resetting at local midnight and excluding your own devices).

### What an agent can do

An agent may stop runs and parts, read Swarm and kept-answer details, and start parts inside your active request. It can never create or resume a request for you without your click, answer its own clarifying question for you, or apply, dismiss or undo proposals. It also cannot connect programs or place a kept answer into a note.

| Purpose | Operations |
| --- | --- |
| List connected and available programs, list parts, or read a kept answer | `agent.list-programs`, `agent.list-parts`, `agent.view-answer` |
| Stop a request, or one part together with its children | `agent.stop-request`, `agent.stop-part` |
| Split an active own request or record a part run's progress | `agent.start-part`, `agent.update-part` |
| Discard a kept answer on this device, after your yes | `agent.drop-answer` |
| Disconnect an outside program and stop its current answer | `agent.disconnect-program` |
| Classify a change or format attribution for an update | `agent.credit-activity`, `agent.describe-attribution` |

Run-only operations such as handing a request to a connected program, and every input and refusal code, are in the [Agent reference](../reference/agent.md).

### Alone and on a phone

In a personal workspace only you and your own devices may ask your agents, attribution leaves out other people's names, and approval limits cover your own agents' steps only. In a team, **What agents may do** on the **Agents** settings page lets you allow a trusted device for shared comment replies, and withdrawing that permission stops the run. Finer per-member rules on frequency and permitted changes are not yet offered. On a phone or tablet, AlphainO runs locally, but no outside agent program runs there. The phone lists programs on your computer and asks them through [Remote requests](#remote-requests-delivery). Swarm runs AlphainO parts on the phone or asks your computer, and external-program parts run on a computer.

## Models (`model`)

Models decides which model answers, through which account and within which limits, and every model call passes through its door. The door itself is a service, not an operation, so no agent or external tool can call it directly. You meet it at **Model and accounts** at the top of the **Agents** settings page. The top sentence says whether agents can answer and names the one thing blocking them, beside one action such as **Connect an account**, **Check again**, **Change the limit**, **Read and decide** or **Choose a model**. Steps are in [Choose models and limit the cost](../guide/models.md).

Each member on this device keeps separate model choices, paying accounts, consents, usage rows and model servers, and they are hidden when another member switches in. **Choose a model** opens a list of models the bundled worker can send to named providers, with usual Anthropic, Google and OpenAI models grouped first. You may pick a model that still lacks an account; models that cannot be used state why before asking for consent. **Thinking level** offers only levels the model provides and never substitutes one silently. Under **Account that pays**, you choose which account pays at a provider with several accounts. Another account never steps in by itself, even after removal or a sign-out.

API keys are kept and stored in the system keychain by [Accounts](02-sync-history-security.md#accounts-auth), outside the vault, and are read only at the moment a request is allowed to leave. Removing an account in use stops its running requests and leaves other accounts unchosen.

### Consent, cost and answer length

**Read and decide** opens **Who receives what you ask**: provider, model, exact address, paying account, price per million tokens or price unknown, and limits. It also names onward routing or a plan's quota. With OpenRouter it notes that the first receiver is chosen by OpenRouter while fallback to other providers is off. For Google it warns that free-tier input may improve Google's products and Orbit cannot tell which tier your key uses. You press **Agree** to consent. A changed account, key, model, address, price or the wording shown ends consent and asks again; **What you read last time** lets you compare. Checking a server lists models and grants no consent.

**Stop sending** withdraws consent on this device, for one use or all uses of that account, and changing the account stops an answer already streaming. Undo never restores consent. The door follows no redirects, and workers never name an address, account or key. Before body bytes leave, the door re-checks consent, key and monthly room against storage itself. If text changed since it was read, it is read again; if it keeps changing or outgrows what was reserved, nothing is sent. Provider error text is not relayed raw: refusals map to local reasons with a next step.

**Monthly cost limit (estimated)** sits in **Answers and spending**: 20 US dollars by default on this device, 0 for no limit, and an agent may change it only after asking you. Before sending, Orbit reserves the highest estimated cost from published prices; a reservation that would cross the limit is refused. Interrupted answers and incomplete usage stay at their highest estimate, unsent ones count as nothing, and restarts keep reservations. Unknown prices add nothing to the estimate, yet once the limit is reached every hosted model stops, including unknown-price ones. Your own servers are never stopped by this limit. Without an explicit device limit, a stricter historical limit still applies when joining a team.

Estimates are not your provider's bill. Recent balance or rate-limit refusals mark an account as used up until a later request gets through, and Orbit cannot read remaining balance. **What models used this month** breaks this device's use down by model and account. In advanced **Run limits**, **Maximum tokens per answer** limits one whole answer including thinking, 16,000 tokens by default and 0 to let the model decide. Where a model cannot enforce that cap, nothing is sent. A cap too low for thinking leaves no room for the answer, and `model.status` refuses it before sending with the smallest workable choice.

### Your own server and search models

On a computer, **Own model server** adds a server such as Ollama, LM Studio, vLLM or llama.cpp at an address you name. Across the internet only encrypted https addresses pass; plain http is for local or private addresses. A keyless server gets its own no-key account, while a keyed server's key is bound to its address. Only you can query its model list: checking asks only for models, sends no note text and costs nothing, and grants no consent. Removing a server from Orbit leaves its program running. Changing its address, key setting or model list ends consent, and restoring the old address does not bring consent back.

For local meaning search on a computer with llama.cpp's embedding program, **Check the local search model** opens **Find by meaning on this device** for EmbeddingGemma 2. **Check download details** fetches model metadata only. **Agree and download** then verifies licence terms, size and free space, checks the file's SHA-256, runs a two-text test and saves the file outside the vault. The plugin package holds no weights, and a cache folder inside the vault or a symbolic link is refused. **Turn off** or **Remove the local model** clears your choice; if another member on this device still uses the file, the file stays for them, and only the last user deletes it.

On a computer you can instead pick a vector model or a ranking model on your own server, or Google's API models. Local inference needs no account or network. Remote vector calls send only permitted passages that are neither private nor excluded, plus the query; ranking calls send the query and at most 20 candidate summaries. Each member approves each work and account separately. Switching payer stops a search in progress, and changing or turning off a search model withdraws consent for that use; turning it back on does not restore it. How results combine and rank is in [Search](#search-search).

### What an agent can do

An agent can inspect models, accounts, usage and local search status, choose a model, and withdraw consent. Only you can pick who pays, grant consent, add or change a server, query an own server's model list, or install and remove the local model. The module's own guidance tells AlphainO not to switch models or accounts for you on its own initiative. At the interface, `model.choose` returns `back` so a model choice can be undone, and changing a search model through it withdraws that consent immediately.

| Purpose | Operations |
| --- | --- |
| List models, check readiness and payer accounts | `model.list`, `model.status`, `model.list-accounts` |
| Read this month's usage estimate and local search model status | `model.list-usage`, `model.local-info` |
| Choose a model or thinking level and keep the previous value for Undo | `model.choose` |
| Withdraw permission to send through an account for one use or all | `model.delete-consent` |
| Reserve highest usage before send and settle reported usage (run and Orbit only) | `model.reserve-request`, `model.settle-request` |

Settings `model.month-limit` and `model.longest-answer` both require asking you before an agent changes them. Server and consent management operations and all refusal codes are in the [Models reference](../reference/model.md).

### Alone and on a phone

In a personal workspace you are the only member choosing models on this device; usage and the monthly estimate count this device. In a team, each member's choices, consents, servers and usage stay separate even on a shared computer, and records made before you claimed your team identity on this device join your member identity. Calls that answer another member's remote request pay from the answering owner's account. On a phone or tablet, hosted answer models work through network requests with a key from the keychain, chosen account and consent. Local model servers, semantic vector models and ranking models need a computer, so search there uses words, names and pinyin. Pi sign-in programs need a computer too.

## Search (`search`)

Search finds notes, headings, paragraphs, table rows, attachments, tasks, comments, projects and decisions from one screen. People and agents use the same search, with the same folder exclusions and access rules.

Choose the magnifier in the left sidebar (when **Use Orbit for the magnifier** is on) or run **Open search** from the command palette. Results stream as you type, ranking name matches above headings and body text. You can match exact phrases, use Obsidian's search syntax together with `heading:`, `links:` and `linked-from:`, or find names despite small typos, initials and pinyin. Open **Filter and sort** to narrow by kind, folder, time or case, keep common queries in **Saved searches**, or press **Search in Obsidian** to pass the same words to Obsidian's own search. For the steps, see [Find something again](../guide/find.md).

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

Two internal engines work beneath search: the local index (`index`) and meaning search (`semantic`). Neither has a page of its own, and both keep their caches on this device.

The index worker parses notes, aliases, attachments (PDF, Word, Canvas and text files) and visible items, updating from file events as you edit. On a computer it reads ahead 30 seconds after startup; on a phone or tablet it reads only when you search and releases memory 2 minutes later. Tap the count at the bottom of search to check **What was searched**, or run **Build the index again** under **Search index** in settings to refresh cached text without touching your notes.

Meaning search uses local EmbeddingGemma 2 by default after your approval on supported computers. It embeds only current, permitted passages of notes and extracted attachments, so asking how salty the water is still finds a field log that records salinity. If you also allow a reranking model, Orbit can reorder the top 20 results using only their titles and excerpts. Word, name and pinyin search keep working without any model.

### Privacy, alone and on a phone

**Folders left out of search** hides chosen folders, hidden paths and Obsidian-excluded files from both people and agents, even across case or Unicode differences. When an agent searches for a shared question, Orbit leaves out private items and never treats a shared search as a private read.

In a personal workspace all visible items belong to you, so team filters stay hidden. On a phone or tablet, meaning vectors and local reranking servers stay off to fit mobile memory; attachments match by name and Orbit reads inside one file of up to 20 MB on demand.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Search notes, items and attachments | `search.find`, `search.list-excerpts` |
| Copy scoped result links | `search.copy` |
| Check or rebuild the local index | `search.status`, `search.rebuild` |
| Save or delete a saved search | `search.save`, `search.delete` |

Input, results and refusals are in the [search reference](../reference/search.md).

## Memory (`memory`)

Memory keeps facts that remain useful after one chat ends—about people, projects, stretches of time or subjects of your own such as `Suppliers/North Press`. Every entry records where it came from so you can check the original quote before trusting it.

Run **Open Memory** from the command palette to browse **Current** entries or switch to **Timeline**, filtered by **Subject**, **New from agents** or **Needs a look**. To save a passage while reading, select it and run **Remember this**, or use **Add memory** on a project or task page. For the full steps, see [See what agents remember](../guide/memory.md).

### Sources, changes and automatic memory

Every entry keeps a link to its source under **Sources**. When the quoted words in a note change or disappear, Orbit marks the entry **Needs a look** until you inspect it and press **Still true**, edit it or remove it.

Use **Correct** to fix a typo or wrong fact while keeping the old wording in history. When reality changes—for example, a lab switches its sampling day—use **It has changed** and **Record change** so the old entry ends the day before and the new one starts on the day you pick. You can also **Merge** entries while keeping every source, use **Sum up** to draft a private chat question about selected entries, or press **Forget** to remove entries together with summaries made from them.

When **Let agents remember things** is on, an agent answering you can save up to 5 private memories per answer and 20 per day. One quiet line below the answer shows what it saved, with **Undo** and **Change**; an agent never recreates a memory you undid or forgot. **Let fitting memories go along** and **Memories with one question** (default 12, up to 40) cap how many entries travel with a question.

### Alone, in a team and on a phone

New memories are private by default and stay on devices your private records reach. In a personal workspace every entry is yours, so sharing controls stay hidden.

In a team workspace you can review an entry and share it with the team without exposing private sources; everyone can correct a shared entry, while only its author can remove it. You can also lend a single private sentence to a shared answer without letting the agent inspect its sources or details, and only you see below the answer that it was used. Memory works the same way on computers, tablets and phones.

### What an agent can do

An agent that has read only a memory's short sentence cannot overwrite unread details, and no agent can write into another person's memory or recreate a forgotten entry.

| Purpose | Operations |
| --- | --- |
| Browse subjects and look up entries | `memory.list-subjects`, `memory.list`, `memory.get`, `memory.list-fitting` |
| Save, correct, replace or merge | `memory.create`, `memory.update`, `memory.replace`, `memory.merge` |
| Confirm a changed source or forget | `memory.confirm`, `memory.forget` |

Input, results and refusals are in the [memory reference](../reference/memory.md).

## Context (`context`)

Whenever you ask an agent about a note, passage, comment or task, the context module puts together what the agent should read. It has no page of its own; what you see of it is the source list and any omission remark beside an answer.

Context enforces three rules that keep answers grounded and private:

| Rule | What would go wrong without it | What Orbit does |
| --- | --- | --- |
| One character budget | A long note would crowd out the selected passage or hide what was dropped | Counts the whole packet including the omission summary and keeps complete units nearest the chosen passage first |
| Live freshness | An agent could answer from stale text or a note that just turned private | Checks live notes (including unsaved edits), records and threads before sending and invalidates the packet if files move, disappear or change privacy mid-run |
| Strict visibility | A shared answer could leak a private quote or the title of a hidden record | Checks access and file sharing scope on every passage as the caller; only the owner asking their own agent includes private sources |

Replies never reveal the title of a hidden parent record, and missing records and hidden records produce the same answer for a caller without access. In a personal workspace a private chat can include the memories you selected for that question; in a team workspace another member's request skips private passages even inside a shared note. Context behaves the same on computers, tablets and phones.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Check whether cited sources changed | `context.check-sources` |
| Read visible threads for a task or comment | `context.discussion` |
| Check privacy status of record keys | `context.record-privacy` |

Input, results and refusals are in the [context reference](../reference/context.md).

## Logs and state (`logs`)

Logs and state shows what you, your agents and Orbit modules actually did, what failed, and what is running or waiting right now. Run **Open Logs and state** or **Open current state** from the command palette to inspect it.

The main list loads one day at a time and filters by day, person or agent, item or kind. Each row links to the item it touched and offers **Undo** while the change still stands. Open an agent run to see its question, what it read, what it changed, how long it took, what it cost and how it ended. Under **Current state**, Orbit lists running jobs, waiting confirmations and blocked sync items together with the reason and the single action to take next.

### Retention and safe problem reports

Workspace acts come from Orbit's shared or private record log. Device error logs (module faults, refused operations, failed jobs and sync failures) and agent run traces stay strictly on this device with fixed bounds. Local error logs keep 14 days and up to 200 entries per day; agent runs keep 30 days and up to 1,000 traces. Neither stores note text or secrets.

Press **Copy a report** to gather a chosen slice of log entries, runs and current state for troubleshooting. Orbit strips secrets, shortens home folder paths and omits names, file paths, titles and contents unless you explicitly tick them in. Agents cannot export unredacted names or contents, and clearing local error logs or run traces requires your own click in the window without touching workspace acts.

### Alone and on a phone

In a personal workspace the log shows only your own devices and agents, without filters for other members. On a phone or tablet, report options open in a sheet from below, and you can select the report text directly when clipboard access is unavailable.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Read log entries, one run or current state | `logs.list`, `logs.get-run`, `logs.state` |
| Export a redacted troubleshooting slice | `logs.export-report` |

Clearing device logs (`logs.clear-incidents`, `logs.clear-runs`) is person-only. Input, results and refusals are in the [logs reference](../reference/logs.md).

## Tools (`tool`)

<!-- PLATE: models-tools -->

Tools connects Orbit's declared operations to AlphainO and to external programs on your computer—such as Claude Code, Codex, Pi and scripts—while keeping every edit grouped, visible and reversible. You meet it in the list of changes below an answer, in confirmation cards with **Allow** and **Don’t**, and in Settings under **Agents** in **When agents ask me first** and **Other programs**.

### Reversible changes first, ask once

An agent puts all changes of one answer into a single `tool.run-steps` call. Independent reversible steps run at once, steps that rely on an earlier return value wait in order, and **Stop** halts cleanly between steps. Below the answer, Orbit lists every change with links to the affected items and **Take back this change** or **Undo**; if a run breaks off halfway, it says clearly which steps ran and which did not.

Steps that require your decision—permanent deletions, actions that leave Orbit, permission or cost-limit changes, shared writes after reading private records, or anything that cannot be undone in full—are gathered into one confirmation card. You can allow the batch, tick only chosen steps, decline with a note telling the agent what to do instead, or adjust per-agent exceptions under **When agents ask me first**. If an edit removes a quarter of a note of 600 characters or more, or keeps under 60% of its lines, Orbit flags it as a substantial rewrite so you can inspect or take it back.

### Connecting outside programs and skills

On a computer, open **Other programs** and press **Connect a program** to register Claude Code, Codex, Pi or another local client. Orbit opens a loopback-only MCP server on `127.0.0.1`, stores a unique key in this device's keychain and displays a setup command (re-openable via **How to connect** and **Show connection command**). Connected programs see nothing private, call the same operations through MCP or the command line, and stop immediately when you press **Disconnect**.

Built-in skills teach agents which checks to run first, how to batch edits and when to stop. Orbit serves skills through `tool.get-help`, hiding sections for switched-off modules, and you can export the starter file with **Save the instructions**. For MCP tool schemas, CLI flags, dry runs and refusal handling, see [Calling Orbit from agents and scripts](api-operations-index.md).

### Alone, in a team and on a phone

In a personal workspace skills and approval cards omit team actions. In a team workspace permission to write shared records after reading private content applies only to that chat and never carries over. On a phone or tablet, outside programs cannot connect—use a computer for MCP and CLI—while AlphainO's change lists, confirmations and Undo work everywhere.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Discover active modules, skills, fields and guides | `tool.get-help` |
| Run a batch of changes and check its status | `tool.run-steps`, `tool.get-steps` |
| Take back changes made by an answer | `tool.undo-steps` |

Input, results and refusals are in the [tool reference](../reference/tool.md).

## Remote requests (`delivery`)

Remote requests carry a request about a shared comment to an agent on a chosen device and follow signed receipts back. The module has no page of its own and uses the vault's existing sync ways; [Sync](02-sync-history-security.md#sync-and-backup-sync) explains those carriers and never part of this module's own protocol. You see it under a shared comment as a status line and buttons, and in settings under **Agents**, **Run limits**, **Remote messages not accepted**. That settings list shows messages that were not accepted and why, counts signature mismatches without naming unverified senders, and sends no receipts for them. Steps are in [Ask somebody else's agent](../guide/others-agents.md).

To ask another member's agent, write a [comment](05-collaboration-comments-messages.md#comments-comment) in a shared note and pick their agent and device from the `@` list. Only built-in AlphainO answers another member's request. An outside agent program answers only on another verified device of its own person. Before sending, a dialog confirms the question and whose model account pays, and **Send request** is pressed by you. The signed record that travels holds a reference to the shared comment, the digest of the approved request, sender device and key, time and signature. No note text and no comment text are inside it: the receiving device reads the question from the shared record.

The same line carried over Git and Obsidian Sync in any order or any number of times counts once. A request addressed to a chosen device waits for that device; another device never takes it over while it sleeps. A device key belongs to one vault. Both devices must first confirm each other in [Identity](02-sync-history-security.md#identity-identity), and in a personal workspace both must be your own devices. A request from an unconfirmed or untrusted device never starts and shows **Confirm device** or **Check device** locally instead.

### Permission, receipts and withdrawal

On the receiving device a request waits under **Your approval is needed** before it begins. **Allow once** and **Decline** decide this request only. **Always allow this device** and **Always decline this device** save a rule for that device. Two buttons are easy to misread: **Stop allowing this device** and **Ask me again** clear the saved rule, so the next request asks you again rather than being blocked forever. Choosing **Decline** for one request never becomes a permanent rule by itself. All of these choices belong to the person.

Withdrawing a one-time permission with **Withdraw approval** before the start, or withdrawing device permission while work runs, prevents or stops the run. Changing a rule never restarts a request that has already ended. The daily remote limit applies even to always-allowed devices; a signed limit receipt tells the sender which device is full and to retry after its local midnight. Reaching the model account's own limit ends the request with its reason.

Under the comment you read only signature-checked receipts with device and time. **Sent. Nothing heard yet** means no receipt has come back: the other device may be asleep or offline. **Received on the other device** proves arrival, not work begun. **Working** means a start was reported. **Answered** is earned only by a reply from this run, by the addressed agent, in the original thread. **Couldn’t answer** names a signed reason, distinguishing an owner who stopped from a sender who withdrew. Silence never proves whether work started.

When a run finishes, the owner's device rechecks the saved request and permission and records the final receipt, even when reply and completion arrive in the same frame, before starting the next waiting request. Until a start is reported, you or another verified device of yours can press **Withdraw**, which shows **Withdrawal sent. Waiting for a reply**. Withdrawal is itself a request and never proves the work never ran. After sleep or offline time, a device checks arrivals before old work and takes the oldest eligible question up to its latest start time. Interrupted requests do not restart by themselves. Status cannot yet separate not-yet-sent from taken-by-sync, or show when each device was last heard from.

### What an agent can do

Sending, withdrawing and allow-or-decline decisions belong to the person alone, and the module's own skill says so to agents. An agent reads verified receipts and must never send a duplicate because a request looks unheard or only arrived. The two record-writing operations below exist for Orbit's own verified and signed records, not for an agent to mint a receipt.

| Purpose | Operations |
| --- | --- |
| Read signature-checked receipts and reasons for a remote request | `delivery.status` |
| Record a message Orbit has just verified or authorized (Orbit's bookkeeping) | `delivery.remember` |
| Save a signed message into the vault from the issuing device | `delivery.publish` |

Inputs, outputs and refusal codes are in the [Remote requests reference](../reference/delivery.md).

### Alone and on a phone

In a personal workspace only your own confirmed devices can take part, and your own devices never count against the daily cap for other people's requests. In a team, a member's request needs their trusted device and your permission; if the shared comment or destination is deleted, or the approved request no longer matches, nothing starts. All features here are declared on all platforms: on a phone, delivery moves signed records wherever the vault's sync and device identity work. You can ask an agent on your computer from a phone, and a phone's AlphainO can answer remote requests over hosted model requests, without running external programs or a local server.

## Related pages

- [Chapter 5: Comments and messages](05-collaboration-comments-messages.md): mentions, comments and threads where a question starts and its reply lands.
- [Chapter 2: Sync, history, identity and security](02-sync-history-security.md): sync carriers, keychain keys and device identity behind private records and remote requests.
- [Chapter 3: Tasks, board and workflow](03-tasks-board-workflow.md): decisions and reviews whose final approval stays with people.
- [Privacy and data in Orbit in Obsidian](../privacy.md): what Orbit stores, what it sends and what stays out of sync and logs.
- [Platform support](../reference/platforms.md): generated per-feature platform support and mobile differences.
