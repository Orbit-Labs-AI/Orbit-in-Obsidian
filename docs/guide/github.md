# Work with GitHub

English | [简体中文](github.zh-CN.md)

Read a project's GitHub issues and pull requests inside Orbit and connect them to tasks without leaving your notes. Before adding a repository, create a project as described in [Keep a project together](projects.md).

## Connect your account

Run **Open GitHub** from the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux). On a phone, open the command palette from the bar at the bottom. Open the connect window with **Connect to GitHub** on the GitHub page (or **Connect GitHub** in settings). Paste your personal access token for `github.com` into **GitHub personal access token**, press **Connect to {host}** (it names the host, here `github.com`) and confirm on this device. When Orbit shows the verified account, check it and press **Connect as @{login}**.

Orbit checks with GitHub who owns the token before saving it in this device's Obsidian keychain. Other plugins in this vault can read that keychain, so never paste the token into a note or into a chat with an agent.

Starting a new sign-in disconnects the previous account before you confirm the new one. Choosing **Use another account** does not restore the old connection. If a retry succeeds, the window closes even when the login is the same.

Press **Disconnect** to remove the saved token and delete the local copies on this device. **Disconnect** does not revoke the token on GitHub; revoke it in your GitHub settings if needed.

## Find an issue or a pull request

Open the **GitHub** page and use the title switcher at the top to choose a project and one of its repositories. To add one, choose **Add repository** from the page’s **More** menu, type `owner/name` (such as `Orchard/Guide`) into the **GitHub repository** field and press **Add repository** below it. A project can list up to 50 repositories; capitalization does not change which repository is matched. Orbit remembers your last selected project on this device.

Choose **Pull requests** or **Issues**, then use **Search title, number, author or label** to narrow the list. Select **Open**, **Closed**, or **Merged** to filter by state. Select the active filter again to show all states. **Closed** includes merged pull requests. Pull requests show their check status (**No checks**, **Unknown**, **Pending**, **Checks passed**, or **Checks failed**).

## Read it, and tie it to a task

Select a row to open **Description and thread** in its own detail view. Orbit renders external text literally and offers clickable HTTPS links without loading external images. Use **Open in browser** to visit GitHub, or **Copy link** to copy the address.

Under **Related tasks**:

- If an unarchived task is already linked, its title appears as a link — click it to open that task (there is no **Create task** button while one is linked). When none is linked yet, press **Create task** to create and open a task titled `owner/name#12`; the GitHub title is not used as the task title, so private titles stay off the board.
- Pick an existing task under **Choose task**, then press **Connect an existing task** to link it or **Make task wait for this item** so the task cannot begin until the issue closes or the pull request closes or merges. An item whose state is unknown cannot release a waiting task until Orbit reads its state again.

Before posting an issue, comment or review, Orbit checks links to vault files. If Orbit cannot confirm that a linked file is shared and unchanged, remove the link or check the file before trying again.

## When GitHub doesn't answer

While the **GitHub** tab or an item view is visible, Orbit checks once a minute whether the shown answer is at least a minute old; closing the view stops those checks. Press **Refresh** to ask GitHub immediately.

Orbit keeps up to 16 lists and 20 item details on this device (at most 2,000 items and 4,000,000 bytes in total) so you can still read them offline or after a restart. Lists hold at most 500 items, and an item thread holds up to 100 comments and 100 submitted reviews. When an answer is incomplete, fails, or comes from a saved copy, a bar shows its age (or **Device copy, age unknown** after a clock rollback), **Only part of the result is shown.** when truncated, a rate-limit wait time, and **Retry** where retrying helps.

If GitHub rejects your token, the session ends until you reconnect. Redirects stop the request rather than following another address, and a missing item is either private or inaccessible (an explicitly removed item is reported as gone). Local copies never enter the vault or shared logs and are cleared when you disconnect or switch accounts.
