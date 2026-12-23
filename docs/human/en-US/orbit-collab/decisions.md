---
added: 2026-12-23
---

# Decisions and page reviews

English | [简体中文](../../zh-CN/orbit-collab/decisions.md) · Contract: [decisions](../../../agent/orbit-collab/contract/decisions.md), [reviews](../../../agent/orbit-collab/contract/reviews.md)

> [!CAUTION]
> An agent wrote this guide from the source code. No person has reviewed it yet.

Orbit Decisions keeps a question, its options and the team's votes in the page where you discuss it. A page review works in a similar way: the reviewers of a page approve it or ask for changes.

## Vote

A vote is a card in a page. You also find it on the Board, in the tab **Decisions**, and among your to-dos until you have voted.

1. Click **Vote**.
2. Choose an option. In a single choice the click saves your vote. If you may choose several, Orbit saves them 1.5 seconds after your last click.
3. If no option fits, choose **Other**, write your answer and click **Save answer**. Not every vote allows this.

Everybody sees who chose what. Until voting ends you can choose again, or take your vote back with **Withdraw**. Questions and reasons go into the **Discussion** below the options.

## Start a vote

1. Type `/vote` or `/投票` at the start of a line and press Enter.
2. Write the question, then one option per line.
3. If the vote needs a deadline, choose a day. The vote ends at 23:59 of that day.
4. Click **Start voting**, or press Enter on an empty line below the last option.

The card appears where you typed. For 10 seconds, **Undo** takes back the vote and its card.

All members can vote, each chooses one option or writes another answer, and one vote is enough for a result. To change this, click **More settings…** first:

| Setting | What it does |
| --- | --- |
| **Voting mode** | With **Single choice** the option with the most votes wins. With **Multiple choices** the counts are the result, and there is no winner |
| **Deadline** | A day and a time. Without a deadline, voting goes on until you end it |
| **Quorum** | How many members must vote before there is a result. 0 means no minimum |
| **Eligible voters** | Who can vote. If you choose nobody, everybody can |
| **Allow Other with a written answer** | Turn it off if only your options count |
| **Context** | What the voters should know |
| **Linked task** | The task that this decision is about |
| **Priority** | How urgent it is. Lists show urgent votes first |
| **Permission** | Who can comment: everybody, only the voters, or only you |

**Save as draft** keeps the vote for later. The draft is among your to-dos until you open it and click **Start voting**.

Read the question and the options once more before you start. After that nobody can change them or the voting rules, unless your team uses [decision format 2](#decision-format-2).

Other ways to start:

| From | How |
| --- | --- |
| A list in a page | Select it, right-click and choose **Turn into a vote**. The line directly above becomes the question, and the card takes the place of the list |
| Any page, with all settings at once | Type `/decision` or `/决策` |
| The Board | Click **New decision** in the tab **Decisions**. The card gets a note of its own among the team's records |
| A task or a mention on the Board | Choose **Propose decision** in its menu. The question and the voters come from the task |

You can put a vote into a page that you may not edit, but you cannot turn a list there into a vote. Pages that only maintainers may change take votes only from them. To show a vote in a second page, open its details, click **Copy reference** under **More**, and paste it there.

## How a vote ends

A vote ends by itself at its deadline. To end it earlier, or if it has no deadline, its owner (the member who started it) clicks **Open details** on the card, then **End voting**. This needs at least one vote, and as many as the quorum asks for.

A vote that was cast in time counts, even if the voter was offline and it arrives later. The result can therefore still change after the deadline, until all computers have synced. What somebody changes after the end does not count.

| The card says | What it means |
| --- | --- |
| **Draft** | The owner has not started voting |
| **Voting** | You can vote |
| **Closed**, **Outcome: {label}** | The result |
| **Closed**, **Result: {counts}** | The final counts of a multiple choice |
| **Closed**, **Tied, waiting for {name}** | Several options have the most votes. This member chooses one of them |
| **Closed**, **No votes by the deadline** or **Too few voters by the deadline** | There is no result. Start a new vote |
| **Closed**, **Other leads, waiting for the owner** | **Other** has the most votes, but the written answers differ. The owner clicks **Choose the result** |
| **Conflict** | Two devices changed the vote at the same time. Nobody can vote until its owner or a maintainer opens it, chooses what stays and clicks **Resolve conflicts** |
| **Archived** | You can read the vote, but not change it |

The team's tie-breaker decides a tie. You find the name in the settings of Orbit Identity, under **Team decisions**. If the team has no tie-breaker, the owner of the vote decides. After a deadline this is possible 2 minutes later, because votes from other computers may still arrive. If a vote is tied while it is still running, whoever decides the tie also ends the vote.

## Manage your vote

These steps are in the details of the vote. Maintainers can take them in the votes of other members too.

| Step | Good to know |
| --- | --- |
| **Reopen voting** | Only for a vote that was ended with **End voting**. The result is cleared. The old deadline still applies: once it has passed, nobody can vote |
| **Edit context** | You can add or correct the background, also after the end |
| **Apply to task** | Appears when there is a result and a linked task. You choose the new status of the task and click **Update the task**. A result never changes a task by itself |
| **Archive** | Nobody can vote, comment or change anything, but all of it stays readable. **Unarchive** brings the vote back |
| **Delete** | Click the bin twice. The votes and comments go too. For 10 seconds, **Undo** brings everything back. The card stays in the page until you remove it there |

**Change history** shows every change, every vote and every comment, with its author and time.

If the page with a vote is deleted and no other page shows it, the vote is archived. It comes back with the page. If you choose **Keep** for the vote when you delete the page, it stays open.

## Decision format 2

Every team starts with format 1, which is described above. The tie-breaker can turn on **Decision format 2 (editing and links)** in the settings of Orbit Identity, under **Team decisions**. First, everybody should update Orbit: a member whose build does not know the format cannot vote, comment or change tasks. The list in the settings shows who is missing. The team cannot go back to format 1.

- **Edit** changes a draft or a running vote: the question, the options, the rules, the voters and the deadline. Before you save, you see whose vote becomes void. If the question or the options have changed, the card asks everybody who voted to **Check your vote**: they choose again, or click **Keep my choice**. If somebody else has changed the same field meanwhile, you see their version and first choose **Use the newer version** or **Keep mine**.
- **Add link** connects the vote with tasks, pages and other decisions, for example with **Supersedes a decision…**. A page stays linked when it is renamed. If another page has its old name now, you can link that one too.
- After the deadline the votes are counted for 2 minutes, and the card says **Counting**. If nobody or too few have voted, voting goes on for 3 more days, at most 3 times.
- The tie-breaker decides ties in all votes, also without being a maintainer. If you end a tied vote, voting stops, and the tie waits for the tie-breaker.
- You can reopen every vote that has ended. If its deadline has passed, you give it a new one.

## Review a page

A review tells the team whether somebody has read a page and agrees with it. The property `Reviewer` names the reviewers, and a coloured line at the top of the page shows the state:

| Colour | State | Whose turn it is |
| --- | --- | --- |
| Red | **Pending review** | The reviewers |
| Orange | **Changes requested** | The authors |
| Blue | **Revised** | The reviewers, once more |
| Green | **Approved** | Nobody |

The line only shows the state. Only the answer of a reviewer approves a page: a green line that somebody copied or typed is no approval. If you are not sure, **Review trajectory** on the Board shows the history of the page and who approved it. Leave the line in the page: without it there is no review.

### Ask for a review

Orbit has no button for this. Tell your agent which page it is and who should review it. The agent asks in your name, and Orbit adds the line. Without an agent, enter the reviewers in `Reviewer`, check that `Author` names you, and write this as the first line of the text, with the names of the reviewers. In every language it is this Chinese text, “written by an agent, waits for bob”:

```markdown
> [!danger] Agent 撰写 · 待 bob 审阅
```

### Answer as a reviewer

The page is among your to-dos and on the Board, in the tab **Reviews**. Read it, comment on what is unclear, and click **Approve** or **Request changes**. You do not need the right to edit the page.

One approval is enough, also when a page has several reviewers. If two reviewers give different answers at the same time, the request for changes counts.

### Revise your page

When a reviewer asks for changes, the page is among the to-dos of its authors. Revise it, then click **Mark revised**. The next round begins, and the reviewers find the page among their to-dos again. If `Author` names only an agent, it is the turn of the member who asked for the review.

If a page is deleted before its approval and written again, its review goes on: under the same name, or under another one if the page still has its review line.

### After the approval

- Later edits do not take the approval away. If the page should be read again, choose **Reopen review** in its menu on the Board. Its reviewers and all who may edit it can do this.
- The Board lists approved pages when **Related to me** is off, and only those that changed in the last 30 days.
- A page keeps its approval when it is renamed or moved. The same holds when it was deleted and is put back unchanged. A copy, another page with the old name, and a page that was deleted and written again need a review of their own. If an approved page is changed a little and copied between two syncs, Orbit cannot tell which of the two was read, and both wait for a review.
- A page that waits for its review cannot be [published to GitHub](projects.md#publish-a-page).

## What agents can do

An agent never votes, and it never approves a page or asks for changes. In your name it can start a vote, ask for a review and report a revision. It should end a vote, record a result or decide a tie only when you tell it to.

## Commands

| Command | What it does |
| --- | --- |
| **Start a vote at the cursor** | The same as `/vote`. If a list is selected, it becomes the vote |
| **Insert a new decision** | Opens the form with all settings. The card goes where the cursor is |
| **Browse decisions or open the selected reference** | Lists all decisions: active, closed and archived |

Orbit Decisions has no settings.

## When something does not work

| What you see | What it means |
| --- | --- |
| The card has no **Vote** button | Voting has not started or is over, or you are not one of the voters |
| **The vote changed, so nothing was submitted; review the question and options before voting again.** | The owner changed the vote while you had it open. Read it again, then choose |
| **Not saved yet: {choices}** | Your choice is still only on this computer. Click **Save again** |
| **One vote cannot be read on this device; the result waits for it.** | Update Orbit. If the message stays, tell a maintainer |
| A vote is archived, but nobody archived it | Its page was deleted. Restore the page |
| **Your review was recorded. Orbit will retry updating the banner without replacing your edits.** | Your answer counts, so do not give it again. Orbit changes the line as soon as it can |
| You closed a vote before you saved your text | For 10 seconds, **Undo** brings the text back |
