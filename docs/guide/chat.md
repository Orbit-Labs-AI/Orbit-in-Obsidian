# Talk with AlphainO

English | [简体中文](chat.zh-CN.md)

AlphainO is the agent that comes inside Orbit. It works on your computer and phone without another program, reads what your question is about, asks the model you chose in [Choose models and limit the cost](models.md), and writes the answer back where you asked.

## Begin a chat

Run **Open AlphainO** from the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux), or press the AlphainO sign in the ribbon, to open the chat beside your notes; it brings forward your last chat. With a note open, run **Ask AlphainO about this** from the command palette, or choose it from the editor or file menu, to start a new chat about the selected passage or the note. On a phone or tablet, where there may be no ribbon, use the command palette or choose AlphainO from the menu of an Orbit page title. You can also switch to the AlphainO view from Orbit’s places.

Before asking AlphainO, set the model and spending limit in [Choose models and limit the cost](models.md), then tell AlphainO how to answer.

Keep API keys and subscription credentials in your local sign-in settings, never in a message.

Open **Find in settings** from the command palette, go to **Agents**, and look under **Answers and spending**:

- Set **Answer length** to **As needed**, **Short**, or **Thorough**. This is guidance for AlphainO; what you ask for in a question comes first.
- Write **Instructions for AlphainO** for private chats.

AlphainO reads the latest version of what you asked about right before the request leaves. If Orbit closes while it is working, the words written so far stay, and it goes on only when you choose to. If a run reads a private record, Orbit keeps that answer out of shared places until you decide yourself.

When you choose memories for a private summary, AlphainO reads the selected sentences in order, without their details or source quotes. The limits you set on memories still apply. Shared questions do not include this selection.

## Correct it, and keep what is unfinished

If an answer is heading the wrong way, press **Stop**. When a run is stopped or breaks off before finishing, Orbit keeps the partial text instead of losing it.

From the kept answer, you can press **Copy the answer**, press **Throw it away**, or save the partial words where you asked:

- In a note, press **Insert partial answer below the paragraph**, **Replace the passage with partial answer**, or **Add partial answer at the end of the note**. If the passage changed after you asked, press **Compare and replace with partial answer** to compare both versions first, then **Replace what stands there with partial answer**.
- In a comment thread, press **Post partial reply** or **Post partial answer as a comment**.

If Orbit cannot tell whether an answer finished writing after an interruption, press **Check the note**, inspect the passage, and choose **It is there** or **It isn’t there**.

## Find a chat again, also on another device

Find chats by title, ordered by the latest exchange. You can rename, delete and restore private chats. Stop active work before deleting one. Restoring a chat brings back its questions and answers.

Anyone who can read the vault or its history can read copies of private files. Before sharing either, check that both `Orbit-Ob/private/` and the older `Orbit/private/` are excluded and that no copies remain in the history.
