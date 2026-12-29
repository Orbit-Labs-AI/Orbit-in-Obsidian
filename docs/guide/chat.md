# Talk with AlphainO

English | [简体中文](chat.zh-CN.md)

AlphainO is the agent that comes inside Orbit. It works on your computer and phone without another program, reads what your question is about, asks the model you chose in [Choose models and limit the cost](models.md), and writes the answer back where you asked.

## Begin a chat

Before asking AlphainO, set the model and spending limit in [Choose models and limit the cost](models.md), then tell AlphainO how to answer.

In a team workspace, choose **New team chat** to start a conversation that everyone on the team can read. **Send to team chat** shares your question and, once complete, the reply from your local AlphainO. Other members can read it, but they start their own chats to ask their agents. A retry from another device with the same sending key does not create another question. Shared text may remain in Git history.

Choose **New private chat** for notes, attachments or personal instructions. A team chat sends only your question and earlier exchanges from that team chat. It never imports an existing private chat or its drafts. Keep API keys and subscription credentials in your local sign-in settings, never in a message.

Open **Find in settings** from the command palette, go to **Agents**, and look under **Answers**:

- Set **Length of answers** to **As needed**, **Short**, or **Thorough**. This is guidance for AlphainO; what you ask for in a question comes first.
- Write **Instructions for AlphainO** for private chats. Team chats omit them.

AlphainO reads the latest version of what you asked about right before the request leaves, and continues from saved state if Orbit restarts while it is working. If a run reads a private record, Orbit keeps that answer out of shared places until you decide yourself.

## Correct it, and keep what is unfinished

If an answer is heading the wrong way, press **Stop**. When a run is stopped or breaks off before finishing, Orbit keeps the partial text instead of losing it.

From the kept answer, you can press **Copy the answer**, press **Throw it away**, or save the partial words where you asked:

- In a note, press **Insert partial answer below the paragraph**, **Replace the passage with partial answer**, or **Add partial answer at the end of the note**. If the passage changed after you asked, press **Compare and replace with partial answer** to compare both versions first, then **Replace what stands there with partial answer**.
- In a comment thread, press **Post partial reply** or **Post partial answer as a comment**.

If Orbit cannot tell whether an answer finished writing after an interruption, press **Check the note**, inspect the passage, and choose **It is there** or **It isn’t there**.

## Find a chat again, also on another device

Find chats by title, ordered by the latest exchange. A team chat shows the member who started it. Only that member can ask follow-up questions or resolve conflicting copies after syncing. Renaming, deleting and restoring apply to private chats. Stop active work before deleting one.

Only the question and the completed answer are shared. Source records, drafts, model choices and attachments stay out of the conversation. If you stop a reply or Orbit detects credentials in it, the reply stays on this device. You can copy or discard it, but not add it to the team chat.

Anyone who can read the vault or its history can read copies of private files. Before sharing either, check that both `Orbit-Ob/private/` and the older `Orbit/private/` are excluded and that no copies remain in the history.
