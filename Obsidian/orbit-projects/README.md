# Orbit Projects

English | [简体中文](README.zh-CN.md) · [Product guide](../../docs/human/en-US/orbit-collab/projects-and-github.md) · [Agent specifications](../../docs/agent/orbit-collab/README.md)

> **Suite release.** Orbit Projects 0.0.1 ships with Orbit Collab 0.0.9; the 0.1.0 development builds expand it, and 0.1.0-dev.12 redraws its view and adds the functions below. The end-to-end scenario `projects` runs it in real Obsidian against the suite's local stand-in for the GitHub API, not against GitHub itself.

Binds a project folder of the team vault to a GitHub repository, so the vault works like a development tracker. Members see the repository's issues and pull requests in the project's view inside Obsidian, rendered from GitHub's own HTML, review a pull request with their own GitHub account, act on it in one step, learn in Orbit Notify when a pull request waits for their review, and publish a final page from the vault to the repository as a pull request. Working documents and the process stay in the vault.

Orbit Projects is the only suite plugin that talks to GitHub with a member's account. **Nothing it reads from GitHub is written into the vault**: lists, items and review requests live in a store on each device, so a private repository's titles never reach members without access, and no fetch becomes a commit.

- [Requirements and installation](#requirements-and-installation)
- [Binding projects (maintainers)](#binding-projects-maintainers)
- [Connecting GitHub (each member)](#connecting-github-each-member)
- [The projects view](#the-projects-view)
- [An issue or a pull request](#an-issue-or-a-pull-request)
- [Review requests and news in Orbit Notify](#review-requests-and-news-in-orbit-notify)
- [Publishing a page](#publishing-a-page)
- [Commands and keyboard](#commands-and-keyboard)
- [For other plugins and agents](#for-other-plugins-and-agents)
- [Settings and data](#settings-and-data)
- [Development and tests](#development-and-tests)
- [Limitations](#limitations)

## Requirements and installation

- **Obsidian desktop 1.5.0+** (1.11+ keeps a pasted token in Obsidian's secret storage) and the matching [Orbit Identity](../orbit-identity/README.md), which says who the member is (`getActor`) and who maintains the vault (`isAdmin`). Mobile is unsupported. [Orbit Notify](../orbit-notify/README.md) shows review requests and news; [Orbit Board](../orbit-board/README.md) takes the tasks you create from an item.
- A GitHub account per member. Nothing is read or sent until the member connects.
- Build from the repository root with `node Obsidian/orbit-collab-core/build.mjs`, then `bash Obsidian/orbit-projects/install.sh /absolute/path/to/vault`. The installer copies `main.js`, `manifest.json` and `styles.css` into `.obsidian/plugins/orbit-projects/` and enables nothing.
- Obsidian's start does not wait for Orbit Projects: it reads its settings, the bindings and the vault's team files in one go, shows its ribbon button at once and loads the rest when you first use it.

## Binding projects (maintainers)

The bindings are the team's file `Tools/obsidian/projects.json` (any letter case of `Tools`), which Orbit Sync protects on members' devices:

```json
{ "schema": 1,
  "projects": { "orbit": { "name": "Orbit", "folder": "产品与研发/Orbit", "repo": "Orbit-Labs-AI/Orbit" } } }
```

- A project id has 1 to 40 lowercase letters, digits and hyphens; `name` 1 to 60 characters; `folder` a vault folder without a trailing slash, never in `Archive/`, a hidden folder or the collaboration store; `repo` `owner/name`; `docs` (optional) the repository folder for published pages. Without `docs` a page goes where the team's repositories keep pages for people: `docs/human/zh-CN/` when its text is mostly Chinese, `docs/human/en-US/` otherwise. At most 50 projects and 16 KiB. An invalid file binds nothing, says why in the settings tab and raises one `projects.invalid` warning in diagnostics.
- Maintainers add, edit and remove bindings in **Settings → Orbit Projects → Projects**, by right-clicking any vault folder (including folder switcher icons in Orbit Split View) and choosing **Bind GitHub repository…** / **Edit repository binding…**, from the view's **Project actions** menu, or through the agent request `projects.set`. Removing a binding asks first, and saving keeps a binding that another maintainer added while the dialog was open. Bound folders also offer **Open project workspace** in the folder menu. The file is written with sorted ids, so two edits merge key by key.
- On a maintainer's device, renaming or moving a bound folder rewrites its binding. A binding whose folder is missing shows as broken in the settings tab and the view.
- The **GitHub API address** (`https://api.github.com` by default, or a GitHub Enterprise endpoint) is stored only in this device's local storage (`orbit-projects:apiBase`), never in the shared `data.json`, so a synced file cannot redirect another member's token to an untrusted host. A custom host asks for confirmation on the device before any request is sent.

## Connecting GitHub (each member)

By default (`source: "auto"`), Orbit Projects connects with the GitHub credential that matches your identity in the vault (`getActor()`), trying in order within a few seconds:

1. Your token in this device's secret storage (Obsidian 1.11+).
2. The GitHub CLI account that matches `@<actor>` (`gh auth token --hostname github.com --user <actor>`, then the active `gh` login).
3. The Git credential helper, without a prompt (`git credential fill` with `GIT_TERMINAL_PROMPT=0`).

If none matches, or you want a specific method on this computer, **Connect GitHub…** (settings tab, the view or the command) stores your choice on this device for your account (`orbit-projects:device:<actor>`):

- **Automatic (recommended)**: the lookup above.
- **Paste a token**: kept in Obsidian's secret storage for your account on this device (`orbit-projects-github-<login>`), bound to the API address it was pasted for, so it survives a restart. Without secret storage it lasts for the session.
- **Use the GitHub CLI** or **Use the Git credential**: pin this device to `gh` or `git credential fill` (`https://api.github.com` only; Enterprise servers use a pasted token).

A fine-grained token needs **Metadata**, **Issues** and **Pull requests** (read; write to comment, review and use the one-step actions), **Contents** (read; write to publish), and **Checks** and **Commit statuses** (read, for the checks mark).

The Connect dialog marks its buttons busy while they work and shows an account mismatch in a banner. When the GitHub login differs from your vault identity (for example a personal GitHub handle), Orbit Projects asks whether to allow that account on this device and shows both (`TeamHub @actor · GitHub @viewer`) in the view and the settings. Every request sends `User-Agent: Orbit-Projects/0.1.0` and names the cause of a `403` (rate limit, SAML SSO, token scope or resource restriction, no access to the repository). After a short network drop the connection comes back by itself within seconds and you stay shown as connected; an answer that rules the connection out (an invalid token, another account, no credential) waits five minutes unless you retry. Refreshing never checks the account again. No token ever reaches `data.json`, a log, a diagnostics record or an error message.

## The projects view

Open it with the ribbon button **Open Orbit Projects** (a folder icon), the command **Open projects** or a bound folder's **Open project workspace**. Opening it from the ribbon or the command keeps the item you were reading.

- **First row:** the project switcher, the tabs **Pull requests**, **Issues** and **Published** with their counts, the filter, the update state (click it to refresh), the **Project actions** menu (open on GitHub, the project folder, the binding) and **New pull request** or **New issue**.
- **Second row:** **Related to me** or **Everyone**, **Open**, **Closed** or **All**, the state of the default branch's checks, the project folder and, only when your GitHub login differs from your vault identity, both accounts.
- **Related to me** keeps the items you wrote, are assigned to or are asked to review, and the pull requests you reviewed as far as this device knows, so a row stays after you approve it.
- **Fast from the device.** A project opens with the list this device stored last and updates it in the background; with nothing stored, placeholders show until the first page arrives, and later pages fill in as they come. Pull request rows show their review chip and checks mark, which follow CI.
- **Up to date while you look.** While the view is visible it checks its list every minute, when you return to the window and when the network comes back; it sends nothing while hidden. A refresh keeps the rows on screen with a thin progress line. Times such as "5 minutes ago" update by themselves.
- **Failures and limits.** A failed refresh shows the reason with **Retry** above the rows you had; without rows it offers **Retry** and **Connect GitHub…**. Offline or near GitHub's request limit, background updates pause and a banner says so, while the stored list stays and your own actions still go out.
- **Published** lists the project's published pages: from their publication records in the team store, and a page published before 0.1.0 that has no record from its `orbit_published` property. Each row says whether the page is in step or changed since publishing (with **Publish to the repository…** on the row), and whether the pull request is still open.

## An issue or a pull request

An item opens in the same view. Its title and state show at once; its description, conversation, reviews and checks load together, and a pull request's files load when you open them, in a diff view.

- **What is shown.** GitHub's own HTML, reduced to text elements (paragraphs, headings, lists, disabled task boxes, code, quotes, tables, emphasis, `details`). Links open in the browser; images become links with their alt text; nothing else from GitHub is kept, and Obsidian's Markdown renderer is never used for GitHub text, so no vault embed, plugin code block or remote image can run from it.
- **The side panel** shows the state, reviewers, assignees, labels, branch and changes, the Board tasks that refer to the item and the notes of the project folder that link to it.
- **Comment, Approve and Request changes.** Every post asks once: "Post to GitHub as @login?". Once confirmed it shows at once as pending; if GitHub refuses it, it stays with **Retry** and **Edit**. An unsent draft is kept per item on this device. There is no merge button.
- **One-step actions** in the item's menu: **Assign to me**, **Request review**, **Mark ready for review**, **Close** or **Reopen**, **Add label** and **Remove label**. Each asks before it is sent; afterwards the item and its list are fetched from GitHub again, as after your comment or review.
- **Create a task** files a Board task titled `Review owner/repo#12` (or `Follow up owner/repo#12` for an issue) with a live card link to the item in its description. The GitHub title is never copied into the vault, and an item that already has a task does not get a second one.
- **Checks** of a pull request refresh every 30 seconds while they run and the item is visible.

## Review requests and news in Orbit Notify

- **Review requests.** Pull requests of the bound repositories that ask you for a review appear among Orbit Notify's to-dos under **Reviews**, with a "Review requested" chip and **Open item**, even while the projects view is closed. Orbit Projects asks GitHub at most every five minutes while Obsidian is in front, when you connect and when you run **Refresh projects**. The rows stay on this device, are hidden while you are disconnected and offer no snooze.
- **News of your pull requests.** When your pull request is approved, gets a change request, fails its checks or is merged, a "Pull request" row appears in Orbit Notify's activity. It is kept on this device only (at most 50 rows, for 14 days).

## Publishing a page

**Publish to the repository…** (command, or the file menu of a page inside a bound folder). The dialog opens at once and loads your open pull requests inside it; a failed load shows **Retry**. One page publishes once at a time.

1. Refused while the page has `status: review`, lies outside a bound folder, or you are not connected; and, while the team enforces the folder owners' rules (Orbit Identity), when you may not edit the page or Identity's answer is incomplete, because only the members who may edit a page publish it. That refusal names who is in charge. A refused page sends nothing to GitHub.
2. The dialog shows the repository and the target path, editable: `docs/human/zh-CN/<file name>.md` for a page whose text is mostly Chinese and `docs/human/en-US/<file name>.md` otherwise, or `<docs>/<file name>.md` when the binding names a folder. It offers a new branch `docs/<name>-<YYYYMMDD>` (then `-2`, `-3`) or one of your open pull requests whose branch starts with `docs/`, so the pages of two languages go into one pull request. Publishing a page again starts from its last publication: the same path and, while it is still open, the same pull request.
3. It lists what is removed: the suite's own front matter keys; `%%…%%` comments, also one left open to the end of the page or one around a code block; `"card"`/`"nocard"` link titles together with a card's width (`[text|480](url "card")` becomes `[text](url)`; other links keep their text); reference link definitions, HTML images and HTML links that point into the vault; `obsidian://` and `file://` links. Wiki links and relative links to vault pages become their text; embeds become a line "(attachment: name)" and are not published.
4. Publishing creates the branch from the default branch when new, puts the file, opens the pull request when new, and records the publication in the team store (`Collaboration/records/publications/`: the page, the repository path, the pull request and a hash of the published text); the page itself is not written. A page that still carries `orbit_published` from an earlier build loses that property when it is published again, and only then. The dialog shows the current step. Nothing is deleted or merged; a failure names the step and the branch. A page published before 0.1.0-dev.12 that holds one of the newly removed constructs shows as changed since publishing until it is published again.

## Commands and keyboard

Commands: **Open projects**, **Refresh projects**, **Connect GitHub…**, **Bind GitHub repository…** (maintainers, on a folder), **Clear the GitHub cache** and **Publish to the repository…**.

In a list the arrow keys, Home and End move between rows, Enter opens a row, `/` goes to the filter and `r` refreshes. In an item, Escape or Alt+← returns to the list.

## For other plugins and agents

`app.plugins.plugins["orbit-projects"].api` (`version: 1`):

- `projects()`, `projectOf(path)`, `connected()`.
- `open({ project?, repo?, number? })` shows the view; without `number` an open item stays, `number: null` closes it.
- `lookup(url)` (the card of a GitHub address from this device's store, never a request) and `fetchCard(url)` (from the store while the card is younger than an hour, else one authenticated request while connected). Orbit Cards uses both, so only this plugin holds a token. The addresses are an issue, a pull request or one of its sub-pages such as `/pull/12/files`, a repository and a commit (a full or short SHA). The cards: `{ repo, number, kind: "issue" | "pull", title, state, draft, updated }`, `{ repo, kind: "repo", title, text, stars, language }` and `{ repo, kind: "commit", sha, title, author, updated }`. After a restart, a card fetched within the last hour comes from this device without asking GitHub, so it can show a slightly older state for up to an hour until you refresh it.
- `remoteHead({ repo, branch })`: the newest commit of a branch, from one conditional request, for Orbit Sync's team setting **Ask GitHub before each check** ([Orbit Sync](../orbit-sync/README.md)).
- The workspace event `orbit-projects:changed` carries `{ reason, keys }` (`connection`, `lists`, `items`, `cards`, `inbox`, `status`, `bindings`, `settings`, `identity`, `published`, `repos`, `links`).
- Orbit Projects provides Orbit Notify's rows through `orbit-projects:reviews` and `orbit-projects:news`.

Agent requests: `projects.list`, `projects.set` (`{ projects }`, maintainers) and `projects.status` (connection source, login, the store's account, its offline and rate state, counts per project; never the token). Publishing, commenting, reviewing and the one-step actions are not offered to agents. The [suite contract](../orbit-collab-core/CONTRACT.md#orbit-projects-in-the-suite) has the details.

## Settings and data

- `data.json` holds safe defaults only (`{ source, openIn, lastProject }`). The API address, your connection choice, an approved account mismatch and the project the view showed last stay in this device's local storage, so members' devices never overwrite each other's choices. TeamHub's `sync.json` entry is `"orbit-projects": { "policy": "shared", "local": ["source", "openIn", "lastProject"] }`.
- **This device's GitHub store** is in `.obsidian/plugins/orbit-projects/snapshots/`: one file per bound repository, one for cards and one for review requests, per account and device, Git-ignored with the plugin folder. It holds slim rows only (at most 2,000 items, 20 opened items and 2,000 cards); a file diff over 200 KB is not kept. Another GitHub account on the same device does not see what was stored for the previous one.
- The `cache.json` of earlier builds is read once on each device after the first verified connection and then left as it was. **Clear the GitHub cache** removes it together with the store.
- Local storage also keeps the news of your pull requests, the state of the bound repositories and the unsent drafts of comments and reviews.
- GitHub's answers arrive compressed, and lists are asked with their ETags, so an unchanged list costs no rate limit.
- Diagnostics: warnings such as `projects.invalid`, `projects.fetch-failed` and `projects.post-failed`, with the error code only; never a token, a title or a body.

## Development and tests

Orbit Projects is developed on the `orbit-collab` branch and released with Orbit in Obsidian Team, following the suite's [development conventions](../orbit-collab-core/docs/development.md). Its sources are in `src/` (the data layer in `src/data/`), which `node Obsidian/orbit-collab-core/build.mjs` bundles into `main.js`. Node.js 22.19 or newer runs the checks:

```sh
cd Obsidian/orbit-projects
npm run check
npm test
```

`npm run check` checks the syntax of every source file and of the installer. `npm test` runs the Node tests on stand-ins for GitHub and Obsidian: the data layer, the sanitizer's attacks replayed from real parse trees, the connection, publishing, the shell (ribbon, start, Notify providers, one-step actions, the repository state) and the views. The e2e scenario `projects` checks the plugin in real Obsidian against the suite's GitHub stand-in ([testing guide](../orbit-collab-core/docs/testing.md)).

## Limitations

- There is no merge button, and the one-step actions cover only the actions above.
- Review requests and news are found only on a device where Orbit Projects is connected, and only while Obsidian runs.
- A GitHub card can show a state up to an hour old after a restart, until it is refreshed.
- Mobile Obsidian is unsupported.
