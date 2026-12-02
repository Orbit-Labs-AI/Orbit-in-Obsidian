# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased

Toward Orbit Collab 0.1.0 (not released; first shipped in development build 0.1.0-dev.5; the changes below are part of the development builds, the newest being 0.1.0-dev.12).

### Development build 0.1.0-dev.12

#### Added

- A ribbon button, **Open Orbit Projects** (a folder icon), shows the projects view and keeps the item that is open; its name does not depend on the interface language (`orbit-projects:Orbit Projects`).
- Pull requests that ask you for a review appear among Orbit Notify's to-dos even while the projects view is closed: Projects checks every 5 minutes while Obsidian is in front, and the rows stay on this device.
- When your pull request is approved, gets a change request, fails its checks or is merged, a row appears in Orbit Notify's activity, kept on this device.
- One-step actions from Obsidian: assign a pull request or an issue to yourself, mark a draft ready for review, and close or reopen it; each asks before it is sent.
- A bound repository shows the latest commit of its default branch and the state of its checks.
- An item lists the Board tasks that refer to it and the notes of the project folder that link to it.
- A published page that has changed can be published again from its row in **Published**.
- Lists work from the keyboard: the arrow keys, Home and End move between rows, Enter opens, `/` goes to the filter, `r` refreshes, and Escape or Alt+← returns from an item to the list.
- A new command, **Refresh projects**.

#### Improved

- The projects view is redrawn on the suite's kit: one toolbar row holds the project switcher, the tabs with counts, the filter, the update state, the project actions and the New button, and a second row holds the scope, the state filter, the default branch's state and the project folder.
- Opening a project shows the list this device stored last at once, then updates it in the background; with nothing stored, a skeleton shows until the first page arrives, and later pages fill in as they come, loaded in parallel.
- Review and check states arrive with the whole page in one request instead of two requests per row.
- While the view is visible it checks the list in the background every minute, and also when you return to the window or the network comes back; it sends nothing while hidden.
- Opening a pull request or an issue shows its title and state at once and loads the description, conversation, reviews and checks together; files load only when you open them, in a diff view.
- Comments and reviews still ask for confirmation; once confirmed they show at once as pending, a failed one stays with Retry and Edit, and unsent drafts are kept per item on this device.
- After your comment, review or action, the item and its list are fetched from GitHub again at once.
- Offline or near GitHub's request limit, background updates pause and a banner says so, the saved list stays, and your own actions still go out.
- Times such as "5 minutes ago" update by themselves.
- GitHub's answers arrive compressed, which cuts the data a list load transfers many times over.
- Publishing a new page needs fewer round trips to GitHub: the taken branch names come from one request and independent requests go out together, and the dialog shows the current step.
- Publishing a page again starts from its last publication: the same repository path and, while it is still open, the same pull request.
- At start Projects reads its settings and the projects file once, no longer reads its GitHub cache (2.6 MB on a device measured in this round), and loads the code of its views and dialogs when they open: 16 modules at load instead of 26, and two awaited reads instead of seven.
- After a restart, the project you looked at last is read from this device in the background, so its list shows at once when you open the view.
- After a restart, GitHub cards this device fetched within the last hour come from the device without asking GitHub, so for up to an hour a card can show a slightly older state until you refresh it.
- The settings tab shows the connected account as a chip and the suite's busy state on its buttons; the Connect GitHub dialog shows the busy state, a banner for an account mismatch, and the custom server confirmation as a standard dialog.
- In Chinese, an item's side panel labels its dates 创建时间 and 更新时间, as Board does.

#### Fixed

- A GitHub token pasted in a team vault is kept in Obsidian's secret storage again: the secret's name broke Obsidian's rule for names, so the token had to be pasted after every restart.
- Pull request and issue lists longer than one page no longer shrink to their first page after a refresh or a restart.
- After a short network drop, the GitHub connection comes back by itself within seconds instead of staying locked for five minutes, and cards no longer fall back to anonymous requests meanwhile.
- Pressing refresh no longer checks the account again or starts gh or git processes.
- The checks mark counts every check run of a commit, not only the first 30, and follows CI with each background check instead of staying on "Checks running" for the whole session.
- An oversized GitHub text no longer stalls Obsidian for seconds, and an image inside a link of a GitHub description no longer produces a link inside a link.
- Another GitHub account on the same device no longer sees titles cached for the previous account.
- After you connect GitHub, or once Orbit Identity names you, the list loads by itself instead of staying on "Loading…"; when the connection fails, the list says why and offers Retry and Connect GitHub… instead of an endless "Loading…" under the error.
- When Orbit Identity cannot tell who you are, the projects view shows Identity's own reason and offers to open Identity's status instead of waiting forever.
- On a device where Orbit Identity is not enabled yet, a team vault with the collaboration store is recognized as a team vault instead of being treated as a personal one.
- A background load no longer rebuilds the filter field, so text typed with an input method is no longer lost.
- Opening the projects view from the command or the ribbon keeps the item you were reading open.
- Create a task no longer copies the GitHub title into the team vault: the task gets a neutral title such as Review owner/repo#12 and a live card link in its description, and an item that already has a task does not get a second one.
- Publishing no longer sends an unclosed `%%` comment, a comment around a code block, reference link definitions that point into the vault, HTML images and links to vault files, or `obsidian://` and `file://` links. A page published earlier that holds one of them shows as changed since publishing until it is published again.
- Publish to the repository… opens at once instead of waiting for GitHub; your open pull requests load inside the dialog, a failed load shows a notice with Retry, and one page never opens two dialogs or publishes twice at the same time.
- When Orbit Identity's answer about edit rights is incomplete, publishing a page is refused instead of going ahead.
- Saving a repository binding no longer overwrites a binding another maintainer added meanwhile, and removing a binding asks first.
- When Orbit Projects updates or is turned off, it closes the confirmations it opened, so none stays on screen and nothing is posted.

#### For agents and developers

- `orbit-projects:changed` carries `{ reason, keys }`; the plugin API adds `remoteHead({ repo, branch })`, which answers `changed: false` only when GitHub answers 304, so Orbit Sync stops probing a server that ignores conditional requests; `open()` keeps an open item unless `number` is given.
- Orbit Notify providers `orbit-projects:reviews` and `orbit-projects:news`; `projects.status` reports the data layer's state under `cache`.
- The GitHub answers live in a device store per account in `snapshots/` (the data layer `src/data/`); the old `cache.json` is imported once per device and left as it was. A pasted token is stored as `orbit-projects-github-<login>`; the ids of earlier builds are still read.
- View hooks changed: rows are clickable kit rows (`.orbit-projects-row`) with the title cell `.orbit-projects-title`; the New button follows the tab (`new-pull`/`new-issue`); binding actions moved into the Project actions menu; lists and the item carry `data-load-phase`.
- Orbit Projects uses the suite's language resolver and catalogs that load at their first use.

### Earlier development builds

- **New plugin (0.1.0-dev.5).** Orbit Projects binds project folders of the team vault to GitHub repositories (`Tools/obsidian/projects.json`, written by maintainers in the settings tab or through `projects.set`); renaming a bound folder on a maintainer's device keeps its binding.
- **Connect GitHub (0.1.0-dev.5).** Each member connects with a pasted token (kept in Obsidian's secret storage for the API address it was pasted for), the GitHub CLI or the Git credential that syncs the vault; a token of another account is refused, and the token never reaches a file, a log or an error message.
- **The projects view (0.1.0-dev.5).** Pull requests, Issues and Published tabs with Related to me (which keeps a pull request you reviewed), Open, Closed, All and a filter, review and checks chips, Create a task and Copy link; lists load only while the view is open and reuse GitHub's ETags.
- **Read and review in Obsidian (0.1.0-dev.5).** An issue or pull request opens with its body, comments and reviews from GitHub's HTML reduced to text elements (no scripts, images or vault embeds), a pull request's checks and files, and Comment, Approve and Request changes after one confirmation.
- **Publish to the repository (0.1.0-dev.5).** A page in a bound folder goes to the repository as a pull request, on a new `docs/` branch or added to one of your open docs pull requests, without the suite's front matter, comments and vault links; the page records `orbit_published`.
- **Nothing from GitHub in the vault (0.1.0-dev.5).** Lists and items live in a cache on each device (`cache.json`, at most 300 answers and 3 MiB), which **Clear the GitHub cache** deletes.
- **Repository and commit cards (0.1.0-dev.6).** Orbit Cards' cards for a repository, a commit and a pull request's sub-page such as `/pull/12/files` now show their details through your GitHub connection (description, stars and language; message, author and date) instead of "暂时无法加载此链接。"; one request per address and hour, then from this device's cache, which keeps a commit without its changed files.
- **Where a page is published (0.1.0-dev.6).** Without a folder in the binding, the proposed path is `docs/human/zh-CN/` for a page mostly in Chinese and `docs/human/en-US/` otherwise, as the team keeps pages for people; you can still edit it.
- **Publishing respects the owners' rules (0.1.0-dev.6).** While the team enforces the folder owners' rules, a page you may not edit is not published: the notice names who is in charge, and nothing is sent to GitHub.
- **Card widths (0.1.0-dev.6).** Publishing removes a card's width (`|480` at the end of the link text) together with its `"card"` title; other links keep their text.
- **Controls on the suite's UI kit (0.1.0-dev.6).** The tabs, Related to me / Everyone and the state choice are the kit's segmented controls (the arrow keys move between options), the filter is the kit's search field (Escape clears it), and every button of the view, an item, **Connect GitHub**, **Publish to the repository** and the settings is the kit's (an item's **Back to the list** now starts with an arrow); the publish dialog puts Cancel, then Publish, on the right, and Connect and Publish show a spinner while they work. In the settings, the fields of **Bind a folder** wrap below its name.
- **State names (0.1.0-dev.6).** In Chinese an issue's or pull request's state reads 未关闭 or 已关闭; it read 打开, a verb, and 已结束, the word for a vote.
- **Transport, auth, and publish hardening (0.1.0-dev.8).** Moved `apiBase` strictly to device-local storage (`orbit-projects:apiBase`, never synced through `data.json`), enforced manual redirect blocking and loopback/private-IP SSRF checks in `createTransport`, invalidated active sessions on HTTP 401, bounded `gh`/`git` subprocess probes, paginated `/issues` past PR-heavy pages, and cleaned up orphan branches if publishing fails before a pull request opens.
- **GitHub `User-Agent` header and 403 error diagnostics (0.1.0-dev.9).** `createTransport` and `createClient` now send `User-Agent: Orbit-Projects/0.1.0` on every request so GitHub's REST API no longer rejects desktop requests with administrative 403 errors. `GitHubError` now distinguishes SAML SSO requirements (`x-github-sso` → `"sso"`), insufficient token scopes or `/user` restrictions (`"permissions"`), primary and secondary rate limits (`"rate"`), and repository access errors (`"access"`), without exposing tokens or raw headers.
- **Synced GitHub identity (`source: "auto"`) and multi-member isolation (0.1.0-dev.9).** Added automatic GitHub sign-in (`auto`) that probes per-actor secret storage, `gh auth token --user <actor>` (across standard macOS, Linux, and Windows CLI install paths), and `git credential fill` (`Orbit Sync`'s Git binary), with a one-click connect card, live local-credential detection hint, and automatic desktop connection in Git-synced team vaults. Scoped secret storage (`orbit-projects-github:<actor>`) and device preferences (`orbit-projects:device:<actor>`) per member, and added explicit per-device cross-account authorization (`GitHubIdentityMismatchError` / `allowAccountMismatch`) displaying `TeamHub @actor · GitHub @viewer` when a member collaborates with a separate GitHub login.
- **Folder context menu, repository binding dialog, and workspace controls (0.1.0-dev.9).** Right-clicking a bound project folder or any subfolder opens the project workspace (`Open project workspace`), and maintainers can bind, edit, or remove folder-to-repository bindings through `Bind GitHub repository…` (`openBindDialog`) from the folder menu, command palette, settings tab, or workspace header/empty state. Added a bound folder badge, connection source tooltip, scoped tab counts (`Pull requests`, `Issues`, `Published`), and a quick `New issue` action.
- **Workspace and cache performance (0.1.0-dev.9).** Pre-indexed participant sets, display logins, parsed timestamps, and normalized search keys per item (`indexItem`), memoized `rows()` and rendered list row DOM nodes across filter keystrokes, switched `summaries()` and `reviewedByMe()` to incremental journal indexing on `createCache`, memoized `loadPublished()` by `(mtime, size, orbit_published)` with path sort order reuse, and cached compiled prefix buckets in `bindings.projectOf()` (11.6x overall benchmark speedup).
