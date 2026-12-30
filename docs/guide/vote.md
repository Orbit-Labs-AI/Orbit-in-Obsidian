# Decide together

English | [简体中文](vote.zh-CN.md)

In a team workspace, a decision can run as a vote before settling on an outcome. This page covers only what a team adds; for creating questions, options, reasons, review dates, waiting tasks, archiving, and deleting, see [Settle a question](decide.md).

## Start a vote

A decision waits as a **Draft** until its owner, or the owner’s agent, starts the vote. Review the question and its options, then press **Start the vote**. A vote requires at least two options, and any deadline you set must lie in the future.

Before starting, edit the rule sentences inside **Votes**:

- **Voters** defaults to **Everyone**, or picks specific members.
- **Minimum voters** sets the quorum in voters (at least 1 person, never more than the chosen voters).
- **How to answer** chooses **with one answer each** or **with several answers each**.
- **What it takes** picks **the most votes win** or **it takes more than half of the votes** (single-choice only).
- **Answers in one’s own words** lets voters write another answer. The **Tie-breaker** chosen for this decision takes precedence. If no one is chosen, a new decision uses the team default, or its owner if the default is blank.

In **Team**, a maintainer can expand **Advanced settings** and set the default under **Team conventions**. Enter the exact ID of a confirmed, active member, not a display name or an old login. Clear the field to return to the owner. Changing the default does not change existing drafts or votes. If the default tie-breaker can no longer be verified, the owner decides instead.

While **Voting**, the owner can move or clear the deadline; closing early with **End the vote** works only after quorum is met and at least one ballot is cast. Press **Decide again** on a concluded, tied, or unanswered vote to reopen it for three days.

## Vote, change it, take it back

While the decision is **Voting**, eligible voters press an option to cast their own ballot right away; agents cannot vote. If **Answers in one’s own words** is allowed, choose **Something else**, write 1 to 200 characters, and press **Vote**. Where several answers are allowed, each press adds or removes that answer immediately.

Press your chosen option again, or choose **Withdraw the vote**, to take your ballot back. A notice offers **Undo**, which casts what stood before because ballots stay in history. In the inbox you can vote directly only when a short list of options allows one choice and no write-in answer. If only one answer is visible, open **More** on that row for the others. For other votes, open the full ballot (see [See what waits for you](waiting.md)).

Only a ballot written by the voter counts. Different voters never overwrite one another, and a ballot cast before the deadline counts whenever it arrives. After the deadline passes, Orbit keeps a two-minute **Counting** window for ballots in flight; changing a ballot after the deadline leaves the earlier vote in force and notes the late change. While any record cannot be read on this device, the state shows **Waiting for complete records** and no result appears.

## How a vote ends

Once the two-minute **Counting** window closes, Orbit tallies every valid ballot on each device to reach the same result. When a vote ends, everyone who could vote is told once.

- If nobody votes or too few people meet **Minimum voters**, the vote extends by three days automatically, up to three times. After that, the state becomes **No answer has won** for the owner to decide.
- If a single-choice vote wins with enough ballots (and more than half when required), the decision settles. The owner can open **More** and choose **Add the reason**. The owner or the owner’s agent can press **Carry it out** to start, cancel, assign, or create related tasks together. Undoing **Carry it out** can undo that action’s task changes. It doesn’t withdraw votes or erase the result they produced.
- A multiple-choice vote, a single-choice vote that lacks the required majority, or a winning write-in with different wording produces no automatic winner; the owner decides after seeing the tally.
- For a single-choice vote, a tie at the top makes the state **Tie**. The **Tie-breaker** picks among the tied options and may choose even without more than half. A timely ballot that arrives later can change the result.

## When the question is changed

While **Voting**, the owner can open **Change the question or options** inside **Votes**. When votes already exist, Orbit asks you to pick one option before **Save** is enabled and shows how many voters each choice affects:

- **Only a correction** keeps existing votes valid; it is disabled if you add or remove options.
- **A new question** asks every voter to vote again and keeps earlier votes in history. Affected voters see a warning naming their previous answer, and any click on outdated wording is refused until they read the new text.

## Know who may change it

A maintainer can manage or archive a decision under their own name. This does not let them cast another person’s ballot or act for the designated tie-breaker. A standalone vote block that you own can be inserted into a restricted note without changing its other text. This exception does not apply to locked notes or protected paths.

The owner manages the decision, starts or ends the vote, reopens it, corrects wording, and carries out the outcome. Each voter alone writes their own ballot and their own **Objections**. After an outcome exists, choose **Raise an objection** or **Change my objection** and enter your reason. To withdraw it, open **Objections** and press **Take it back** beside your own entry. If the outcome changes, earlier objections stay in history.

Only a person can vote, end a vote, decide, reopen, raise an objection, or mark a correction that keeps existing votes. The owner’s agent can start the vote, correct the wording while no ballot has been cast, ask the question anew, and carry out an outcome the ballots decided; while people vote, it may otherwise only add points, background, priority, and relations. Undo and choosing between two versions follow the same rules: a ballot is only ever appended. To reconsider a settled result, the owner uses **Decide again**.
