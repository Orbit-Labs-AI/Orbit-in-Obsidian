# Mention

English | [简体中文](README.zh-CN.md)

Turns an @ into an agent or a note, and hands what somebody asks to the module `agent`. The types and the words for every refusal are in [the contract](../../contracts/mention.ts).

**A name never asks.** Only an entry that was taken from the list and still stands in the text is asked, and only by a Send or, in a note, by Ask or Mod+Enter. The line above Send, the waiting name and the asking itself use the same `recipients()`, so they can't differ.

| File | What it does |
| --- | --- |
| `list.ts`, `notes.ts` | The list that opens at @: my agents, then notes and their headings. The names of notes are held in memory and follow the vault |
| `strip.ts` | The line above Send: who is asked and with which model, who is only named, and which name was lost |
| `names.ts` | Reads and writes names in a text |
| `ask.ts`, `sendings.ts`, `intent.ts` | One asker for the whole plugin, what it keeps on this device, and when a question is due |
| `waiting.ts` | An agent's name in the text of a note: it waits with Ask beside it, and what is below the paragraph |
| `question.ts` | The question before another person's agent gets anything |
| `index.ts`, `module.ts` | Joins these parts to the window, the agents and the files |

## In the text of a note

A picked name shows Ask. Nothing starts before a click on it or Mod+Enter in its paragraph. Then the paragraph is taken as it stands, every name that waits in it is asked once, and the answer is written below; for an item of a list, a callout or a table that is below the whole of it. A box below the paragraph, which is drawn and never written, shows the model before the question, then how far the request came; Hide takes it away. If nobody could be asked, the reason stands there and the name waits again.

What waits is known only to the window in which it was picked. It is kept while other notes are open, but after a restart the name is plain text. In a team, a note without a lasting key is refused, because Orbit can't tell yet whether it is private.

## Asking from another box

Take the asker from the point `mention.asking` and call `send()`. `leave()` writes your words, `source` is the key that they will have, and `press` is the person's own click or key. Pass `signal`, so that a closed window frees the sending. The comment window does this in [sending.ts](../comment/window/sending.ts).

An agent can be asked once exactly one driver for it is at the point `agent.drivers`. Until then its name can be written, and a Send is only a Send.
