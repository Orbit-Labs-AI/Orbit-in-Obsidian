---
added: 2026-12-23
---

# Projects

English | [简体中文](projects.zh-CN.md)

How Orbit Projects ties folders of the vault to GitHub repositories: whose account it uses, what it keeps, when it asks GitHub, what it changes there and how it publishes a page. No text from GitHub is written into the vault. The [guide](../../../human/en-US/orbit-collab/projects.md) explains what members see.

Source: `Obsidian/orbit-projects/src/bindings.js`, `Obsidian/orbit-projects/src/auth.js`, `Obsidian/orbit-projects/src/actions.js`, `Obsidian/orbit-projects/src/publish-run.js`, `Obsidian/orbit-core/projects/engine.js`

## Records

| Record | Place | Goes |
| --- | --- | --- |
| Bindings | `Tools/obsidian/projects.json`, for the team | Never by itself |
| Publications | `Collaboration/records/publications/<uuid>.json`, for the team | When the page is published again |
| Answers of GitHub | `snapshots/` in the plugin's folder; local storage, `orbit-view-snapshot:orbit-projects:…` | With **Clear the GitHub cache**; news of the member's pull requests after 14 days |
| Drafts and unsent posts | Local storage, `orbit-ui-draft:orbit-projects:…` and `orbit-projects-outbox:…` | When GitHub has them, or the member empties them |
| Progress of a publication | Local storage, `orbit-projects-publication:…` | When it is finished |
| Source and API address | Local storage, `orbit-projects:device:<login>` and `orbit-projects:apiBase` | Never |
| Pasted token | Obsidian's secret storage, `orbit-projects-github-<login>` | With **Disconnect** or another API address, or when another source replaces it |

```json
{
  "schema": 1,
  "projects": {
    "acme-app": { "name": "Acme App", "folder": "Projects/Acme App", "repo": "acme/app", "docs": "handbook" }
  }
}
```

```json
{
  "schema": 1, "id": "<uuid>", "at": "2026-12-23T08:00:00.000Z", "by": "alice",
  "page": "Projects/Acme App/Plan.md", "repo": "acme/app", "path": "handbook/Plan.md",
  "hash": "2d711642b726", "pr": 3
}
```

1. What comes from GitHub belongs to one account, a login on a server. Another account on the device does not see it.
2. The device keeps at most 600 cards, and of each repository 2,000 rows and 20 opened items, each with 200 KB of changes.
3. `hash` is the beginning of the SHA-256 of the published text. A publication with other fields, or above 8 KB, is not read.

## Bindings

1. An ID has 1 to 40 lowercase letters, digits and hyphens, a name 1 to 60 characters. `docs`, the folder for published pages, may be missing. The file holds at most 50 bindings and 16 KiB.
2. A bound folder never lies in the archive, the store, `私有` or a hidden folder. No two bindings name the same folder; letter case does not count.
3. A page belongs to the binding with the deepest folder around it.
4. One mistake in the file, and it binds nothing.
5. With Orbit Sync only the version counts that Orbit Sync has verified. A file that cannot be read or verified binds nothing and cannot be changed from here. The list is read again when a pull ends that brought the file or cannot name what it brought.
6. Only a maintainer changes bindings; the right is checked again when writing. What others changed meanwhile stays, and a change to the same binding is refused.
7. When a maintainer renames or moves a bound folder, or one above it, the binding follows.
8. In a team vault nothing is asked, sent or changed before Orbit Identity has named the member. A vault with a team file or a store is one, and so is a vault where this cannot be found out. Elsewhere Orbit Projects works without Orbit Identity, and its user is the maintainer.

## Account and token

1. Requests use the member's own GitHub account: `GET /user` must name the login that Orbit Identity knows. Another account is refused unless the member allows it on this device; then only that one counts.
2. The sources are `auto`, `token`, `gh` and `git`. `auto` takes the first that works: the saved token, `gh auth token`, `git credential fill`. None opens a prompt.
3. A token of `gh` or Git is never saved and goes only to github.com. A pasted one goes only to the address it was pasted for. No token stands in settings, logs or error messages.
4. Another API address needs `https:`, a confirmation on this device and a pasted token. Private IP addresses and redirects are refused.
5. With Orbit Identity the view connects by itself when it opens, through `auto` if nothing else was chosen, unless the member chose **Disconnect**.
6. A login that fails for a passing reason is tried again after 15 seconds, then after twice the time, at most 5 minutes; after a refusal, after 5 minutes. **Retry** tries at once.
7. Another member, account or address ends the session: its requests are cancelled, late answers dropped, open confirmations void.

## When GitHub is asked

| What | Asked |
| --- | --- |
| A list | When it is first shown; when its tab or its state is chosen again, after 30 seconds; every 60 seconds while it is visible |
| An issue or a pull request | When it is opened; every 60 seconds while it is visible, every 30 while its checks run |
| The files of a pull request | When their section is opened, once for each revision |
| The default branch and its checks | When the project is shown; when the window comes to the front, after 2 minutes |
| Review requests | Every 5 minutes while Obsidian has the focus, also without an open view |
| A card | When Orbit Cards wants it, after 1 hour; after 10 minutes if GitHub did not know it |

1. A hidden view asks nothing and catches up when it is shown. When the window comes to the front, what is older than 30 seconds is read again.
2. After an action, the item and its lists are read again.
3. The background stops at 300 REST, 300 GraphQL or 5 search requests left, each for itself. What the member opens, refreshes or sends goes on until 0. Then all wait for GitHub's reset. A card that was held back loads by itself with GitHub's first answer after it.
4. When GitHub asks for a slower pace, only requests of that kind wait: 60 seconds, then twice the time, at most 10 minutes, or as long as GitHub says.
5. One lost request costs only itself. After the second in a row, or when the computer is offline, the background waits 15 seconds, then twice the time, at most 5 minutes. Any answer of GitHub ends this, or being online again.

## What is shown

1. Stored rows appear at once. With none stored, rows appear page by page. If a later page fails, they stay, marked as only a part.
2. A result needs all its pages. If rows move between them during the reading, they are read once more; if rows move again, the stored result stays.
3. A part of an item that cannot be read says so and keeps what was stored; reactions, comments on lines and commits are just missing. A background request without an answer changes nothing.
4. Checks that cannot be read completely are not shown, so nothing looks passed by mistake. Checks and files of an earlier commit never stand beside a newer one.
5. A list ends after 500 rows, a conversation after 500 comments and 500 reviews, the files after 1,000: each says so and links to GitHub. Comments on lines end after 40 threads.
6. GitHub's text is shown without scripts, forms and styles; an image becomes a link. Only `https:` links work, in the browser.

## Actions on GitHub

| Action | The member confirms |
| --- | --- |
| **Comment**, **Approve**, **Request changes**, **Assign to me**, **Mark ready for review**, closing, reopening, **Remove label** | **Post to GitHub as @{login}?** |
| **Request review**, **Add label**, **Merge pull request**, **Publish** | A dialog |
| A reaction; **Resolve** and **Reopen** at a review thread | Nothing: one click sends it |

1. A confirmation counts only for the account it names.
2. A verdict and a merge count for the commits and the target branch on the screen. These are compared with GitHub first; if they differ, nothing is sent. If a commit arrived in the background, the member has to refresh first.
3. A verdict needs an open pull request of somebody else, a merge an open one that is no draft. GitHub decides whether it may be merged.
4. **Request review** takes up to 15 logins. If GitHub does not know one of them, nobody is asked.
5. A post is saved on the device before it is sent; if that fails, it is not sent. A refused post stays with its reason, **Retry** and **Edit**.
6. A post whose answer was lost is never repeated by itself. **Retry** first looks for it on GitHub. If it is not there, a further **Retry** asks, looks again and sends it.
7. **Create a task** writes a Board task that names the item, without its title from GitHub. If a task names the item already, no second one is made.
8. The agent bridge offers none of this.

## Publishing a page

1. The page lies in a bound folder, the member may edit it, and it has no review or an approved one. Without a complete answer of Orbit Identity no team page is published.
2. A copy of the text goes out, without comments, review lines, the properties in `SUITE_KEYS`, every `orbit_…` and any with a link into the vault. Links into the vault become text, embedded files `(attachment: name)`. Code stays as it is.
3. The path is the last publication's, else `<docs>/<name>.md`; without `docs` the language picks `docs/human/zh-CN/` or `docs/human/en-US/`. A record means the page that was at `page` at the time `at`, wherever it is now. Once that page is deleted, no new page with one of its names gets the record. A page that is put back has it again once its commit has been read. Until then, and whenever Orbit is unsure, the dialog says that it cannot tell, and no record is removed.
4. The page goes to a new branch `docs/<name>-<YYYYMMDD>` with a pull request, or to an open pull request of the member whose branch begins with `docs/`. A different file there is replaced only after a question.
5. Text, review, right to edit, binding and account are those of the open dialog, checked before each step; if one changed, or a pane shows unsaved text, publishing stops.
6. Nothing on GitHub is ever deleted. The next **Publish** goes on where the last one stopped:

| Stopped at | On GitHub then | The next **Publish** |
| --- | --- | --- |
| **the branch** | Nothing, or a branch without the page | Starts again; asks first if the branch is there |
| **the file** | The branch, perhaps with the page | Uses this branch |
| **the pull request** | The page, perhaps the pull request | Uses both; never opens a second |
| **the publication record** | Everything | Writes the record |

7. If the page has changed since, or somebody else changed the branch, it asks **Start a new publication of {path}?** and starts afresh.
8. The record comes last. Older ones that are surely the page's go.

## Errors

| The member reads | When |
| --- | --- |
| **The projects file is invalid and binds nothing: {reason}** | Bindings, rules 4 and 5 |
| **This GitHub account is @{viewer}, but you are @{actor} in the vault. Connect with your own account.** | Account, rule 1 |
| **The GitHub connection changed. Check the account and try again.** | Account, rule 7 |
| **The pull request changed or could not be verified; nothing was submitted, so refresh and review it again.** | Actions, rule 2 |
| **The page, review or destination changed. Open Publish again.** | Publishing, rule 5 |
| **Publishing stopped at {step} on branch {branch}: {reason}** | Publishing, rule 6 |

The diagnostics hold the code, for example in `projects.invalid` and `projects.post-failed`.

## Interface

| Name | Gives |
| --- | --- |
| `projects()`, `projectOf(path)` | The bindings, `broken` when the folder is missing; the one of a path or `null` |
| `connected()` | Whether this member can ask GitHub |
| `open({ project, repo, number })` | Shows a project or an item. Without `number` an open item stays, with `null` it closes |
| `lookup(url)` | The stored card of an issue, pull request, repository or commit, or `null`; never a request |
| `fetchCard(url, { force, status })` | The card, asked from GitHub after 1 hour or with `force`; `status` says why there is none |
| `remoteHead({ repo, branch })` | `{ sha, changed, notModified }` for Orbit Sync, or `null` |
| `orbit-projects:changed` | An event with `reason` and `keys`, such as `acme/app#12`. With `status` they name cards that got no answer and can be asked for again |

Cards and `remoteHead` work only with github.com. Agents have `projects.list`, `projects.set` and `projects.status` ([bridge reference](../agent-bridge-reference.md)).

## Older builds

Builds before 0.1.0-dev.18 write a publication into the page, as the property `orbit_published`. It counts while the page has no record, and goes when the page is published again.
