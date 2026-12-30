# Module `alphaino`

English | [简体中文](README.zh-CN.md)

The agent that lives in Orbit. It takes one request that a person has confirmed, reads what the question is about, has the chosen model answer it and hands the text to the answer writer. It can read and answer, nothing else.

## Who does what

| Part | Its work |
| --- | --- |
| [`program.ts`](program.ts) | The one item of `agent.drivers`. Joins the request, the packet of `context`, the door of `model`, the worker and the draft of `agent` |
| [`talk.ts`](talk.ts) | One question to one [worker](../../workers/alphaino.ts), from opening its storage to its end |
| [`question.ts`](question.ts) | The words that the model gets, and the parts they rest on |
| [`chats.ts`](chats.ts) | Private chats and member-owned team chats, including access checks and retries |
| [`page/`](page/index.ts) | The page beside the notes: the exchange, the field, what a question is about. It writes only through operations and asks only through the `box` of `mention.asking` |
| [`page/list.ts`](page/list.ts) and [`page/attach.ts`](page/attach.ts) | Search chat titles, including by Pinyin, rename a chat, undo deletion or restore it. Attach files by button, drop or paste. Each file that won’t be sent shows why beside its name. Pictures the chosen model cannot see stay in the draft. |
| [`kept-passage.ts`](kept-passage.ts) | Underline the passage while its chat is visible, including in another pane or window. Reading view uses the browser’s highlight API where available. The note itself never changes. |
| [`page/sources.ts`](page/sources.ts) and [`page/use.ts`](page/use.ts) | Show what the answer used, then open a source, copy the answer, insert it below the cursor, attach a comment or create a note. |

Keys, addresses, accounts and limits stay in `model`; the place of the answer and the author stay in `agent`. The messages between window and worker are declared once, in [`session.ts`](../../shared/model/session.ts).

## What holds

- In a private chat, a picked colleague’s agent receives only the words you confirm, as a separate message. A standalone `@{Alice@AlphainO}` question in an agent’s reply is a proposal, not a send. The chat links to the message and shows when the answer arrives.
- **New team chat** uses a separate draft. The `share` field of `alphaino.create-question` identifies the sending, not the member. Orbit derives the turn from that key and the current member. Only the original member can append, with their local AlphainO. Everyone on the team can read the question and the completed answer. Record rules reserve changes and conflict resolution for the member who started the chat. Only private chats can be renamed, removed and restored.
- Team requests include no picks, files, private instructions or source records. They read only complete exchanges from that chat. Private chats retain their original scope; there is no operation to convert one. Keep provider keys and subscription credentials in the device’s credential store, outside the vault.

- A chat sends the confirmed question and the newest complete exchanges that fit together in 60,000 characters. Resuming a reply continues only the unfinished answer to that same question. The host fills picture names with the bytes of private files at the network boundary. It records the numbered sources and marks the ones the answer cited before placing it.

- The centre of the page is the last question with its answer, as text on the ground. Its one act is to send, and the button ends what is at work while the field is empty.
- Opening a chat asks no model, starts no worker and writes nothing. Which chat stands in a tab is remembered on the device, and neither its name nor its key goes into the layout of the vault.
- What a new chat is about waits on this device until the question is sent. It makes way for the next thing only while no words and no files wait with it.
- An answer that is not whole stays where it stands, with Go on and Undo below it. A request that was asked again after it had ended says nothing any more.
- Looking at the terms starts no run and sends nothing. Without a door, a model or a consent the agent is unavailable, and the person reads the sentence of whoever refused.
- What goes to the model is read right before it goes, with the rights of the agent, and nothing older is ever sent. The worker knows the question only by the name of its run. The door asks for the question when it has the key and has written down the cost. Only then the window reads, writes the question and puts it in the place of that name. At the moment at which the network takes the request it looks once more, without waiting for anything and without relying on a notification: nobody has stopped the request, the person and his agent may both still send it, and the agent may still read everything in it, sees it, and finds it as it was read. If something has changed, it reads again. A second sending of the same run goes the same way. What was deleted, changed or withdrawn beside the question is therefore simply not in it.
- What the person confirmed is checked against that same reading: his comment is there, the agent may read it and it has the confirmed words; a passage has the words he asked about; a note or a task can still be read. Otherwise the run ends as `changed` and nothing goes out, and so it does when the consent was taken back or the account or its key is gone. A comment that isn't posted yet passes only when the terms are looked at, never when something is about to leave.
- Of the discussions the model gets the lines that stood there when the terms were last looked at, and the question itself. Later replies are left out and don't hold the question up. The line of the answer says how many there were by its end.
- For a shared team reply or a remote request, the final reading must still include every source sent to the model as shared. Orbit checks that reading through publication, without asking the model again. A private note, unknown scope or lost read permission prevents the reply from being posted.
- A question goes to the model only if both the person and his agent may send it. That is asked for the terms, at the start and right before each sending. Otherwise the run ends as `rule`.
- A question about a passage, a note or a task that can't be found, or whose passage has changed, is refused already with the terms.
- `alphaino.send-question` is called with the key of the run. The kernel records it before the worker starts, so a run goes out once at most. Only the run itself may call it.
- A private source is read only for an answer that stays in a private place. Otherwise it is left out, and the model is told that something is missing.
- `alphaino.answer-length` and `alphaino.instructions` belong to the person and stand before the material, outside its marks. Team chats omit personal instructions. Instructions are a private setting. Re-enter earlier instructions; Orbit ignores values from shared records or device-wide settings and never rewrites shared history.
- What was read stands between marks that the text can't know. Whatever it says, no operation can be reached from it: the model is offered no tool, and one that it asks for all the same isn't there.
- An answer that reaches its longest length ends as `cut` and is never published as a finished one. Its words stay in `agent.answers`.
- Stop, a refusal and the end of a run close the exchange at the door and the worker. A worker that doesn't end is ended after 5 seconds, and the next question waits for that.
- The worker keeps the name of the run and the answer in its own storage on this device while it works, never the question or what was read, and deletes them at the end. After a crash the next question finds them, cancels the old call without sending it and deletes them.

One question reads 60,000 characters at most.
