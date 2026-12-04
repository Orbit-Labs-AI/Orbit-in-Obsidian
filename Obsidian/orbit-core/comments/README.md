# Comments core (orbit-core/comments)

The comment interface of the Orbit editions: the margin with the two page buttons, the editor and Reading view marks, structure mode, the Comments sidebar, the popover composer, the shared thread view (discussion), the plugin class and their helpers. It lives here once; each edition gives it an adapter. Nothing in this folder requires the journal, Identity, the permission rules, the workspace service, Orbit Sync, the Git history, the store layout, a catalog or a plugin's files; no code here names an edition's plugin, its events or its startup phases; and no text here names people or roles. orbit-collab-core/test/rule-comments-core.test.mjs checks all three.

## The plugin

`CommentsCorePlugin` (plugin-core.js) extends Obsidian's `Plugin`. An edition's class extends it and provides `this.adapter` (an own property set in the constructor, or a getter) before `onload`; `onload` installs it (`useEdition`) and `onunload` releases it.

```js
class OrbitPersonalPlugin extends CommentsCorePlugin {
  constructor(app, manifest) { super(app, manifest); this.adapter = personalAdapter(this); }
  async onload() { await openStore(this); await super.onload(); }
  onunload() { super.onunload(); closeStore(this); }
}
```

The Team edition is orbit-comments/src/plugin.js: `OrbitCommentsPlugin` gives `TEAM_ADAPTER` (team-adapter.js) through a getter and overrides some hooks with the Team's own code instead of giving adapter members: `startEdition`, `stopEdition`, `useLanguage`, `ensureProvider`, `addSettingsTab`, `followStore`, `discussionModule`, `historyShown`, `watchChanges`, `headMoved`, `changesOf`, `changesSince`, `openNoteChanges`, `endVisits`, `stopHistory`. The core's own versions of these hooks call the adapter members below, or do nothing.

## The installed edition (edition.js)

Modules without a plugin at hand (the thread view, the sidebar, the popover, the editor marks) read the installed adapter: `useEdition(adapter)` returns a release; `serviceOf(app)`, `allows(action, record, actor)`, `wordingOf(key)`, `eventsOf(view)`, `hostOf()`, `catalogsOf()`, `knownMessage(message)`, `archivedIn(path, app)` and `hiddenIn(path)` answer from it, with neutral defaults when none is installed. Code that uses a module without the plugin installs the edition itself, as the Team's orbit-comments/src/discussion.js does for the thread view.

## The adapter

| Member | Required | Shape | Team edition | Personal edition |
| --- | --- | --- | --- | --- |
| `edition` | yes | `"team"` or `"personal"` | `"team"` | `"personal"` |
| `service(app)` | yes | the comment API below, or `null` while it is not ready | Identity's `api` (version 1) | the Personal comment API |
| `can(action, record, actor)` | yes | boolean; `action` is `"edit"` (write in a task's or decision's thread) | `canEdit` with the admins | `true` |
| `text(key)` | yes | the English source text of a key of the table below (a key of the edition's catalogs, placeholders `{member}` and `{name}`), or `""` to show nothing; the core translates it | the Team wording | `""` for the texts about people |
| `catalogs` | no | catalogs or loaders; registered when the thread view loads; a failure's own message is shown only when one of them has it | shared/loading and collab/board, discussion, comments, store, common (orbit-core/collab/thread-catalogs.js) | locales/personal |
| `events` | no | `{thread, sidebar, posted, service, legacy}`: workspace events after which the threads, the sidebar and a posted popover refresh; `service`: events after which the plugin connects again; `legacy`: events without the change bus's payload that refresh the page buttons | Identity's, the journal's and the workspace's events | the store's event |
| `host` | no | the plugin whose `settings.language` the interface follows and whose settings change redraws the page buttons | `"orbit-identity"` | `""` (Obsidian's language) |
| `after` | no | startup phases the views wait for | `["identity:journal"]` | the store's phase |
| `warming(app)` | no | true while the host signals its own startup | Identity's `api.warming` | absent |
| `touches(detail)` | no | false when a `store.records` change cannot touch comments | the store layout's record keys and places | absent |
| `carriesPayload(event, detail)` | no | true when a legacy event carries the bus's payload | the journal's and workspace's fields | absent |
| `archived(path, app)`, `hidden(path)` | no | an archived or hidden note gets no margin, marks or page buttons | the store layout's rules | absent (`false`) |
| `excluded(path)` | no | true when the edition refuses comments on a note because of its folders: no anchor, no comment, an agent is refused | the folders archive, archives, archived, private, 归档, 私有 and 私人 at any depth | absent |
| `store` | no | the edition's store folder or folders; without `excluded` they are the only folders refused | absent (it gives `excluded`) | its store folder |
| `start(plugin)`, `stop(plugin)` | no | at the start of `onload`, in `onunload` | (hooks) | open and close the store |
| `connect(plugin)` | no | registers the comment service with its host; sets `plugin.service` and `plugin.unregister` | (hook `ensureProvider`) | absent |
| `settingsTab(plugin)` | no | a settings tab or `null` | (hook) | absent |
| `follow(plugin)` | no | follows the store layout; a promise | (hook) | absent |
| `loadSettings()`, `saveSettings(values)` | no | the margin settings `{margin, marginAutoFold, marginWidth}`; without them the plugin's own `data.json` | `data.json` | under one key of Personal's data |
| `deviceKey` | no | the local-storage key of "show resolved" (`:<login>` is appended) | `"orbit-comments-show-resolved"` | its own key |
| `board` | no | `false`: the edition has no Board view of comments, so the margin hides its Board tool and the note's comments bubble (seam S9) | absent | `false` |
| `openHistory(path)`, `changesOf(path)`, `changesSince(path)` | no | the history button shows only with `openHistory`; `changesOf` answers `{all, others}`, `changesSince` a time in ms | (hooks: the Git history) | its history page |

### Texts that name people or roles (`text(key)`)

| Key | Team | Core default |
| --- | --- | --- |
| `owner-only-edit` | Only the comment owner can edit it. | This comment cannot be edited here. |
| `owner-only-delete` | Only the comment owner can delete it. | This comment cannot be deleted here. |
| `deleter-only-restore` | Only the member who deleted these items can restore them. | These items cannot be restored here. |
| `purge-one`, `purge-many` | No member will see it (them) any more. The record stays in Git, and an agent can restore it. | It (They) will not be shown any more. |
| `admin-resolve` | As an admin, you can resolve or reopen {member}'s thread. | none |
| `replying-to` | Replying to {member} | ↳ {name} |
| `history-unseen` | Edit history of this note (new changes by other members) | Edit history of this note (new changes) |
| `service-missing` | Enable matching Orbit Identity before using document comments. | Comments are not available yet. |
| `attention` | Comments need attention. Refresh Identity and review diagnostics. | Comments need attention. Review the diagnostics. |
| `range-denied` | Only members who may edit the document can change a comment's range. | The range of this comment cannot be changed here. |

The refusals (`owner-only-*`, `deleter-only-restore`, `range-denied`, `service-missing`) are thrown as messages and translated where they are shown, which is why `text` returns the source text. An edition that gives `text` needs the core defaults only for the keys it leaves out; its catalogs translate what it returns.

The anchor rule (orbit-core/collab/comment-anchor.js: `commentPath`, `excludedNote`, `archivedNote`), the hints, the service's refusal of an agent and the page states (orbit-core/collab/document-state.js) ask the installed edition: `excluded` decides which notes take comments, `archived` which are archived. A bundle with no installed edition (the Team's plugins without the comment interface) keeps the Team's rule. Install the edition (`useEdition`, or `super.onload()`) before the store reads its records.

## The comment API (`adapter.service(app)`)

The Team edition passes Identity's API unchanged; Personal implements the same members. Optional members may be absent; the interface then hides what needs them.

| Member | Required | Shape |
| --- | --- | --- |
| `version` | yes | `1` |
| `getActor()` | yes | the operator's login (Personal: its one fixed login) |
| `get(kind, id)`, `list(kind)` | yes for `"comment"` | records `{id, values, heads, conflicts, history}`; tasks and decisions are optional |
| `mutate(kind, id, patch, options)` | no | comments on tasks and decisions; `options.agent` for agent content |
| `comments.healthy()` | yes | boolean |
| `comments.document(path)` | yes | the indexed note `{path, documentHash, ...}` or `null` |
| `comments.location(id)` | yes | `{status: "attached" \| "pending" \| "detached" \| ..., path, from, to, exact, deleted}` of a thread |
| `comments.locationsVersion` | yes | a number that changes whenever a location changes |
| `comments.topicsOn(path)` | yes | the ids of the threads anchored in a note |
| `comments.capture({path, expectedHash, from, to, mode})` | yes | a promise of the anchor that `add` takes |
| `comments.add({topicKind, topicId, text, parentId, anchor, ...options})` | yes | a promise of `{id}`; a new thread or a reply |
| `comments.edit(id, patch, options)`, `comments.resolve(id, resolved, options)`, `comments.remove(id, options)` | yes | promises; `options.expectedHeads`, refusals with codes such as `CONFLICT` and `NOT_FOUND` |
| `comments.revision(kind, id)` | yes | `{expectedTopicHeads, expectedSourceHash?}` for a write |
| `comments.canWrite(kind, id)` | yes | boolean |
| `comments.refresh({scan})` | yes | a promise |
| `comments.threads(filters)`, `comments.thread(id)`, `comments.pathThreads(path, {thaw})`, `comments.threadsRevision()` | yes | the read model (CONTRACT.md "Comment authorship and agents (0.1.0)") |
| `comments.attribution(record)` | yes | who wrote a comment, person or agent |
| `comments.react`, `reactions`, `undo`, `changeRange`, `canChangeRange`, `canHint`, `query`, `displayQuote`, `reattach`, `heldIn` | no | reactions, undo, a range changed by hand, the Board's list, the quoted passage, held comments |
| `hidden`, `held`, `purge`, `restore`, `thaw`, `coldTopics` | no | deletion placeholders, unreadable comments, permanent deletion, packed threads |
| `moves`, `workspace`, `journalRevision`, `errors`, `warming` | no | a note's earlier paths, the document index, cache keys and readiness |
| `getMembers`, `renderPerson`, `isAdmin`, `admins` | no | avatars, names and the admin's actions (Personal: absent) |

## Settings, drafts and device state

The core keeps the margin settings through `readSettings`/`writeSettings` (the adapter's `loadSettings`/`saveSettings`, else the plugin's own `data.json`), "show resolved" in local storage under `deviceKey`, and drafts in local storage per vault and login.
