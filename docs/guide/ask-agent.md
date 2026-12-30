# Ask an agent from a note

English | [简体中文](ask-agent.zh-CN.md)

You can ask your built-in **AlphainO** agent directly from a note paragraph or from a comment or reply box. Your agent writes an answer where you asked and changes nothing else.

## Ask where you write

Typing or pasting a name alone starts nothing. To ask without adding a name to the note, select text or put the cursor in a paragraph. Choose **Ask an agent here** in the editor menu, write your question, choose where the answer should go, then press **Ask**. The answer can go below the passage, replace it or appear as a comment.

- In a note (Live Preview prose), type `@` and pick **AlphainO**. A line below the paragraph displays the model and account that will run, with **Ask** at its right end. Press **Ask** or Mod+Enter (Cmd+Enter on macOS, Ctrl+Enter on Windows and Linux) to send the paragraph as it stands. If the current terms are not on screen, the first press draws them without sending; press again to send.
- In an existing task or decision, pick an agent while editing the title or text. Check the terms and press **Save and ask** to ask about the saved words. Moving the cursor outside the field just saves your edit.
- In a comment or reply box, pick **AlphainO** from the `@` list and check the line above the button. Press **Comment**, **Reply**, or **Reply and reopen** to post your words and start the request together.

On a computer, press `F6` or run **Focus note panel** from the command palette to move between the note and the open box below a paragraph; `Escape` returns to the cursor while the note stays open. On a phone or tablet, tap **Ask**, **Comment**, **Reply**, and panel buttons directly. Waiting names in a note live in the current window only; after a restart, an unasked name becomes plain text.

## Ask a colleague’s agent

In a shared note, pick one colleague’s agent with `@` or choose it in **Ask an agent here**. Check the question and press **Send**. The team can read the question and answer in a comment on that paragraph. If you also picked your own agent, it answers below the paragraph. In a private note, **Ask by message** opens the message composer for that agent without copying the note.

In a private chat, use `@` to pick a colleague’s agent. Check the exact words and who pays before you press **Send**. Only those words go into a new message. Earlier turns, attachments and selected passages stay in the chat. The line below your question changes when the agent answers. Press **Open** to read the reply.

Your agent can suggest a question in a separate paragraph, for example `@{Alice@AlphainO}` Which figures changed?. Choose **Review proposed question** to see the recipient, the question and whose model credits it might use. Nothing goes out unless you press **Send**. The recipient’s rules still decide whether the agent runs.

## Say exactly what you mean

Type `@` in a note or comment box to choose an agent, a note, a skill or an available tool. Naming a tool does not run it. If it sends your words outside Orbit, check the destination before you confirm. Choosing a note opens its headings (**Heading {level}** in the list) so you can point at a specific section without editing that note. Space closes the list without picking. When two agents share a name, Orbit adds the device name to tell them apart.

To change **Model** or **Thinking level** for this request only, select the current value below the waiting name, in the ask box above **Ask**, or above the send button. Choose **Model default** to reset it.

## See beforehand what it reads and what it costs

Above the send button (**Who is asked when you send**) or below a waiting name (**Who is asked**), Orbit shows the agent, model, thinking level, account and destination before anything leaves your device. To keep the name without sending a request, open the arrow beside that agent in the comment box and select **Don’t ask it, keep only the name**.

Right when you send, Orbit gathers the question together with the passage or comment thread, its headings, and nearby paragraphs or table rows (up to 60,000 characters total). Each source is checked again just before it leaves; anything changed, missing, or too long is reported as omitted rather than guessed. If a file moves, disappears, or changes sharing scope, Orbit cannot send the earlier copy. Only a request to your own agent can include your private sources. When Tools is on, notes AlphainO reads by itself while answering are listed below the answer with their versions too; a private note it reads that way stays out of an answer others can see.

## Follow it, correct it, stop it

After you send, the request line shows AlphainO beside **Waiting in line**, **Working**, **Writing the answer**, **Answered**, **Stopped**, or **Not finished** along with any reason. While it runs, an answer for a comment grows live below the comment; an answer that will go into a note grows at its place in the note, over the editor (or below the paragraph if the overlay cannot open). The file itself changes once, with the finished answer. Closing the note tab does not drop the growing text; reopening the note shows it again while the run goes on. Only stopping the run, an error, finishing or leaving Orbit ends it. Only one request runs at a time on this device; up to 5 more of your own requests wait in line and start in turn, and further ones are refused until space opens.

- Press **Stop** while the line says **Waiting in line** or **Working** to end the run before writing starts. Once **Writing the answer** begins, **Stop** disappears.
- In a note, press **Hide** on a finished request to tuck it away on this device. A notice offers **Undo**, and any kept answer stays on this device. Hiding an active request lasts only until it finishes without placing an answer.
- If newer replies arrive in a thread after Orbit checked the terms, the answer line tells you how many were left out (for example, **1 newer reply wasn’t read**).

If Obsidian closes while a request is running, it does not restart automatically. Any preview saved before closing stays available as **What was written so far** so you can read, copy, place, or discard it.

## Put the answer into a note, or take it back

A finished reply in a comment thread posts inside that thread. A finished answer in a note inserts once below the passage (or below the whole list item, callout, or table) when the passage still matches and the destination is safe.

When Orbit holds an answer back—whether it **Waits for your decision** before replacing a passage, or because the passage changed, the place is uncertain, a source disappeared, the run stopped early, or it drew on private material—the kept answer stays below the question with its reason.

- Choose the placement button that matches the location: **Insert below the paragraph**, **Add at the end of the note**, **Post reply**, **Post as a comment**, or **Replace the passage**. If the original passage changed before a replacement, the first press reads **Compare and replace** and displays **This will be removed** and **This will stand there instead** sign by sign before **Replace what stands there now** writes anything. Stopped runs label these buttons as partial answers.
- Press **Copy the answer** to copy the original text (even when Orbit shows a closing line added for an unfinished code fence, formula, or comment), or press **Throw it away** to drop the kept answer from this device.
- If a write or undo is interrupted and Orbit cannot verify what stands in the note, press **Check the note**, read the text shown, and pick **It is there** or **It isn’t there**. Orbit checks only the original receipt when the file changes or a pane opens or closes; matching text alone does not confirm a write.

To remove an unchanged answer that Orbit placed, press **Undo the answer** beside the reply or request line. Once later edits prevent isolating that answer safely, the button disappears (or pressing it reports why it could not undo).

## When it broke off

Nothing is resent or paid twice automatically.

- When a request in a note ends as **Not finished** without a kept or unclear answer and the name still stands in the paragraph, press **Ask again** beside the request line to send a fresh request.
- When a comment posts but its agent request is refused or interrupted, a line below the comment reads **Your comment is posted. {agents}: not asked yet.** with the reason. Press **Ask now** to send it after reviewing the terms, or **Discard** to clear the pending request. A request tied to a deleted comment or thread stays hidden until that comment or thread is restored.
- When a run stops or breaks off after producing words, **What was written so far** keeps the last preview saved on this device until you copy, place, or throw it away.
