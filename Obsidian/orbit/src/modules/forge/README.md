# GitHub in a project

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> Written with an agent. Awaiting review by a person.

Run “Open GitHub”, choose a project, then choose a repository or use “Add repository”. Enter its name as `owner/name`, for example `Orchard/Guide`. This gives the project a reading list, not permission to publish. A project can list up to 50 repositories. Capitalization does not change which repository a name refers to.

Settings → GitHub shows the connected account and sign-in method. When you open the GitHub view, Auto tries a saved token, then GitHub CLI and Git on a computer. A phone or tablet uses a token. For GitHub Enterprise, set the HTTPS API address in Advanced and check it in the window before connecting. A different server requires its own token. Orbit asks before using a different team login or adopting a sign-in from the previous version. It leaves the previous key untouched.

Starting a new sign-in ends the previous connection before verification. A successful retry closes the dialog even for the same login. On a connection change or restart, Orbit removes local review requests, pull request news and saved check results from previous connections. A late result cannot overwrite the current account’s data.

A pasted token stays in Obsidian’s keychain on this device, or in memory for the current session without a keychain. Other plugins of this vault can read that keychain. Never put the token in a note or a conversation with an agent. After a temporary failure Orbit retries in 15 seconds, then less frequently, or when the network returns. A rejected token is not retried. “Disconnect” disables automatic sign-in and removes Orbit’s saved token and copies without revoking the token on GitHub. To remove just the copies, use Maintenance.

Search by title, number, author or label, then filter by kind and state. “Closed” includes merged pull requests. Open a row to read its description and thread, copy the link or open GitHub in a browser. Orbit displays external text literally and offers HTTPS links instead of loading images.

“Create task” uses the repository and number as the title so a private title won’t appear on a shared board. If a non-archived task already refers to that item, Orbit opens it. To connect a different task, select it under “Related tasks”. Choose “Make task wait for this item” if the task needs the issue closed or the pull request closed or merged. An unknown item cannot release a task. Open it to check its state again.

## Which answer am I seeing?

Opening or refreshing can ask GitHub. While the page is visible, the kernel checks once a minute whether the answer is at least a minute old. Closing the page stops these checks. REST reads use page validators and include assignees and label colours. Pull request checks, commits, branches, review summaries, change counts and reactions share read-only GraphQL queries in batches of up to 100. An issue reaction count alone cannot tell you whether you reacted. Those queries can cost quota even when no title changed.

A list stops at 500 items. An item shows up to 100 comments and 100 submitted reviews. Orbit marks partial answers and shows the age of a saved copy when a refresh fails. A missing item may be private; only an explicit removal is called gone. A redirect stops the request. A refused token ends the session. Losing access to one item or repository does not close other pages.

Orbit keeps up to 16 lists and 20 item details on this device, with at most 2,000 items and 4,000,000 bytes of reading data in all. After a restart offline, you can read those copies and tasks can use their last known state. Switching accounts or disconnecting removes them. They never go into the vault or the shared log.

## Adding an act

[Sharing checks](sharing.ts) require the file register to confirm every note, attachment, embed and linked file is shared. Orbit checks the sources again when a network slot opens. This also applies to links in issues, comments and pull request reviews. Confirmation cannot override the check.

What changes something on GitHub is declared in [forge-act.ts](../../contracts/forge-act.ts), publishing in [forge-publish.ts](../../contracts/forge-publish.ts). Connection settings, cache clearing, item commenting, reviews, merging, reactions, state actions, pull request files/commits/checks/threads, note publishing, review alerts, link cards, remote-head probes and lazy client start are all live in [forge.ts](../../contracts/forge.ts).

What waits for your review on the project's repositories and what changed on your own pull requests is read by `forge.check-requests` (at most once every five minutes, and by the alarm only while a window is in front and `forge.watch-by-itself` is on). Review requests go to `inbox.waiting` and open through `detail.open`; news of your pull requests goes to `activity.happened` for 14 days, 50 rows at most. Link cards read through the active GitHub sign-in (`card.github-sources`, with 404 gone for ten minutes), and `forge.get-head` answers a single remote branch question on a computer. An act is a `does: "reach"` operation that `once` in [once.ts](once.ts) runs. You write two functions. `look` finds out whether the act has already happened and whether everything is still as the person confirmed it. `send` makes the change. `once` notes on this device what was there before, looks again after a crash or a silence, and never sends while that question is open. [Its cases](../../../test/modules/forge/once.test.ts) show how.

Give `once` the bound `session.lineOf` and use a path beginning with `/`, not a URL. [The line](line.ts) checks the host, login and connection again when the network slot opens. A refused request is distinct from an uncertain outcome: after dispatch, no reply for 20 seconds, a broken response or a server error means the result is unknown. Reads and actions respect the same wait. Pass `true` as the last argument of `get` or `graph` for background work; it leaves 300 requests or 5 searches for the person.

Call an act with the person’s press and a key from `keyOf`. Comments, reviews, merges, new issues, reactions and publishing are `agent: "never"`; a change of state or a review thread requires permission for that action in that repository. The input carries the account, and for reviews and merges the commit and target branch that were on the screen. Let every wait end before the last look, and use GitHub’s commit condition. A failed read after a success doesn’t turn it into an unsent act. Publish several files as one commit.
