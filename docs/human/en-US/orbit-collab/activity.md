---
added: 2026-12-23
---

# Team activity and statistics

English | [简体中文](../../zh-CN/orbit-collab/activity.md) · [Contract](../../../agent/orbit-collab/contract/activity.md)

> [!CAUTION]
> An agent wrote this guide from the source code. No person has reviewed it yet.

**Team activity** shows what the team did in this vault, and how much. Its tab has two views: **Activity** is a list of who changed what, **Statistics** is a board of numbers and charts. News that concerns you alone arrives in your notification inbox instead; see [Notifications](notifications.md).

To open the tab, run the command **Open team activity** or press the megaphone at the top of the notification inbox. **Board** uses the same tab: the two icons at the start of the toolbar switch between them.

## What the team did

Every line says who did what with which page, task or decision, in which folder, and when. A second line shows the change itself: the first new sentence, the text of a comment or the outcome of a vote. After an edit, “+3 −1” are the lines added and removed, and “4 times” says how often it was saved.

- A click opens the page, task, decision or comment. When you point at an edited page, **View changes** appears: it shows every changed line.
- 5 or more pages that somebody created or edited in one folder within 10 minutes share one line, and so do all pages that somebody deleted. A click unfolds them.
- A small robot marks the pages that an agent wrote.

| Control | What it does |
| --- | --- |
| **Since your last visit**, **Today**, **7 days**, **30 days** | The time that the list covers |
| **Members** | Shows only the people you choose. **Include my own** adds what you did yourself, which is hidden at first |
| **Type** | Chooses what is listed. **Moves and renames** are hidden at first |
| **Group by** | **By day**, **By member** or **By folder** |
| **Search titles…** | Searches titles and paths |
| **Refresh** | Reads the list again. While you look at it, it does not change by itself |

The list leaves out changes of properties alone, private, hidden and archived folders, and the pages on which Orbit keeps the members' tasks.

## Since your last visit

Orbit remembers how far you have looked, for your account and so on all your computers. The mark moves forward when you press **Mark all as seen**. It also moves when you close the tab on **Since your last visit** after you had the list in front of you for at least 5 seconds. It never moves back. Before your first visit you see the last 7 days.

After Obsidian has started and the first sync is done, the tab opens by itself behind your note when there is something new. To stop this on a computer, turn off **Show team activity on start** in the settings of Orbit Notify.

## Statistics

Choose 7, 30 or 90 days or **1 year** at the top. **All members** narrows the board to one person, and so does a click on a person in **Member activity** or **Collaboration**. A click on a day in **Activity heatmap**, **Trend**, **Writing sources** or **Daily details** makes the numbers and the keywords show that day alone; a second click ends this.

With **Edit layout** you move widgets, change their size, remove them and add others. **Restore default** brings back the first arrangement. In the menu of a widget, **Show data** turns its chart into a table. Your arrangement belongs to this computer.

| Widget | What it tells you |
| --- | --- |
| **Activity score** | How much the person, or the average member, took part, from 0 to 100, with the points of each part |
| **Words** | The words that members wrote themselves, and what is left of them when the removed words are taken off |
| **Documents** | How many different pages had their text changed, and how many were created |
| **Agent-written** | The words that agents wrote, and on how many pages |
| **Bulk-written** | The words that came in large amounts from outside Obsidian, such as imports and the output of scripts |
| **Comments** | The threads started and the replies, and how many threads were resolved |
| **Decisions** | The decisions started, the votes cast and the decisions closed, added up |
| **Tasks done** | The tasks completed, and how many were created |
| **Notifications** | What reached the members: mentions, assignments, review requests, invitations to vote, replies and verdicts |
| **Commits** | How often changed pages were saved to Git. Orbit Sync does this every few seconds while somebody writes, so it counts saved steps, not pieces of work |
| **Attachments** | The files other than pages that were added |
| **Activity heatmap** | Every day of the past year, in a stronger colour the more happened, with the longest run of active days and the busiest day |
| **Trend** | One number day by day, with a line for each member. For the score, each point covers the 7 days up to that day |
| **Member activity** | The members by score, with its parts and the change from the period before |
| **Collaboration** | Who works with whom: mentions, replies, reviews, assignments, votes and shared pages make a line thicker |
| **Active folders** | The folders in which most was written, split into members, agents and bulk. A click shows the folder in the file explorer |
| **Keywords** | The words that were written on at least 3 different pages. The larger a word, the more pages |
| **Active hours** | The weekdays and hours at which pages were saved |
| **Writing sources** | The words of each day, split into members, agents and bulk |
| **Project overview** | The vault as it is now: version, pages, tasks by status, waiting reviews, open votes and the newest release |
| **How the score works** | The formula of the score with the numbers of this period |
| **Daily details** | Every day in one table. **Copy as CSV** in its menu copies it |

**Commits** and **Attachments** are not on the board at first. **Edit layout** and then **Add widget** offers them.

## The activity score

The score adds up 6 parts. You reach the most points of a part with the weekly amount in the table. A quarter of that amount already gives half of the points, and each day counts only up to a limit. So a little of everything brings more than a lot of one thing.

| Part | Most points | For this much a week | What counts | Most a day |
| --- | ---: | ---: | --- | ---: |
| **Writing** | 30 | 5,000 words | Words you typed or pasted in Obsidian, or changed elsewhere in small steps | 3,000 |
| **Agent** | 10 | 30,000 words | Words that an agent wrote in your commits | 10,000 |
| **Discussion** | 15 | 10 | A comment or reply counts 1, a thread you resolved 0.5, a mention you wrote 0.25 | 8 |
| **Decisions** | 15 | 12 | A vote counts 1; a review or a decision you started 1.5; a decision you closed or a review you asked for 0.5 | 6 |
| **Tasks** | 15 | 8 | A task you completed counts 1, one you created 0.5, one you gave to somebody else 0.25 | 10 |
| **Rhythm** | 15 | 5 days | Days on which you did any of this | — |

An example: 1,250 words on 2 days of a week and nothing else give 15 points for **Writing** and 9 for **Rhythm**, together 24. 20,000 words on 1 day give no more than 30.

The score of the team is the average of its members, also of those who did little. Somebody who joined during the range is measured over their own days. Agent accounts, people outside the member list and members who have not begun yet stand under **Not in the average**.

### What the score does not say

- It says how much somebody took part, not how good, how difficult or how useful the work was.
- It knows this vault only. Meetings, talks, code, reading and thinking leave no trace in it.
- Shortening a text, sorting and moving pages count only for **Rhythm**, however useful they are.
- An agent's words count for the person in whose commits they are.
- It can change later: when a comment, a task or a decision is deleted or archived, also together with its page, its points go.

Read it as a picture of how the work is spread, not as a grade.

## Where the numbers come from

- Every computer counts for itself, from the Git history and the records that it already has. Nothing is sent anywhere.
- Everybody who has the vault can see the numbers of everybody.
- Two computers can show different numbers until both have synced, or when their time zones differ.
- What was counted stays on the computer for up to 400 days: names of pages, numbers and single words, but no sentences. Private folders are never counted.

## When something is missing

| What you miss | Why |
| --- | --- |
| A colleague's edit in your inbox | It arrives when the edit is finished: 1 minute after it was last saved, or 5 minutes when it was not written in Obsidian |
| A mention on a page that somebody is still writing | It arrives after 5 minutes at the latest |
| A new change in the list | Press **Refresh** |
| Your own words in the statistics | The Git address on your computer is not your GitHub noreply address. Such commits count for the vault, but for nobody |
| The newest numbers of the others | Your computer or theirs has not synced yet |
| A word in **Keywords** | It stands on fewer than 3 pages, or came from an agent's page or a large import |
| Old votes and discussions | Orbit has packed them away, and packed records are not counted |
