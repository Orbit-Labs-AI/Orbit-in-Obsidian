# GitHub in a project

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> Written with an agent. Awaiting review by a person.

Run **Open GitHub**, choose a project, then choose a repository or use **Add repository**. Enter its name as `owner/name`, for example `Orchard/Guide`. This gives the project a reading list, not permission to publish. A project can list up to 50 repositories. Capitalization does not change which repository a name refers to.

Enter a personal access token for github.com in the window. Orbit asks GitHub who owns it before saving it in Obsidian’s keychain on this device. Other plugins of this vault can read that keychain. **Disconnect** removes the saved token and forgets the copies. It does not revoke the token on GitHub. Never put it in a note or a conversation with an agent.

Search by title, number, author or label, then filter by kind and state. **Closed** includes merged pull requests. Open a row to read its description and thread, copy the link or open GitHub in a browser. Orbit displays external text literally and offers HTTPS links instead of loading images.

**Create task** uses the repository and number as the title so a private title won’t appear on a shared board. If a task already refers to that item, Orbit opens it. To connect a different task, select it under **Related tasks**. Choose **Make task wait for this item** if the task needs the issue closed or the pull request closed or merged. An unknown item cannot release a task. Open it to check its state again.

## Which answer am I seeing?

Opening or refreshing can ask GitHub. While the page is visible, the kernel checks once a minute whether the answer is at least a minute old. Closing the page stops these checks. REST reads use page validators; pull request checks come from separate read-only GraphQL queries in batches of up to 100. Those queries can cost quota even when no title changed.

A list stops at 500 items. An item shows up to 100 comments and 100 reviews. Orbit marks partial answers and shows the age of a saved copy when a refresh fails. A missing item may be private; only an explicit removal is called gone. A redirect stops the request. A refused token ends the session. The client holds up to 16 answers and 4,000,000 serialized characters in memory. Closing Orbit discards them.

## Before adding writes

The [contract](../../contracts/forge.ts) and [feature list](features.ts) keep GitHub writes out of the reader. Add each future action as a separate `does: "reach"` operation. Use `agent: "never"` for commenting, review verdicts, merging and publishing. Pass the person’s press and a stable request key. The kernel records the attempt and its answer; use `became` to distinguish never sent, done and uncertain. Do not create a second queue or receipt log.

Bind confirmation to the person, account revision, host, repository, number and intended change. For review and merge, include the head commit and target branch. Check them and the open state again immediately before sending, after every wait. Use GitHub’s commit precondition. If anything changed, cancel. A lost reply needs reconciliation against GitHub before retrying; a failed refresh must not turn a completed action into an unsent one. Publish several files as one conditional commit, never by overwriting completed files on retry.
