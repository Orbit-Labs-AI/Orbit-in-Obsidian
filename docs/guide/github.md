# Work with GitHub

English | [简体中文](github.zh-CN.md)

Read a project's GitHub issues and pull requests inside Orbit and connect them to tasks without leaving your notes. Before adding a repository, create a project as described in [Keep a project together](projects.md).

## Connect your account

1. Run **Open GitHub** from the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux). On a phone, open the command palette from the bar at the bottom.
2. If your project has no repository, enter `owner/name` in **GitHub repository** and choose **Add repository**. Select **Connect to GitHub** on the GitHub page. You can also choose **Connect GitHub** in settings without adding a repository first.
3. Paste your personal access token for `github.com` into **GitHub personal access token**. Check the host, then press **Connect to {host}**. In a personal workspace, a valid new token connects the account immediately.
4. If Orbit asks you to confirm the account, check the login before pressing **Connect as @{login}**.

Orbit checks with GitHub who owns the token before saving it in this device's Obsidian keychain. Other plugins in this vault can read that keychain, so never paste the token into a note or into a chat with an agent.

Starting a new sign-in disconnects the previous account. Choosing **Use another account** does not restore the old connection.

Press **Disconnect** to remove the saved token and delete the local copies on this device. **Disconnect** does not revoke the token on GitHub; revoke it in your GitHub settings if needed.

## Find an issue or a pull request

Open the **GitHub** page and use the title switcher at the top to choose a project and one of its repositories. To add another repository, choose **Add repository** from the page’s **More** menu, type `owner/name` (such as `Orchard/Guide`) into the **GitHub repository** field and press **Add repository** below it. A project can list up to 50 repositories; capitalization does not change which repository is matched. Orbit remembers your last selected project on this device.

Choose **Pull requests** or **Issues**, then use **Search title, number, author or label** to narrow the list. Select **Open**, **Closed**, or **Merged** to filter by state. Select the active filter again to show all states. **Closed** includes merged pull requests. Pull requests show their check status (**No checks**, **Unknown**, **Pending**, **Checks passed**, or **Checks failed**).

## Read it, and tie it to a task

Select a row to read the description and discussion. Orbit displays plain text with clickable HTTPS links and loads no external images. Under **More**, choose **Open in browser** to visit GitHub or **Copy link** to copy the address.

Expand **Related tasks**:

- If no task is linked yet, press **Create task**. The new task opens with the title `owner/name#12`, not the title from GitHub, so private titles stay off the board. If an unarchived task is already linked, its title appears here as a link instead.
- Pick an existing task under **Choose task**, then press **Connect an existing task** to link it or **Make task wait for this item** so the task cannot begin until the issue closes or the pull request closes or merges. An item whose state is unknown cannot release a waiting task until Orbit reads its state again.

Before posting an issue, comment or review, Orbit checks links to vault files. If Orbit cannot confirm that a linked file is shared and unchanged, remove the link or check the file before trying again.

## When GitHub doesn't answer

While the **GitHub** tab or an item view is visible, Orbit renews an answer that is more than a minute old. Press **Refresh** to ask GitHub immediately.

Orbit keeps the lists and items you opened recently on this device, so you can still read them offline or after a restart. Very long lists and threads are cut off. If an answer is incomplete, fails or comes from a saved copy, a bar shows its age, **Only part of the result is shown.** or how long GitHub makes you wait, and offers **Retry** where that helps.

If GitHub rejects your token, connect again. An item that can’t be found is private or not open to you; one that was removed is reported as gone. Orbit doesn’t follow redirects to another address. Local copies never enter the vault or shared logs and are cleared when you disconnect or switch accounts.
