---
added: 2026-12-23
---

# Projects and GitHub

English | [简体中文](../../zh-CN/orbit-collab/projects.md) · [Contract](../../../agent/orbit-collab/contract/projects.md)

> [!CAUTION]
> An agent wrote this guide from the source code. No person has reviewed it yet.

Orbit Projects shows the issues and pull requests of a GitHub repository beside the notes of its project folder. You read, answer and review them with your own GitHub account, and you publish finished pages as pull requests.

## Connect your account

Click **Open Orbit Projects** in the ribbon. If the GitHub CLI or Git is signed in to GitHub on this computer, the view connects by itself. Otherwise choose **Connect GitHub…**:

| Choice | When |
| --- | --- |
| **Use synced GitHub identity (recommended)** | Takes the first that works: a saved token, the GitHub CLI, Git |
| **Use the GitHub CLI** | After `gh auth login` in a terminal |
| **Use the Git credential** | When Git syncs with github.com over HTTPS |
| **Paste a token** | When you use neither, and always for GitHub Enterprise. The dialog names the rights that the token needs |

- Connect with the account that you have in the vault. If you use another one for the project's repository, connect with it and choose **Use @{viewer} on this device anyway (cross-account)**. The toolbar then shows both names.
- A pasted token lies in Obsidian's secret storage on this device; a token of the GitHub CLI or of Git is not saved. Neither reaches the team.
- For GitHub Enterprise, enter the server under **GitHub API address** in the settings, confirm it and paste a token.
- **Disconnect** in the settings deletes the pasted token. After that the view no longer connects by itself.
- If the view says that Orbit Identity cannot tell who you are, **Open Identity status** shows what is missing.

## Find an issue or a pull request

The first row of the toolbar has the project, the tabs **Pull requests**, **Issues** and **Published**, and the filter. In the second row you choose **Related to me** or **Everyone**, and **Open**, **Closed** or **All**. There you also see whether the checks of the default branch have passed. A right-click on a project folder and **Open project workspace** lead here too.

- **Related to me** shows what you opened, what is assigned to you, what waits for your review and, as far as this device knows, what you reviewed.
- The filter looks at the number, title, author and labels. An item must contain every word you type.
- A list holds the newest 500 items. If there are more, the tab counts **500+**, and a line above the list links to the rest on GitHub.
- **New pull request** and **New issue** open GitHub in your browser.

| Key | In a list | In an item |
| --- | --- | --- |
| Arrow keys, `j`, `k` | Next or previous row | |
| Enter | Opens the item | |
| `/` | Goes to the filter | |
| `1`, `2`, `3` | Chooses a tab | |
| `m` | Changes between your items and everyone's | |
| `r` | Refreshes | Refreshes |
| `c` | | Goes to the reply |
| `x` | | Opens GitHub |
| Esc, or Alt with the left arrow | | Goes back to the list |

## Read an item

An item shows its description and the conversation. A pull request also has **Checks**, **Files** and **Commits**; comments on single lines stand below the files. To comment on a line yourself, open GitHub.

Beside it you see the state, the reviewers, the labels and the branch. **Tasks** lists the Board tasks whose title names the item, **Notes** the pages of the project folder that link to it.

Images from GitHub appear as links. Nothing you read here is written into the vault.

## Answer, review and merge

Write below the conversation and choose **Comment**. On an open pull request of somebody else, **Review** also offers **Approve** and **Request changes**. Your text or verdict goes out only after you have confirmed **Post to GitHub as @{login}?**.

- What you have not sent stays as a draft on this device.
- If GitHub refuses a post, it stays in the conversation with the reason. **Retry** sends it again, **Edit** puts the text back into the editor.
- If the connection breaks while a post is on its way, choose **Retry**. Orbit Projects first looks whether GitHub has it, so nothing appears twice.
- **Approve**, **Request changes** and **Merge pull request** count for the version you see. If somebody has pushed meanwhile, nothing is sent: refresh, read the changes and decide again.

**More actions** has the rest:

| Action | Good to know |
| --- | --- |
| **Assign to me**, **Mark ready for review**, **Add label**, **Remove label**, closing and reopening | You confirm each one |
| **Request review** | Up to 15 GitHub logins. If GitHub does not know one, nobody is asked |
| **Merge pull request** | You choose the method. GitHub decides whether it may be merged; the dialog gives the usual reasons for a refusal |

A click on a reaction counts at once, and so does **Resolve** or **Reopen** at a comment on a line. A second click takes it back.

## Tasks and notifications

- **Create a task** makes a Board task such as “Review acme/app#12”, with a card of the item. If a task names the item already, no second one is made.
- Requests for your review appear among the to-dos of Orbit Notify, also while the view is closed.
- The activity in Orbit Notify tells you that a pull request of yours was approved, needs changes, failed its checks or was merged, once this device has read it.

## Publish a page

1. Open a page of the project folder and run **Publish to the repository…**, or right-click the page.
2. Check the path. Keep **New branch and pull request**, or choose an open pull request that you made here, for example to put both languages of a page into one. If the dialog says that it cannot tell whether the page was published before under another name, look for the earlier path and pull request on GitHub first.
3. Read what will be left out, and choose **Publish**.

| In your page | On GitHub |
| --- | --- |
| The team's properties, such as the author, the status and the tags, and properties that link into the vault | Left out |
| Comments, and the line that shows the review | Left out |
| Links to notes | Their text |
| Embedded files and images of the vault | Only the name, as `(attachment: name)`. Add the file yourself |
| Links to the web, and code | Unchanged |

Your page stays as it is. You can publish it when you may edit it and it does not wait for a review.

If publishing stops, the dialog names the step and the branch. Choose **Publish** again, and it goes on from there, without a second pull request. If it asks whether to start a new publication, look at the branch on GitHub first. Orbit Projects never deletes a branch or a pull request.

The tab **Published** lists the published pages of the project: **In step**, or **Changed since publishing** when you have edited the page since. **Pull request open** means that it is neither merged nor closed yet.

## Bind a folder to a repository

Only maintainers can do this. Right-click the folder and choose **Bind GitHub repository…**, or **Edit repository binding…** if it is bound already.

| Field | What to enter |
| --- | --- |
| **Vault folder** | The folder of the project. Folders below it belong to it unless they have a binding of their own |
| **GitHub repository** | `owner/name`, or the address of the repository |
| **Name** | What the view shows |
| **Project ID** | Lowercase letters, digits and hyphens |
| **Published docs folder (optional)** | Where published pages go. Without it, Chinese pages go to `docs/human/zh-CN/` and others to `docs/human/en-US/` |

- The binding reaches all members with the next sync. It gives nobody access to the repository: everybody sees what their own account may see.
- If `Tools/workspace.json` lists the repositories of your organization, the dialog suggests folders with the same name.
- When you rename or move the folder, the binding follows. When another member does it, the view says that the folder does not exist, and you correct the binding.
- **Remove binding** leaves the folder, its notes and the repository as they are.

Agents can read the bindings, and a maintainer's agent can change them. Agents cannot post, review, merge or publish here.

## When GitHub does not answer

- Without a connection you go on reading what this device has saved. The view says so and refreshes by itself once GitHub answers. **Retry** asks at once.
- GitHub allows a limited number of requests in an hour. When few are left, the view stops refreshing by itself, but what you open still loads. When none is left, the view says when it goes on.
- If a part cannot be loaded, the rest stays, and **Retry** stands beside it.

## Commands

| Command | What it does |
| --- | --- |
| **Open projects** | Opens the view. An item that was open stays open |
| **Refresh projects** | Reads the view and the requests for your review again |
| **Connect GitHub…** | Opens the dialog for your account |
| **Bind GitHub repository…** | Binds a folder; for maintainers |
| **Clear the GitHub cache** | Deletes the lists, items and cards saved on this device. Drafts stay |
| **Publish to the repository…** | Publishes the page in front; in bound folders |

## Settings

| Setting | What it does |
| --- | --- |
| **GitHub connection** | Shows your account and how it is connected; connects and disconnects |
| **GitHub API address** | The server, on this device only. Another address ends the connection |
| **Open the projects view in** | **A tab** or **The right sidebar** |
| **Clear the GitHub cache** | The same as the command |
| **Projects** | The bound folders. Maintainers add, change and remove them here |
