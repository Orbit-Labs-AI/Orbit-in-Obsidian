# Orbit Projects

English | [简体中文](README.zh-CN.md) · [Product guide](../../docs/human/en-US/orbit-collab/projects-and-github.md) · [Agent specifications](../../docs/agent/orbit-collab/README.md)

> **Suite release.** Orbit Projects 0.0.1 ships with Orbit Collab 0.0.9 (expanded in the 0.1.0-dev.9 development builds toward 0.1.0). The end-to-end scenario `projects` runs it in real Obsidian against the suite's local stand-in for the GitHub API, not against GitHub itself.

Binds a project folder of the team vault to a GitHub repository, so the vault works like a development tracker. Members see the repository's issues and pull requests in the project's view inside Obsidian, rendered from GitHub's own HTML, review a pull request with their own GitHub account, and publish a final page from the vault to the repository as a pull request. Working documents and the process stay in the vault.

Orbit Projects is the only suite plugin that talks to GitHub. **Nothing it reads from GitHub is written into the vault**: lists and items live in a cache on each device, so a private repository's titles never reach members without access, and no fetch becomes a commit.

## Requirements and installation

- **Obsidian desktop 1.5.0+** (1.11+ keeps a pasted token in Obsidian's secret storage) and the matching [Orbit Identity](../orbit-identity/README.md), which says who the member is (`getActor`) and who maintains the vault (`isAdmin`). Mobile is unsupported.
- A GitHub account per member. Nothing is read or sent until the member connects.
- Build from the repository root with `node Obsidian/orbit-collab-core/build.mjs`, then `bash Obsidian/orbit-projects/install.sh /absolute/path/to/vault`. The installer copies `main.js`, `manifest.json` and `styles.css` into `.obsidian/plugins/orbit-projects/` and enables nothing.

## Binding projects (maintainers)

The bindings are the team's file `Tools/obsidian/projects.json` (any letter case of `Tools`), which Orbit Sync protects on members' devices:

```json
{ "schema": 1,
  "projects": { "orbit": { "name": "Orbit", "folder": "产品与研发/Orbit", "repo": "Orbit-Labs-AI/Orbit" } } }
```

- A project id has 1 to 40 lowercase letters, digits and hyphens; `name` 1 to 60 characters; `folder` a vault folder without a trailing slash, never in `Archive/`, a hidden folder or the collaboration store; `repo` `owner/name`; `docs` (optional) the repository folder for published pages. Without `docs` a page goes where the team's repositories keep pages for people: `docs/human/zh-CN/` when its text is mostly Chinese, `docs/human/en-US/` otherwise. At most 50 projects and 16 KiB. An invalid file binds nothing, says why in the settings tab and raises one `projects.invalid` warning in diagnostics.
- Maintainers add, edit and remove bindings in **Settings → Orbit Projects → Projects**, by right-clicking any vault folder (including folder switcher icons in Orbit Split View) and choosing **Bind GitHub repository…** / **Edit repository binding…**, or through the agent request `projects.set`. Bound folders also offer **Open project workspace** in the folder menu. The file is written with sorted ids, so two edits merge key by key.
- On a maintainer's device, renaming or moving a bound folder rewrites its binding. A binding whose folder is missing shows as broken in the settings tab and the view.
- The **GitHub API address** (`https://api.github.com` by default, or a GitHub Enterprise endpoint) is stored strictly in **device-local storage** (`orbit-projects:apiBase`), never in shared `data.json`, so a synced file cannot redirect another member's token to an untrusted host. A custom host requires explicit local confirmation (`confirmApiHost`) before any request is sent.

## Connecting GitHub (each member)

By default (`source: "auto"`), Orbit Projects connects automatically using the GitHub credential that matches your Git-synced TeamHub identity (`getActor()`), probing in order within a bounded 3-second timeout:

1. Per-actor secret storage on this device (`orbit-projects-github:<actor>`, Obsidian 1.11+).
2. GitHub CLI account matching `@<actor>` (`gh auth token --hostname github.com --user <actor>`, falling back to the active `gh` login).
3. Non-interactive Git credential helper (`git credential fill` with `GIT_TERMINAL_PROMPT=0`).

If automatic resolution finds no matching token or you want a specific method on this computer, **Connect GitHub…** (settings tab, the view, or the command) stores a **per-actor device-local override** (`orbit-projects:device:<actor>`):

- **Automatic (recommended)**: follow the Git-synced identity lookup above.
- **Paste a token**: kept in Obsidian's secret storage per actor on this device, bound to the API address it was pasted for (session-only if secret storage is unavailable). A fine-grained token needs read access to issues, pull requests and contents, and write access to pull requests and contents for publishing.
- **Use the GitHub CLI** or **Use the Git credential**: pin this device to `gh` or `git credential fill` (`https://api.github.com` only; Enterprise servers use a pasted token).

Every API request sends `User-Agent: Orbit-Projects/0.1.0` and maps HTTP `403` responses to specific causes (rate limit, SAML SSO authorization required, fine-grained token scope or resource restriction, or lack of repository access) without locking out retries on transient network failures. When the authenticated GitHub login differs from your TeamHub `@actor` (for example, reviewing with a personal GitHub handle), Orbit Projects pauses and asks whether to allow that account on this device (`allowAccountMismatch`), displaying both identities (`TeamHub @actor · GitHub @viewer`) in the header and settings. Shared `data.json` keeps only safe defaults (`source: "auto"`), never tokens, `apiBase`, or another member's local override; no token ever reaches a log, diagnostics record, or error message.

## The projects view

Command **Open projects** (icon `git-pull-request`, 「项目」). The header has the project switcher, the connection, refresh, **Open on GitHub** and the project folder.

- Tabs **Pull requests**, **Issues** and **Published**. Lists start on **Related to me** (you are the author, an assignee or a requested reviewer, or you reviewed the pull request as far as this device knows, so a row stays after you approve it), with **Open**, **Closed** and **All** and a text filter, 30 rows at a time. Pull request rows show the review chip (review requested, approved, changes requested) and the checks, loaded for the rows on screen.
- Row actions: **Create a task** (a Board task in the project with the item's address) and **Copy link**.
- An item opens in the same view: its body and every comment and review from GitHub's own HTML, reduced to text elements (paragraphs, headings, lists, disabled task boxes, code, quotes, tables, emphasis, `details`). Links open in the browser; images become links with their alt text; nothing else from GitHub is kept, and Obsidian's Markdown renderer is never used for GitHub text, so no vault embed, plugin code block or remote image can run from it. A pull request also shows its checks and its files (collapsed, at most 400 diff lines each).
- At the end: **Comment**, and for an open pull request by someone else **Approve** and **Request changes**. Each post asks once: "Post to GitHub as @login?". There is no merge button.
- Lists load only while the view is open and its window is visible: when it opens, on focus after five minutes, and on refresh. GitHub answers are kept with their ETags, so unchanged lists cost no rate limit, and a refresh that changes nothing redraws nothing.

## Publishing a page

**Publish to the repository…** (command, or the file menu of a page inside a bound folder):

1. Refused while the page has `status: review`, lies outside a bound folder, or you are not connected; and, while the team enforces the folder owners' rules (Orbit Identity), when you may not edit the page, because publishing writes `orbit_published` into it. That refusal names who is in charge. A refused page sends nothing to GitHub.
2. The dialog shows the repository and the target path, editable: `docs/human/zh-CN/<file name>.md` for a page whose text is mostly Chinese and `docs/human/en-US/<file name>.md` otherwise (the team keeps pages for people under `docs/human/<language>/`), or `<docs>/<file name>.md` when the binding names a folder. It offers a new branch `docs/<name>-<YYYYMMDD>` (then `-2`, `-3`) or one of your open pull requests whose branch starts with `docs/`, so the pages of two languages go into one pull request. It lists what is removed: the suite's own front matter keys, `%%…%%` comments and `"card"`/`"nocard"` link titles together with a card's width (`[text|480](url "card")` becomes `[text](url)`; other links keep their text); wiki links and relative links to vault pages become their text; embeds become a line "(attachment: name)" and are not published.
3. Publishing creates the branch from the default branch when new, puts the file, opens the pull request when new, and writes `orbit_published: "<owner>/<repo>:<path>@<hash>#<pr>"` to the page. Nothing is deleted or merged; a failure names the step and the branch.

The **Published** tab lists the project's pages that carry `orbit_published`: in step, changed since publishing, and whether the pull request is still open.

## For other plugins and agents

`app.plugins.plugins["orbit-projects"].api` (`version: 1`): `projects()`, `projectOf(path)`, `connected()`, `open({ project?, repo?, number? })`, `lookup(url)` (the device cache's card of a GitHub address, never a request) and `fetchCard(url)` (one authenticated request per address and hour while connected; Orbit Cards uses both, so only this plugin holds a token). The addresses are an issue, a pull request or one of its sub-pages such as `/pull/12/files`, a repository and a commit (a full or short SHA). The cards: `{ repo, number, kind: "issue" | "pull", title, state, draft, updated }`, `{ repo, kind: "repo", title, text, stars, language }` (`text` is the description) and `{ repo, kind: "commit", sha, title, author, updated }` (the first line of the message, the author's login or name and date). Agent requests: `projects.list`, `projects.set` (`{ projects }`, maintainers) and `projects.status` (connection source, cache size and age, counts per project, never the token). Publishing, commenting and reviewing are not offered to agents. The workspace event `orbit-projects:changed` follows changes of the bindings, the connection and the cached lists.

## Settings and data

`data.json` holds safe defaults (`{ source: "auto", openIn, lastProject }`), while custom `apiBase` (`orbit-projects:apiBase`) and per-member connection preferences or mismatch approvals (`orbit-projects:device:<actor>`) stay strictly in Obsidian's device-local storage so multi-member vaults never overwrite each other's auth state. TeamHub's `sync.json` entry is `"orbit-projects": { "policy": "shared", "local": ["source", "openIn", "lastProject"] }`. List rows precompute normalized search keys on ingest, and the **Published** tab memoizes SHA-256 content checks by `(path, mtime, size)`. The cache `cache.json` in the plugin folder holds at most 300 ETag-backed answers and 3 MiB (a commit without its changed files), is written at most every 30 seconds and on unload, and **Clear the GitHub cache** deletes it. Diagnostics: `projects.fetch` (timing), `projects.invalid` and `projects.fetch-failed` (the error code only).
