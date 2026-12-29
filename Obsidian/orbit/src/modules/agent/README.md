# Module `agent`

English | [简体中文](README.zh-CN.md)

Hands one request that a person has confirmed to the built-in agent on this device and says truly how far it came. The [contract](../../contracts/agent.ts) holds the terms, the states and the three seams below. Other people's agents, other devices and changes to anything but the answer are not part of it.

## What holds

- A dry run of `agent.create-request` shows the terms: model, level, account, destination, and the versions of what will be read. The seal of that plan covers all of them, the words, the passage and the expiry. If one changes, the request is refused and nothing starts. The operation is marked `shown`, so a call without that plan is refused for every caller.
- Only a click of the person in the window sends, and one click sends one request. An agent, a paste, a restored draft or an automatic step can't. Only the person of this device may ask or stop, and that is checked before the program is asked for anything.
- The key of the request decides on repeats. A request that is here already starts nothing again, and a stop that comes first keeps its request from ever beginning.
- A request's latest start is checked again right before the program runs, after everything has been saved.
- Views show the newest 500 requests. An older one strips its details (items, terms and answer) and keeps its compact record for good, so a stopped or delivered key can never start again.
- One request is worked on at a time. The next one is refused, not queued.
- After a restart nothing goes on by itself, and a seal of before is worth nothing. An open request ends as `interrupted`, or as `unclear` if the answer was being written.
- The records stay on this device: state, terms and place. The words of a question never reach a disk. The program gets them from the call that was confirmed, as a private copy that nobody can change, and they are checked against their digest once more right before it starts. Memory has eight places for questions, previewed or sent. One goes when its run begins, its request ends or the module closes; if all places are taken, the oldest preview goes first, so previews never push out a question that is being saved. What the program keeps while it works is described [there](../alphaino/README.md#what-holds).

## For the box with Send

`requestsBy(stay, press)` gives the port `Requests` of `mention`. `press` returns the gesture of the click, `screen.pressed(event)`.

## For the page of an item

`requestsOn(stay, key, show)` gives the requests about an item or a note, each with its state, the reason if it ended without an answer, and the place of the answer. The words for both are in `states` and `reasons`. An open request counts only while the module that works on it runs.

## What a person sees

[`view.ts`](view.ts) draws every request, and nothing else does. The point `agent.requests-view` gives it as `{ draw }` with the input `RequestsShown`: `on` is an item, a note or one request, `done` also shows those whose answer stands elsewhere, and `end` puts what the place itself offers, such as Hide, into the same line. A request stands where it was asked, so one from a thread on a task isn't repeated on the page of the task. A comment has it below itself (`comment.below`), a task as a part of its page that is there only when there is a request (`detail.parts`).

- While the agent works: the state, Stop, and the words as they grow. They are no part of the thread or the note until the answer is written. Once writing has begun there is no Stop.
- Without an answer: the reason in words. What was kept stands there with Throw it away and a button that names what it will do, such as Insert below the paragraph or Post partial reply. Before an answer replaces a passage, [`compare.ts`](compare.ts) shows two texts sign by sign as they stand in the file, so comments, block IDs, link targets and HTML are in sight: what will be removed and what will stand there. Words that go are crossed out, new ones underlined; if the two have little in common, nothing is marked and a sentence says that the whole passage is replaced. What stands over an uncertain place is named apart, as something that stays. How the answer will look can be unfolded. If the passage is no longer the passage of the question, the first press is Review replacement and writes nothing; only the text that was looked at in this window can then be replaced. If it changes once more, or the page is opened again, it has to be looked at again.
- The line at a request says what became of the answer (`agent.answers`), apart from how its run ended: thrown away, taken back, or, for a stopped run, that the unfinished answer was added.
- After the answer, also one that a press has placed, in every open window: Undo the answer, in a thread beside the name of the answer (`acts` of `comment.below`), elsewhere beside the state; only while a dry run of `ops.undo` or `docmodel.patch` accepts it. It takes back this one answer and nothing that was typed since. If the note has changed, that is so only if every block of the answer still reads as it was written, stands nowhere else, and is still next to a block that was next to it; otherwise the answer stays, with the reason. A view keeps no way back of its own; it asks for it at the press. The way back is held in memory, so after a restart it is no longer offered.

## The answer

[`answers.ts`](answers.ts) is the only code that writes the answer of an agent. A program takes it from the point `agent.answering`: `begin(handoff)` gives a draft, `say(text)` replaces its whole text as it grows, and `return draft.finish()` publishes it. `begin` takes the very handoff that `run` was given, not a copy: the author, the place and the rights of the answer come from the confirmed request behind it. `follow(request, show)` gives the growing text to a view, and `undoing(request, caller)` the way to take a written answer back, or `null`.

- The key is `<request>/reply`, and the author is the agent with its model and run. Before a write and after an error the kernel or the document model is asked what became of that key. So a crash leaves one answer or none, and somebody else's words under the key are never taken for the answer. In a note each press of the person has a key of its own, made from what was shown.
- A question in a comment is answered in its thread, one on an item in the comments of that item. In a note the answer goes below the passage, in one step of undo, and only if the passage still reads as it did when the question was asked. An answer meant to replace a passage always waits for the person.
- An uncertain place is no place. After a change from another device the document model may no longer prove which passage was meant. The answer is then written by itself only if the passage was found again and nothing else in the note reads the same. Otherwise it is kept, and `over` of `agent.view-answer` gives the heading over the place that may be meant.
- What a run has read in private isn't carried to others by itself. The writer opens from the same caller as the reader, so the kernel refuses the write. The answer is kept, and the sentence beside the button says that it draws on something private. A press of the person writes it.
- An answer counts as written when the file has it. One that only the open note has is saved first. If that can't be done, the answer stays kept, and it is never written a second time by itself.
- Only the live run may write, and only while the store says `publishing`. What was kept from its place stays in `agent.answers` on this device, with the reason. The answer itself, but not the question, is therefore on the disk until it is placed or thrown away.
- The `state` of the row in `agent.answers` says what became of the answer: `writing`, `kept`, `placed`, `dropped` or `undone`. The last three keep no text; `answer` says where it was placed. How the run ended stands in `agent.requests`, and neither changes the other's story: a stopped run stays stopped.
- A kept answer is written by a click alone: `agent.view-answer` shows it beside what stands in the note now. `agent.place-answer` takes the `seen` of that look, which belongs to the file, its version and the blocks, and refuses with `moved` if any of them has changed. `agent.drop-answer` throws it away.

## For the program that does the work

Give one item to the point `agent.drivers` with `agent: "alphaino"`. Without exactly one, the agent is unavailable. A program that reaches a model names the operation for it as `sends`, so that `as.may` answers by the rules of the agent; the person's own call starts it.

1. `terms(request, as)` reads what is known on this device and calls no provider. `as` is the agent as a caller: it may only read, and it ends with the preview. It is asked for the offer and again at the click. `cannot("limit")` and the like refuse in words; with a sentence of its own, `cannot(code, says)`, the person reads that one.
2. `handoff.as` is the same for the run and ends with it. `run(handoff)` works until `handoff.signal` ends and answers with `null` or the reason why there is no answer. A run ends after 15 minutes, including across sleep; the deadline is checked again before the program starts and before a write is admitted.
3. `handoff.publish(write)` is the only way to an answer, once for each run. `write` is called when the store has noted that the answer is being written, so a stop before that prevents it and a later one is refused. `write` ends when its outcome is certain, or refuses with `uncertain`. The end of `run` closes the handoff: a write already admitted keeps its 60-second grace, a later one is refused.
