# Module `alphaino`

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> An agent wrote this guide. It awaits human review.

The agent that lives in Orbit. It takes one request that a person has confirmed, reads what the question is about, has the chosen model answer it and hands the text to the answer writer. It can read and answer, nothing else.

## Who does what

| Part | Its work |
| --- | --- |
| [`program.ts`](program.ts) | The one item of `agent.drivers`. Joins the request, the packet of `context`, the door of `model`, the worker and the draft of `agent` |
| [`talk.ts`](talk.ts) | One question to one [worker](../../workers/alphaino.ts), from opening its storage to its end |
| [`question.ts`](question.ts) | The words that the model gets, and the parts they rest on |

Keys, addresses, accounts and limits stay in `model`; the place of the answer and the author stay in `agent`. The messages between window and worker are declared once, in [`session.ts`](../../shared/model/session.ts).

## What holds

- Looking at the terms starts no run and sends nothing. Without a door, a model or a consent the agent is unavailable, and the person reads the sentence of whoever refused.
- The terms cover the versions of what the person named and every line of the threads that are read with it. A passage counts by its text, so typing elsewhere in the note doesn't matter. His own question is left out while it reads as he confirmed it, because it is posted after the terms were shown. If anything else differs, even by one new reply, the click is refused and the person looks at the terms again.
- The run waits until the worker before it has gone, and only then reads everything with the rights of the agent. If a version differs, it ends as `changed` and nothing is sent.
- Right before each sending everything is read once more. What was deleted or changed, or may no longer be read, stops it: the run ends as `changed`. A reply that has come since the run read its thread isn't sent and doesn't stop it.
- A question goes to the model only if both the person and his agent may send it. That is asked for the terms, at the start and right before each sending. Otherwise the run ends as `rule`.
- A question whose answer goes below or in place of a passage is refused before anything is sent if that passage can't be found.
- `alphaino.send-question` is called with the key of the run. The kernel records it before the worker starts, so a run goes out once at most. Only the run itself may call it.
- A private source is read only for an answer that stays in a private place. Otherwise it is left out, and the model is told that something is missing.
- What was read stands between marks that the text can't know. Whatever it says, no operation can be reached from it: the model is offered no tool, and one that it asks for all the same isn't there.
- An answer that reaches its longest length ends as `cut` and is never published as a finished one. Its words stay in `agent.answers`.
- Stop, a refusal and the end of a run close the exchange at the door and the worker. A worker that doesn't end is ended after 5 seconds, and the next question waits for that.
- The worker keeps the question and what was read in its own storage on this device while it works, and deletes both at the end. After a crash the next question finds them, cancels the old call without sending it and deletes them.

One question reads 60,000 characters at most.
