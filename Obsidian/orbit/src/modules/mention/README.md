# Mention

English | [简体中文](README.zh-CN.md)

Turns an @ into an agent or a note, and hands what somebody asks to the module `agent`. The types and the words for every refusal are in [the contract](../../contracts/mention.ts).

A name alone never sends a request. Send asks the agents picked from the list whose names still stand in the text. In a chat with no pick, Send asks the chat’s own agent. In a note, only Ask or Mod+Enter starts a request. The preview and the request use the same `recipients()`; picking an agent twice still gives it only one model and thinking level.

Only terms visible in this field count. The chat line shows the agent, model, thinking level, paying account and destination before Send. Its menu updates when the offer from `agent` arrives. A line in another window cannot authorize a request. If the choice or terms have changed since the press, the draft stays and the new terms must be shown before sending.

In a shared comment, choose an agent on a particular trusted device. The line above Send identifies the agent, device, payer and what the agent can read. Confirm the first request from this device to that person’s agent on that device. Later sends still require the current terms on screen, but no second question. Outside note paragraphs, only composers that set `asksAgents` offer remote agents. A different device cannot take the request over. [Delivery](../delivery/README.md) verifies it and brings the receipts back. In a solo workspace, only your own devices are offered.

Each request from a shared paragraph or private chat needs a fresh review. A note posts a comment on the checked passage; your local agent still answers in the note. A private chat publishes only the approved question as a message, never the chat, its attachments or earlier turns. An agent may propose an addressed question in its reply. Only the person can send it.

Nobody asks on terms that he hasn't seen. The line above Send and the one below a waiting name show what the offer of the module `agent` says: the model that will run, the account that pays, and unfolded the thinking level and the destination. What counts is what stood there at the press: take `terms()` of the asker in the event itself, before anything is awaited, and hand it to `send()` or, for what was not asked yet, to `again()`, with `line()` drawn beside that offer. If one of them differs, or nothing stood there yet, the line shows the present terms, and nothing is written or sent.

| File | What it does |
| --- | --- |
| `list.ts`, `notes.ts`, `sources.ts` | The @ list and `mention.list-targets` use team names, matching tasks and projects, installed skills and contributions to `mention.source`. The editor can follow a note down to one sentence. |
| `unclear.ts` | The `mention.unclear` rule shows ambiguous or missing targets and broken links. A repair affects only the marked text. |
| `note-box.ts`, `ops.ts` | `mention.open` asks about a selection or the paragraph at the cursor. `mention.ask` is for a person in the window only. A request or retry shows the actual offer and waits for **Send request**. `mention.list-sendings` and `mention.delete-sending` list or discard unfinished requests. |
| `box.ts` | The shared `AskingBox` for chat and comment fields, including retries for an existing turn |
| `strip.ts` | The line above Send: who is asked, on which model and account, who is only named, and which name was lost |
| `offers.ts` | The terms that these lines show, read from the `agent` offer, and whether a Send still has the same |
| `names.ts` | Reads and writes names in a text |
| `ask.ts`, `sendings.ts` | One asker for the whole plugin, what it keeps on this device, and when a question is due |
| `waiting.ts` | An agent's name in the text of a note: it waits with Ask beside it, and what is below the paragraph |
| `note-calls.ts`, `chat-calls.ts` | Prepare the comment or message behind a reviewed question and link back to the reply |
| `left.ts` | Which requests of a note are at work or ended without an answer in its place |
| `question.ts` | The question before another person’s agent or an external tool gets anything |
| `index.ts`, `module.ts` | Joins these parts to the window, the agents and the files |

## Reading a name

Select an underlined name while editing or reading a note, or in a finished field, to see who it means without sending anything. Code, formulas, ordinary links and properties are left alone. In a solo workspace only your agents have buttons. In a team, `@all`, `@everyone` and `@所有人` name everyone, never an agent.

Use `mention.reads` to read text. For a task, keep the additions from `writeInto` in `task.names` and use `readWith` when reading it. If two offline edits assign the same spelling to different people, both choices survive and neither is selected.

## When a teammate is notified

The team inbox keeps a reminder for each passage that names you, one of your groups or everyone. Moving the passage or making a small correction keeps its read state. A rewrite can notify you again. Set `orbit_notify_rewrites: false` to notify only when a name is added or appears more often. Quoted passages, code, your own edits and agents are excluded. Callouts count.

**Send mentions again** is available from the command palette and the note’s file menu. It posts one whole-note comment naming each current recipient once, without the sender. It neither changes note properties nor starts an agent. You need permission to edit the current shared note and must be its owner, a contributor, a maintainer or allowed by `orbit_notify_senders`. The value `all` allows any teammate who can edit. Earlier round numbers are ignored.

Use `mention.reads.called` to compare two texts. Call `mention.resend` with the note’s `file` key or `path`; include `seenVersion` to refuse a changed note. The operation returns the recipients and the comment key. The Inbox uses `mention.note-calls` on this device, with the same passage identifiers as `mention.list`.

## Finding a passage

Use the right arrow in the @ list to open a note, a heading and a paragraph. Choose a sentence to insert a link that selects its words when opened. Orbit may register the note in its store but never edits it to make the link.

`mention.list` reads shared notes on demand. It skips private or inaccessible notes, distinguishes inherited names on nested work from direct ones and reports linked tasks. A note not yet registered has a path and a null file key.

## From a mention to a task

In a team, open a reminder and review the source and suggested title. Create a task or select an existing one to attach. An existing task must still have the revision you chose. The note stays unchanged: Orbit keeps the passage with the link. Detach it from the task details to see the reminder again.

`mention.convert` uses the same task for the same source and recipient, even offline. A deleted task stays deleted. Only the recipient or their agent can change the link. The task, passage, link, and reminder’s read mark commit together.

## In the text of a note

Below the paragraph of a picked name stands one line that ends with Ask; nothing of it stands in the text. Nothing starts before a click on it or Mod+Enter in its paragraph. A name whose terms don't stand below it yet asks nobody: they are drawn first. Then the paragraph is taken as it stands, every name that waits in it is asked once, and the answer is written below; for an item of a list, a callout or a table that is below the whole of it. A line below the paragraph, which is drawn and never written, shows the model before the question, or what is still missing with a button that asks for it, where Ask leads as well; then how far the request came, and the answer as it grows. Once the answer stands, nothing is left between it and the question but Undo, a sign at the end of the question. After Undo, or a stop before the first word, the name waits as if it had never been asked. If nobody could be asked, the reason stands there and the name waits again.

A request that was sent doesn't hang on its name. If the paragraph or the name is cut, one panel stays in the note where the question stood. It repeats the question and says why the answer wasn't written, and the answer can be read and copied there; nothing is written at a guessed place. When the note is opened again, also after a restart, the panel stands at its top. It stays until the answer is put in a place or thrown away, or until Hide, which holds on this device (`mention.put-away`). Hide while the agent works lasts only until the request ends without an answer in its place.

Hiding a finished request keeps its answer. Undo shows the request again without sending it again. An agent can keep or clear a pending sending on this device. Neither action asks anyone or starts work. Sending still requires the original press and the terms shown for it.

What waits is known only to the window in which it was picked. It is kept while other notes are open, but after a restart the name is plain text. In a team, a note without a lasting key is refused, because Orbit can't tell yet whether it is private.

## Saving an item

For a task or decision, `OrbitText` uses the same recipient line as the composer. **Save and ask** captures the press and the displayed terms. Only a successful save of those words can continue to a request; blur, conflict retries and closing the field cannot. A task stores the chosen spelling and target in the same edit.

## Asking from another box

Get `box` from the asker at `mention.asking`. Use `box.send()` as the composer’s send handler. The field supplies `otherwise()` for the chat’s own agent or returns `null` for a comment. Mount `box.line()` in the same field to show the chat choice. Use `box.under()` below posted words to recover unfinished requests.

Go on and Ask again pass the original turn and the click to `box.again()`. A second press while the first is in flight does not start another request. A retry reuses a matching pending request, or settles the old one before sending with a different choice. Closing the view before dispatch stops a newly stored retry without running the agent.

An agent can be asked once exactly one driver for it is at the point `agent.drivers`. Until then its name can be written, and a Send is only a Send.
