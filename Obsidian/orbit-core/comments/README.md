# Comments core (orbit-core/comments)

The comment interface of the Orbit editions: the margin with the two page buttons, the editor and Reading view marks, structure mode, the Comments sidebar, the popover composer, the shared thread view (discussion) and their helpers. It lives here once; each edition gives it an adapter. Nothing in this folder requires the journal, Identity, the permission rules, the workspace service, Orbit Sync or a Team catalog, and none of its texts names people or roles: those come through the adapter.

## The plugin

`CommentsCorePlugin` (plugin-core.js) extends Obsidian's `Plugin`. An edition's plugin class extends it and sets `this.adapter` in its constructor, before `onload`:

```js
class OrbitCommentsPlugin extends CommentsCorePlugin {
  constructor(app, manifest) { super(app, manifest); this.adapter = teamAdapter(this); }
}
```

## The adapter

| Member | Required | Arguments | Returns | Team edition | Personal edition |
| --- | --- | --- | --- | --- | --- |
| `edition` | yes | | `"team"` or `"personal"` | `"team"` | `"personal"` |
| `service()` | yes | | the comment API below, or `null` while it is not ready | Identity's `api` (with `api.comments`, the CommentsService registered by the plugin) | the Personal comment API |
| `start(plugin)` | no | the core plugin | nothing; called in `onload` before the views register | registers the CommentsService with Identity (`registerCommentsProvider`) and listens to Identity's events | opens the Personal store |
| `stop(plugin)` | no | | nothing; called in `onunload` | unregisters the provider | closes the store |
| `can(action, record, actor)` | yes | `action`: `edit` (write in a topic), `comment` (comment on a page), `manage` (resolve, reopen, delete another's comment); `record`: a task, decision, page or comment record; `actor`: a login or `""` | boolean | the permission rules (`canEdit`, admins) | `true` |
| `text(key, vars)` | yes | a key of the table below, placeholder values | the text to show, translated | the Team wording | the Personal wording |
| `registerCatalogs()` | no | | nothing; called once at load | registers `locales/collab/*` | registers `locales/personal/*` |
| `openHistory(path, options)` | no | a note path, `{since}` | a promise; the history button is hidden when absent | opens the changes view with the Team history | opens the Personal history page |
| `documentState(path)` | no | a note path | `{state: "live" \| "restored" \| "archived" \| "deleted" \| "unknown", path, at?, by?}` | `document-state.js` over `api.references` | `{state: "live", path}` |
| `events` | no | | event names after which every view refreshes, e.g. `["orbit-identity:changed", "orbit-collab:changed"]` | Identity's and the journal's events | the Personal store's event |
| `log()` | no | | a diagnostics logger `{info, warn, error, span}` (never note text) | Identity's diagnostics | a console-free no-op or Personal's log |

### Texts that name people or roles (`text(key, vars)`)

`admin-resolve` ({member}: who wrote the thread), `owner-only-edit`, `owner-only-delete`, `owner-only-resolve`, `deleter-only-restore`, `member-label` ({login}), `no-members`. The adapter returns the edition's wording (Team: "As an admin, you can resolve or reopen {member}'s thread."; Personal: the single user's wording or `""` to hide the line).

## The comment API (`adapter.service()`)

The Team edition passes Identity's API unchanged; Personal implements the same members. Members marked optional may be absent; the interface then hides what needs them.

| Member | Required | What the interface uses it for |
| --- | --- | --- |
| `version` (1), `getActor()` | yes | the operator's login (Personal: its one fixed login) |
| `get(kind, id)`, `list(kind)` | yes | comment, task and decision records (`{id, values, heads, conflicts, history}`) |
| `mutate(kind, id, patch, options)` | yes | comments on tasks and decisions; `options.agent` for agent content |
| `comments` | yes | the comments service: `healthy()`, `document(path)`, `location(id)`, `locationsVersion`, `topicsOn(path)`, `capture({path, expectedHash, from, to, mode})`, `add(...)`, `edit(...)`, `resolve(...)`, `remove(...)`, `undo(...)`, `react(...)`, `reactions(id)`, `revision(kind, id)`, `canWrite(kind, id)`, `canHint`, `changeRange(...)`, `query(...)`, `refresh()`, `threads(filters)`, `thread(id)`, `pathThreads(path, {thaw})`, `threadsRevision()`, `attribution(record)`, `heldIn(kind, id)` (read model: Obsidian/orbit-collab-core/CONTRACT.md "Comment authorship and agents (0.1.0)") |
| `getMembers()`, `renderPerson(el, login, {members})`, `isAdmin(login)`, `admins()` | no | avatars, names and the admin's actions (Personal: absent) |
| `hidden(kind, id)`, `held(kind, id)`, `purge(...)`, `restore(...)` | no | deletion placeholders, unreadable comments, permanent deletion and undo |
| `thaw(spec)`, `coldTopics(spec)` | no | older resolved threads packed away |
| `journalRevision()`, `refresh()`, `errors()`, `warming` | no | cache keys and readiness |
| `moves` (`resolve(path)`), `workspace` | no | a note's earlier paths; the document index |

## Settings, drafts and device state

The core keeps the margin settings in the plugin's own `data.json` (`loadData`/`saveData`) and drafts in Obsidian's local storage per vault and login; nothing of it goes through the adapter.
