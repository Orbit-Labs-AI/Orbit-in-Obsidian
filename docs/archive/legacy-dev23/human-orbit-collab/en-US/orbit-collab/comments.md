---
added: 2026-12-23
---

# Comments and edit history

English | [简体中文](../../zh-CN/orbit-collab/comments.md) · [Contract](../../../agent/orbit-collab/contract/comments.md)

> [!CAUTION]
> An agent wrote this guide from the source code. No person has reviewed it yet.

With Orbit Comments the team discusses a page beside its text. A comment never changes the page: it stands in the margin, in the sidebar or in a card at its passage. The same plugin shows who changed a page, and when.

## Comment on a page

| To comment on | Do this |
| --- | --- |
| A passage | Select it and choose **Comment on selection** beside it. The context menu of the editor has this too |
| A paragraph, table or other section in Reading view | Point at it and choose the icon **Comment on this passage** |
| A whole structure, or several | Run **Comment on a structure** |
| The whole page | Run **Comment on active document**. Or select nothing and choose **Comment on the selection or the whole document** in the margin or the sidebar |

Write your comment, then choose **Send** or press Cmd+Enter, on Windows and Linux Ctrl+Enter. Markdown, math and links to notes work as in a page. Type `@` to mention somebody.

- You can comment on every page that you see, also when only some members may edit it. On a task or a decision you need the right to edit it. The whole team can read what you write.
- Esc closes the card and keeps what you wrote. It is there again when you select the passage the next time.
- Pages in the archive, in private folders and in folders that Git ignores take no comments.
- A comment never loads a picture from the internet; you see its description.

### Choose a structure

**Comment on a structure** frames the structure at the cursor: a paragraph, a list item, a table, a code block, a heading with its section and so on.

| Key or mouse | What it does |
| --- | --- |
| Click | Chooses this structure |
| Click with Shift, Cmd or Ctrl; drag | Takes everything in between as well |
| Up, Down | Goes to the previous or next structure. With Shift it is added |
| Left, Right | Goes to the structure around it, or to the first one inside |
| Home, End | Goes to the first or last structure of the page |
| Enter, double click | Opens the comment |
| Esc | Leaves without a comment |

Several structures together make one comment.

## Read and answer

- In the text, a coloured line marks what somebody has commented on. Click there to open the thread.
- At the right edge of the page stand two buttons, one with the number of open threads, and **Edit history of this note**. Rest the pointer at this edge, and the comments open beside their passages; click one to read the whole thread. In a pane narrower than 640 pixels only small markers fit there. A click on a marker opens the thread in a card.
- In the sidebar you see all threads of the page in front, with the passage of each. Click the speech bubble in the ribbon. Choose **Unresolved**, **Resolved** or **All**, show only **Mine**, **Agents** or **Detached**, or search. **Show in the note** takes you to the passage. While the sidebar is open, the margin stays closed.

| In a thread | Who can do it |
| --- | --- |
| **Reply**, **Like**, **Dislike**, **Copy comment** | Everybody who sees the page |
| **Edit** | The author of the comment |
| **Delete**, **Delete permanently**, **Restore** | The author of the comment, and admins |
| **Mark as resolved**, **Reopen** | The member who started the thread, and admins |

- A resolved thread leaves the margin. **All** shows it again, and at the end of the margin **Show {count} older resolved threads** brings back what was packed away. Nobody can reply before the thread is open again.
- **Delete** takes the words away and keeps the replies. **Delete permanently** takes the replies too. For 8 seconds **Undo** brings everything back. Later **Restore** stands in the menu of a deleted comment that has replies; for anything else, ask an agent to restore it.
- Orbit Notify shows new comments in threads that concern you, and comments that mention you, under **Discussions**.
- Tasks and decisions have the same kind of discussion in their details. If you are in charge of one, **Resolve discussion** marks the whole discussion as resolved; a newer comment opens it again.

## When the page changes

A comment goes along when its passage is edited or moved and when the page is renamed. Its card says when something has happened:

| The card says | What it means |
| --- | --- |
| **Changed since the comment** | The passage reads differently now. **Show changes** compares it with the text that was commented on |
| **Following ended**, **Detached** | The passage was removed, or its structure was broken. The card keeps the old words. When the text comes back, so does the comment |
| **This passage appears more than once in the document.** | Two places look the same, and Orbit does not guess |

The margin counts the comments without a place: **{count} need attention**. To give a comment the right place, choose **Change range** in its card, select the passage and choose **Use as the new range**. For this you need the right to edit the page.

When a page is deleted or archived, its comments disappear with it. They come back when somebody restores the page.

## What you have not sent yet

- Your words stay on this device, also after a restart. If another member signs in here, they wait for you.
- If the page changed while you were writing, your comment goes to the same passage. If that has changed too, the card asks you to select it again.
- If the page was renamed or moved meanwhile, your comment goes there, and a notice tells you the new name. If the page is gone, nothing is sent.
- If sending fails, your words are back in the card or in the reply box, with the reason. A reply can also wait in the thread with **Retry** and **Edit**.
- If a comment was changed or deleted elsewhere while you were editing it, the first save shows you the newest version. Save again to keep yours.

## Comments by agents

An agent can read the comments of a page, answer them, resolve threads and write new comments. It has the rights of the member on whose device it works. Its comments carry three tags: the tool with its model, `@Agent`, and the member.

To have your comments worked through, write to your agent, for example: “Read the open comments on this page, answer each one and resolve what is done.”

## See who changed a page

**Edit history of this note** at the right edge opens a tab with all changes to the page: who, when and what. A dot on the button means that somebody else has changed the page since you last looked.

| Control | What it does |
| --- | --- |
| **Since last look**, **Last 7 days**, **All** | Chooses the changes in the list |
| The pictures of the members | Compares only what these members changed; other changes in the list turn pale |
| **Body text**, **With properties** | Leaves out changes of the properties, or shows them too |
| **Unified**, **Side by side** | One column or two, when the tab is wide enough |
| **Highlight in the note** | Opens the page and marks the chosen change |

- Click a change to compare the text before and after it. With Shift you choose several, and see them as one.
- Edits of one member in a row are one change while less than 30 minutes lie between them.
- A speech bubble marks a version on which somebody wrote a comment. Above the comparison, **Comments written on this version ({count})** lists them, and **Open the thread** leads to the discussion.
- The history shows what is saved in Git: the newest 300 commits. It says so when there are more. A page above 1 MiB is not compared.

## Commands

| Command | What it does |
| --- | --- |
| **Comment on selected source text** | Comments on the selected text; Cmd+Shift+M, on Windows and Linux Ctrl+Shift+M |
| **Comment on a structure** | Lets you choose a structure; Cmd+Shift+K, on Windows and Linux Ctrl+Shift+K |
| **Comment on active document** | Comments on the whole page |
| **Show comments in the sidebar** | Opens the sidebar with the comments of the page |
| **Show comments in the margin** | Opens the margin beside the page and goes to the comments there. When you are there already, closes it |

## Settings

Where Orbit Sync shares the team's settings, the maintainers choose the first three for everybody.

| Setting | What it does |
| --- | --- |
| **Comments in the margin** | Shows comments beside the text. When it is off, a thread opens in a card at its passage, and the button **Comments ({count})** lists the threads on the Board |
| **Fold comments when not in use** | Keeps the margin closed until you need it |
| **Margin width** | From 220 to 400 pixels |
| **Show resolved threads** | Keeps resolved threads in the margin, for you on this device |
