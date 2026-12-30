# Ask an agent from a note

English | [简体中文](ask-agent.zh-CN.md)

You can ask your built-in **AlphainO** agent directly from a note paragraph or from a comment or reply box. Your agent answers where you asked. With tools enabled, it can also make [reversible changes](agents.md) without asking first.

To ask without adding a name to the note, select a passage or put the cursor in a paragraph. Choose **Ask an agent here** in the editor menu, write a question and choose where to put the answer: below the passage, in its place or in a comment. Press **Ask**. Orbit lets you check a replacement before writing it. If you haven’t used it yet, [choose a model and set a spending limit](models.md).

## Ask where you write

Typing or pasting an agent’s name alone sends nothing. To ask by name, type `@` and choose the agent from the list.

- In Live Preview, choose **AlphainO** in a paragraph. Check the model and account below it. Press **Ask** to send the paragraph as it now stands, or use Mod+Enter (Cmd+Enter on macOS, Ctrl+Enter on Windows and Linux). If the current details aren’t on screen, the first press shows them. Check them and press again.
- In a comment or reply, check the line above the button. **Comment**, **Reply** and **Reply and reopen** post your text and ask the agent. Check below the comment: the post can succeed even if the request fails.

On a computer, press `F6` or run **Focus note panel** to switch between the editor and the open panel below a paragraph. Press `Escape` to return to your cursor while the note is open. On a phone or tablet, tap the buttons directly. Unsent picks belong to the current window. After a restart the name in the note is plain text.

## Ask a colleague’s agent

In a shared note, pick one colleague’s agent with `@` or choose it in **Ask an agent here**. Check the question and press **Send**. The team can read the question and answer in a comment on that paragraph. If you also picked your own agent, it answers below the paragraph. In a private note, **Ask by message** opens the message composer for that agent without copying the note.

In a private chat, use `@` to pick a colleague’s agent. Check the exact words and who pays before you press **Send**. Only those words go into a new message. Earlier turns, attachments and selected passages stay in the chat. The line below your question changes when the agent answers. Press **Open** to read the reply.

Your agent can suggest a question in a separate paragraph, for example: “`@{Alice@AlphainO}` Which figures changed?” Choose **Review proposed question** to see the recipient, the question and whose model credits it might use. Nothing goes out unless you press **Send**. The recipient’s rules still decide whether the agent runs.

## Say exactly what you mean

In a note or comment, `@` also lists notes, skills and available tools. Choose a note, then a heading and paragraph to link a sentence without changing the source. Press Space to close the list without choosing. Device names distinguish agents with the same name.

Choosing a tool doesn’t run it. If it will send text outside Orbit, check the destination before confirming.

## See beforehand what it reads and what it costs

Check **Who is asked** below the paragraph or **Who is asked when you send** above the send button. Look for the agent, model, thinking level, paying account and destination. In a comment, open the arrow beside an agent and choose **Don’t ask it, keep only the name** to mention it without making a request.

To change **Model** or **Thinking level** for this request, select the value there or above **Ask** in the dialog. **Model default** resets the choice.

At send time, AlphainO gathers up to 60,000 characters of context, including the passage or thread, headings and nearby paragraphs or table rows. Orbit rechecks sources before sending. Changed, missing or oversized references may be marked as omitted. If Orbit can’t verify the question or selected passage, it stops. Check the text before asking again.

Orbit won’t send an earlier copy of a file that moved, disappeared or changed its sharing scope. Only your own requests to your agent can include private sources. Even in a shared note, other people’s requests exclude private quotes. With tools enabled, the answer lists notes the agent read and their versions. Orbit won’t automatically share an answer based on a private note.

## Give it a task

In an existing task or decision, choose an agent while editing the title or text. Check the details and press **Save and ask**. Leaving the field just saves the edit. Choosing an agent to [work on a task](tasks.md) doesn’t itself start a request. You check the result before accepting it.

## Follow it, correct it, stop it

The request shows its status and any reason. While it says **Waiting in line** or **Working**, press **Stop** to cancel. Once **Writing the answer** begins, you can no longer stop it. See [request limits](agents.md) if your question has to wait.

If the agent asks a question, check or edit **Your answer** and press **Answer and continue**. The wait costs nothing.

Watch the preview below the comment or over the text in the editor. If the editor can’t show it there, look below the paragraph. Reopen a closed tab to follow a running request. The file changes only once, when Orbit places the answer. The answer also tells you how many newer replies the agent missed.

A request ends as **Answered**, **Stopped** or **Not finished**. In a note, **Hide** hides the row on this device without deleting a saved answer. The notice offers **Undo**. A hidden active request can reappear if it ends without placing the answer.

## Say yes or no to a change

Permission to start is separate from permission to edit. If an agent proposes a change it can’t make on its own, read the proposed edit before accepting or declining it. A changed proposal needs your approval again.

## Put the answer into a note, or take it back

A comment gets a reply in the same thread. In a note, Orbit inserts the answer below the unchanged passage if it can identify a safe location. For a list item, callout or table, it inserts below the entire block.

A replacement **Waits for your decision**. If the passage changes, the location is uncertain, a source disappears, the run stops early or private material is involved, look below the question for the saved answer and the reason.

- Choose **Insert below the paragraph**, **Add at the end of the note**, **Post reply**, **Post as a comment** or **Replace the passage**, as available. For an unfinished answer, the buttons say that only part will be used.
- If the passage changed, press **Compare and replace**. Compare **This will be removed** with **This will stand there instead** character by character before pressing **Replace what stands there now**.
- **Copy the answer** copies the original text, without any closing lines the preview added for unfinished code, formulas or comments. Copying keeps the saved answer. **Throw it away** removes it from this device.

Select the change count below the answer to see which edits still apply. If you undo one of two edits in history, **Take back this change** undoes only the remaining edit. The count also updates when an undo arrives from another device.

Use **Undo the answer** beside the request or reply to remove an unchanged answer. If later edits make it impossible to isolate the answer, the button disappears or Orbit explains why it can’t undo.

If writing or undoing was interrupted, Orbit checks the original receipt when the file changes or a pane opens or closes. Matching words alone aren’t proof. If asked, press **Check the note**, read the passage and choose **It is there** or **It isn’t there**. This updates the record, not the note.

## When it broke off

**Try again after an interruption** is off by default. If enabled, Orbit can retry a local request once while open, before any step or write, after an interruption, a broken stream or temporary unavailability. The extra request may cost money.

Closing Obsidian stops the run. It won’t restart automatically. **What was written so far** keeps the last saved preview for you to read, copy, place or discard. If **Resume** appears, press it and re-enter the question if prompted.

- In a note, **Ask again** sends a new request if the earlier one failed, the name remains in the paragraph and there’s no saved answer or uncertain write to check.
- If a comment posted but the agent wasn’t asked, check the reason below it. Review the details and press **Ask now**, or **Discard** to clear the pending request. Deleting the comment or thread hides the request until you restore it.
