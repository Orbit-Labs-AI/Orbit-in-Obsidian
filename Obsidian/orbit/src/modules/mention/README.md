# Mention

English | [简体中文](README.zh-CN.md)

Turns an @ into an agent or a note, and hands what somebody asks to the module `agent`. The types and the words for every refusal are in [the contract](../../contracts/mention.ts).

**A name never asks.** Only an entry that was taken from the list and still stands in the text is asked, and only by a Send. The line above Send and the Send itself use the same `recipients()`, so they can't differ. One agent has one model and one thinking level, however often it is picked.

**Nobody asks on terms that he hasn't seen.** The line shows what the offer of the module `agent` says: the model that will run, the account that pays, and unfolded the thinking level and the destination. What counts is what stood there at the press: take `terms()` of the asker in the event itself, before anything is awaited, and hand it to `send()`. If one of them differs, or nothing stood there yet, the line shows the present terms, and nothing is written or sent.

| File | What it does |
| --- | --- |
| `list.ts`, `notes.ts` | The list that opens at @: my agents, then notes and their headings. The names of notes are held in memory and follow the vault |
| `strip.ts` | The line above Send: who is asked, on which model and account, who is only named, and which name was lost |
| `offers.ts` | The terms that these lines show, read from the offer, and whether a Send still has the same |
| `names.ts` | Reads and writes names in a text |
| `ask.ts`, `sendings.ts`, `intent.ts` | One asker for the whole plugin, what it keeps on this device, and when a question is due |
| `question.ts` | The question before another person's agent gets anything |
| `index.ts`, `module.ts` | Joins these parts to the window, the agents and the files |

## Asking from another box

Take the asker from the point `mention.asking` and call `send()`. `leave()` writes your words, `source` is the key that they will have, `press` is the person's own click or key, and `terms` is what `terms()` said in that event. Pass `signal`, so that a closed window frees the sending. The comment window does this in [sending.ts](../comment/window/sending.ts).

An agent can be asked once exactly one driver for it is at the point `agent.drivers`. Until then its name can be written, and a Send is only a Send.
