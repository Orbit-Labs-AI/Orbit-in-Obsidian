# Talk with AlphainO

English | [简体中文](chat.zh-CN.md)

AlphainO is the agent that comes inside Orbit. It works on your computer and phone without another program, reads what your question is about, asks the model you chose in [Choose models and limit the cost](models.md), and writes the answer back where you asked.

## Begin a chat

Before asking AlphainO, set the model and spending limit in [Choose models and limit the cost](models.md), then tell AlphainO how to answer.

Open **Find in settings** from the command palette, go to **Agents**, and look under **Answers**:

- Set **Length of answers** to **As needed**, **Short**, or **Thorough**. This is guidance for AlphainO; what you ask for in a question comes first.
- Write **Instructions for AlphainO** to give rules it reads before every question.

AlphainO reads the latest version of what you asked about right before the request leaves, and continues from saved state if Orbit restarts while it is working. If a run reads a private record, Orbit keeps that answer out of shared places until you decide yourself.

When you choose memories for a private summary, AlphainO reads the selected sentences in order, without their details or source quotes. The limits you set on memories still apply. Shared questions do not include this selection.

## Correct it, and keep what is unfinished

If an answer is heading the wrong way, press **Stop**. When a run is stopped or breaks off before finishing, Orbit keeps the partial text instead of losing it.

From the kept answer, you can press **Copy the answer**, press **Throw it away**, or save the partial words where you asked:

- In a note, press **Insert partial answer below the paragraph**, **Replace the passage with partial answer**, or **Add partial answer at the end of the note**. If the passage changed after you asked, press **Compare and replace with partial answer** to compare both versions first, then **Replace what stands there with partial answer**.
- In a comment thread, press **Post partial reply** or **Post partial answer as a comment**.

If Orbit cannot tell whether an answer finished writing after an interruption, press **Check the note**, inspect the passage, and choose **It is there** or **It isn’t there**.

## Find a chat again, also on another device

Orbit stores every chat, turn, and reading record as a private record in `Orbit-Ob/private/log/`, separate from shared records. Chats are ordered by their latest exchange and matched by title. You must stop active work before deleting a chat; restoring a deleted chat brings back its questions and answers.

Anyone who can read the vault or its history can read copies of private files. Before sharing either, check that both `Orbit-Ob/private/` and the older `Orbit/private/` are excluded and that no copies remain in the history.
