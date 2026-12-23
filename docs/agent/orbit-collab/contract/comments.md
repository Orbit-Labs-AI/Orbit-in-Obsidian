---
added: 2026-12-23
---

# Comments

English | [简体中文](comments.zh-CN.md)

What a comment is, which page and passage it belongs to, how it follows its text, what happens to words that are not sent yet, and how the edit history of a page is read. The [guide](../../../human/en-US/orbit-collab/comments.md) explains what members see. How a change is stored stands on the page [journal](journal.md), who may do what on the page [rights](rights.md).

Source: `Obsidian/orbit-collab-core/comments.js`, `Obsidian/orbit-collab-core/comment-writes.js`, `Obsidian/orbit-collab-core/anchor-hints.js`, `Obsidian/orbit-core/collab/anchor-track.js`, `Obsidian/orbit-core/comments/draft-page.js`, `Obsidian/orbit-core/comments/edition.js`, `Obsidian/orbit-core/comments/rendered-sections.js`, `Obsidian/orbit-core/collab/changes.js`

## Records

| Record | Place | Goes |
| --- | --- | --- |
| Comment, reaction | The [journal](journal.md) | Never; a deletion hides it |
| Position hint | `Collaboration/state/anchors/<thread>--<login>--<device>.json`, for the team | [Position hints](#position-hints), rules 5 and 6 |
| Comments and replies being written | Local storage, `orbit-comments-drafts:<login>` | When they are sent or emptied |
| Replies not sent yet, open edits | Local storage, `orbit-comments-unsent:<login>` | When the journal has them, or the member drops them |
| How far each thread was followed | Local storage, `orbit-comments-anchor-follow` | With the thread; the oldest above 512 threads |
| Last place of each thread | `snapshots/comment-locations.<device>.json` in the folder of Orbit Comments | Never; it is written anew |
| Last look at a page's history | Local storage, `orbit-changes-seen` | The oldest above 1,000 pages |

Board and Decisions keep the replies that are written there in the same way, under names of their own such as `orbit-board-drafts:<login>`.

```json
{
  "owner": "alice", "authors": ["alice"],
  "taskId": "", "decisionId": "", "documentId": "<uuid>", "parentId": "",
  "text": "Which week?", "resolved": false, "deleted": false,
  "anchor": {
    "kind": "range", "path": "Notes/Plan.md", "documentKey": "",
    "documentHash": "<sha256>", "textHash": "<sha256>", "from": 8, "to": 26,
    "quote": "We ship on Friday.", "prefix": "# Plan\n\n", "suffix": "\n\n## Risks\n"
  }
}
```

1. Exactly one of `taskId`, `decisionId` and `documentId` is set. A thread on a page has the ID of its first comment: there `documentId` is the comment's own ID, and all replies carry it. `parentId` names the comment that a reply answers.
2. Only the first comment of a thread on a page has an `anchor`: for the whole page (`document`) or for a passage (`range`). `documentKey` is the page's `documentId` in its [shared record](people-and-pages.md#the-shared-record-of-a-page), if it has one. Offsets count UTF-16 units of the text with `\n` as line end and without a byte order mark. `quote` holds at most 4,000 characters, `prefix` and `suffix` 64 each.
3. `range` adds the full length and both ends of a passage, so it can be longer than `quote`. With `mode: "structure"` it stands for a whole structure: a paragraph, a list, an item, code, a formula, a table, a callout, a quote, an embed, a footnote, an HTML block, a divider, a hidden comment, or a heading with its section.
4. `origin` says what a comment or a reply on a page was written on, and never changes: the version (SHA-256 of the file and Git's blob ID), the passage as it stood, cut to 1,000 characters, its lines and headings.
5. `authors` names the member, after `agent` if an agent wrote the comment; `agent` then holds its harness and model. The journal sets both.
6. A text has at most 10,000 characters. Pictures and media from outside the vault are never loaded; of a picture its description is shown. Code is shown, highlighted, drawn and copied as it was written.

## Threads

1. Every identified member of the team who sees a page can comment, answer and react there, also when only some may edit it. On a task or a decision that needs the right to edit it.
2. Only its author changes the words of a comment. Its author or an admin deletes and restores it. The thread's owner, who wrote the first comment, or an admin resolves and reopens the thread.
3. A comment is taken from the saved text; unsaved typing is saved first. Pages in the archive, in a private folder or outside the shared workspace take none.
4. Every write names the versions the member saw: of the comment (`expectedHeads`), the thread (`expectedTopicHeads`), the answered comment (`expectedParentHeads`) and the page (`expectedSourceHash`). If one has changed, nothing is written.
5. A resolved thread takes no reply until it is reopened. A task or decision can have several conversations; its discussion is resolved when all of them are, or when the newest comment is a resolved one by somebody in charge: the owner, an assignee or an admin.
6. While the page is gone or not certain, new words, replies and reactions are refused. The thread's owner can still resolve and reopen the thread and delete and restore their own comments in it, an admin all of them.
7. While its page is deleted or in the archive, a thread stands in no list of the interface. The request `comment.threads` gives it with `document: "any"`. It comes back with the page.
8. A comment that this device cannot read stands in its thread as an entry without text, with the reason.
9. Reading view keeps the paragraphs it has drawn when the page changes around them. So Orbit asks Obsidian anew, for each saved text, which lines a paragraph has, and uses them only when Obsidian shows that very text. Until then no comment is written on the paragraph and no mark, note or frame stands at it; for about 13 seconds Orbit looks again by itself. A part of a page that is embedded elsewhere is shown without the rest of its page, so its passages are commented on in the page itself.

### The page of a thread

1. A thread with a `documentKey` belongs to the one page with this ID. If several have it, the thread is `ambiguous`.
2. Every other thread belongs to the page that had the name `path` when it was written. It goes along when this page is renamed or moved, here or by a commit, and stays with it when another page gets the name.
3. When the file disappears, the thread waits until a move of it is known.
4. A page that comes back to its last place has its thread again: with the same ID or the same text at once, with another text once the moves have been read and name no other place.
5. When a page is deleted, its threads go on with the first page that is written at its name afterwards, unless the same text is put back there. A page that comes back with other text is a new page: if another page had the name in between, the threads are on that one, wherever it is now.

### States

| `status` | The thread | The card says |
| --- | --- | --- |
| `attached` | Has its passage. `exact: false` means that it was found by its words or by the history, not at the recorded place | |
| `attached` with `deleted: true` | Has lost its words, but the place between their neighbours is known | **The commented text was deleted.** |
| `pending` | Is being placed; the last place stays on the screen | |
| `ambiguous` | Fits several places equally well | **This passage appears more than once in the document.** |
| `detached` | Has lost its passage or its page | **The commented text was changed or removed.** |
| `deleted` | Has lost its page through a deletion | It is in no list |

A lost thread keeps a `fallback`: the nearest structure under its old headings, else the section, else the page. `follow` tells what the history says: **Changed since the comment**, or **Following ended** with the reason and the version. In the answers to requests `exact: false` reads `moved`, and a thread on the whole page has the status `document`.

## Following a passage

A passage is followed through every committed version of its page, from the version it was chosen on to the text of today. Each device does this for itself, from the same history.

| Row | What happened to the page | The comment |
| --- | --- | --- |
| C1 | Something changed outside the passage | Moves with its text |
| C2 | The passage was edited, or replaced at its place | Stays on what stands there now |
| C3 | The structure gained or lost items, rows or sentences | Covers the whole structure |
| C4 | The passage was moved | Goes along to the one place that is surely it |
| C5 | The page was renamed or moved | Goes along, also when another page has the old name |
| C6 | A paragraph, list item or quote became another of these | Stays |
| C7 | The chosen words are gone, their block still stands | Now covers the block, and says so |
| E1 | The passage was removed, was replaced without a clear successor, or stands at several equal places | Ends: `removed`, `replaced` or `ambiguous` |
| E2 | The structure is broken: a table without its second line, code without its fence, a section without its heading | Ends: `broken`; its lines are still watched |
| E3 | The page was deleted | Ends: `deleted` |
| E4 | No version holds the passage, or the history cannot be read | Is `not-followed`; its words decide |
| R1 | After E1, one place is certain again | Is followed again |
| R2 | After E2, the structure is whole again around the watched lines | Is followed again |
| R3 | After E3, the page is back and one place holds the same text | Is followed again |

1. The start is the version with the same blob ID, else the same SHA-256 among the 24 versions nearest in time. Without one, the passage is searched together with the text around it: in the last version before the choice and the next five, then from the newest back.
2. After an end every new version is compared with the last certain one. After `ambiguous` any certain place counts, after `removed` and `replaced` only one with the same text.
3. A value belongs to the label above or before it: a heading, a line that ends in a colon or a question mark, a parent item, the name before its colon, the first cell of its row. It keeps its comment when it is replaced, also when the old value now stands under another label.
4. A copy pasted right beside its original makes both uncertain. Once the two differ, the comment is back on its own.
5. Until the history has been read, and after E4, the stored words decide: the recorded place, else `quote`, else what stands between `prefix` and `suffix`. At least 60 % of the words must be left, and the best place must lead clearly.
6. Versions come from Git: the page's commits under all its names, up to 24. A version above 2 MiB cannot be read. A device goes on from the last version it followed, known by commit and blob ID. When a merge makes that commit stand for another text, it starts again from the first version.

## Position hints

1. **Change range** moves a comment to another passage of its page. It needs the right to edit the page and also works on a resolved thread. The thread's owner or an admin writes a new `anchor`; anybody else writes a hint with `source: "selected"`, for at most 4,000 characters.
2. The newest choice counts. It retires the anchor and all older hints; a new `anchor` retires every hint.
3. Devices also write hints by themselves: `mapped`, 2 seconds after the member's own typing moved a passage, at most every 10 seconds for a thread; `confirmed`, when the owner's device has found the changed passage twice at the same place, 5 seconds apart, and no other device wrote a hint in the last 10 minutes. Both only for open threads, and only if the stored words do not already find the place.
4. A hint counts while its writer is a member who may edit the page. While the page's rights are not known, no hint counts and none is removed.
5. A device removes its own hints when the thread is deleted permanently, was given a new `anchor`, is resolved or packed. Any device removes a hint that is older than the newest choice, or than the new `anchor`, the resolution or the deletion; and after 30 days one whose device is unknown.
6. What a member chose is kept while the thread is resolved or packed. A thread that this device cannot see, or that is in conflict, keeps all its hints. A hint for an `anchor` that this device has not seen yet stays too.
7. A file above 16 KB, or dated more than a day ahead, is ignored.

```json
{
  "schema": 1, "topicId": "<uuid>", "writer": "bob", "device": "0a1b2c3d", "source": "selected",
  "anchorHash": "<sha256>", "at": "2026-12-23T08:00:00.000Z", "path": "Notes/Plan.md", "documentKey": "",
  "documentHash": "<sha256>", "textHash": "<sha256>", "from": 8, "to": 26,
  "quote": "We ship on Friday.", "prefix": "# Plan\n\n", "suffix": "\n\n## Risks\n"
}
```

## Drafts and sending

1. A draft belongs to its author and to its page or thread from the moment it is begun. Only this decides later, never the page or the account on the screen.
2. The page is known by its document ID, else by its path and by what the device knew then of the pages that had left it, committed or not (`api.moves.leftFrom`). **Send** goes to the page wherever it is now, and says so if that is another place. If the page is nowhere for certain, nothing is sent and the words stay. While a commit that touches the page has not been read, they go only to a page at the same path whose text is still what it was when the comment was begun. A page with the old name offers them with a warning. A page that was deleted is nowhere, also when another page has one of its names now; a page that was renamed and renamed back is still the same page.
3. If the page changed while the member wrote, the comment goes to the same words when they stand at one certain place. Otherwise it is refused and the words stay.
4. A comment has its ID before it is sent, so a second attempt never writes it twice.
5. A refused comment is back in its card with the reason. A refused reply is back in the reply box if that is empty; else it stays in the thread with **Retry** and **Edit**, as does a reply that was on its way when Obsidian closed. If the card or the thread is not on the screen, a notice offers **Open**, for a task or a decision a copy.
6. Words of a closed card are offered at the next selection that overlaps their passage, or, when the passage is gone, at the next comment on that page, which says so.
7. When another account signs in, open cards close. Their words, the notices about them and **Undo** wait for their author.
8. An edit of a comment that somebody changed meanwhile shows the new version and asks once more. If the comment was deleted, saving brings it back; if it was deleted permanently, the words go into the reply box.
9. The device keeps 64 drafts with 200,000 characters, and as many unsent replies and edits. Drafts from before this start give way first; what does not fit waits in memory, and the member is told.
10. Orbit Sync does not reload Orbit Comments for an update while a card holds words, something is being sent, words cannot be kept, or a notice about them is open (`hasUnsavedWork()`).

## Deleting and undo

1. **Delete** marks a comment `deleted`: its words are hidden, its replies stay. **Delete permanently** hides a comment with everything below it through a [deletion receipt](journal.md#deletion-and-restore), also when the page is gone.
2. Whoever deleted can take it back in place for 8 seconds, in every view.
3. After that a deleted comment with replies stands as **This comment was deleted**, with **Restore** for its author and admins. One without replies is no longer shown; the request `comment.state` brings it back, and `journal.restore` undoes a permanent deletion.

## Reactions

1. A member has one reaction to a comment: `like`, `dislike` or, after taking it back, `neutral`. Deleted comments take none, resolved threads do.
2. If two devices of a member chose differently, the reaction does not count until the member decides.

## Comments by agents

1. An agent writes with the rights of the member on this device. `agent` holds `harness` and `model`, 1 to 40 characters each, without `@` and line breaks. A request that names authors, an actor or an owner is refused.
2. A selector names the passage: a quote with `prefix`, `suffix` or `occurrence`, a start and an end, lines, a heading, a structure, or the page. If it fits several places or none, it is refused, with up to 10 candidates in the message. Nothing is guessed.
3. Agents do not comment on pages in the archive.

The [bridge reference](../agent-bridge-reference.md) has the requests `comment.threads`, `comment.thread`, `comment.select`, `comment.post`, `comment.reply` and `comment.state`.

## Mentions

The same rules hold in comments and in notes.

1. `@` with the login, the name or an alias of a member mentions this member, in capital or small letters. A name with a space needs braces: `@{Alice Chen}`.
2. `@all`, `@everyone` and `@所有人` mention every member.
3. Chinese text may follow without a space; the longest known name counts.
4. A name that two members share mentions nobody. An unknown name that can be a GitHub login counts as that login.
5. Code, math, links, addresses, hidden comments and `\@` mention nobody.

## Edit history of a page

1. The history is the page's commits in Git, also those under its earlier names, without merges: the newest 100, then up to 300. It says when it stops there.
2. Commits of one member that follow each other are one change if less than 30 minutes lie between them, or if they belong to one editing session. The last look always divides them. The member is the login in the commit's noreply address.
3. New is what the member's last look did not contain, also an older edit that arrived later. Own changes are never new. Before the first look, new is what came after Orbit first asked on this device.
4. A look counts for one account, page and device: when the history has been read in its tab, or when the button for it has been on the screen beside the page.
5. A version above 1 MiB is not compared.
6. A comment stands at the version it was written on, by blob ID, else by its time.

## Errors

| The member reads | When |
| --- | --- |
| **The passage changed while you were writing. Select it again; your text is kept.** | [Drafts](#drafts-and-sending), rule 3 |
| **The page you wrote this for was moved, replaced or deleted. Nothing was sent; your text is kept.** | Drafts, rule 2 |
| **Save the source before capturing a comment.** | What was typed in the page has not reached its file within 4 seconds |
| **Identity or view changed. Recapture the passage; your text is kept.** | Another account signed in, or Orbit Identity started anew, before the comment was sent |
| **Not saved. Your draft is kept; review identity, source and thread revisions before retrying.** | Any other refusal of a new comment |
| **This topic changed while you were writing.** | The thread or the answered comment has changed since the reply was begun. **Review latest topic (keep draft)** accepts the new version |
| **This comment changed while you were editing it. Compare your text with the latest version, then save again.** | Drafts, rule 8 |
| **What you are writing in comments cannot be kept on this device right now. Send it, or copy it before you close Obsidian.** | Drafts, rule 9 |

The diagnostics name the cause: `comments.action-failed`, `comments.read-failed`, `comments.place-failed`, `comments.follow-failed`, `comments.hints-write-failed`, `comments.thread-failed`, `changes.read-failed`.

When a comment request of an agent is refused, nothing was written, and the code says why: `CONFLICT` when the comment, its thread, its page or the own reaction changed after it was read, or the thread is resolved; `FORBIDDEN` when the operator may not do it; `NOT_FOUND` when the comment or the quoted passage does not exist (`detail`: `ORBIT_COMMENT_SELECTOR_NOT_FOUND`); `INVALID_ARGUMENT` when the request itself is wrong, such as a quote that stands at several places (`detail`: `ORBIT_COMMENT_SELECTOR_AMBIGUOUS`).

## Interface

Other plugins use `app.plugins.plugins["orbit-comments"].api`, version 1. Every load makes a new one.

| Name | Gives |
| --- | --- |
| `renderDiscussion(parent, options)` | Draws a thread. `options` needs `owner`, `topicKind` (`task`, `decision` or `document`) and `topicId`. The function it returns removes the thread; it has `open`, `close`, `refresh`, `reply`, `focus`, `count` and `editing` |
| `openDiscussion(options)` | Goes to the thread if it is on the screen, else draws it in `container` or `anchor` |
| `reveal({ topicId, commentId, leaf })` | Opens the page of a thread at its passage, in a `tab`, `split`, `window` or the `current` pane. Gives `{ ok, status }` with `attached`, `moved` or `detached` |
| `openThread({ topicId, path, commentId, leaf })` | The same, with the thread in the sidebar |
| `open({ path, topicId, commentId })` | Opens a page, or a thread as `reveal` does |
| `topics({ path, member, text })`, also named `query` | The discussions of pages, tasks and decisions |
| `threads(filters)`, `thread(id)`, `threadsRevision()` | The threads on pages as `comment.threads` gives them; a text that differs when one of them has changed |
| `capture`, `add`, `edit`, `remove`, `resolve`, `react`, `changeRange`, `reattach` | The writes, with the versions of [Threads](#threads), rule 4. `reattach` also moves a thread to another page |
| `reactions(id)`, `displayQuote(id)` | The counts and the member's own reaction; the passage as Markdown |
| `canChangeRange(id)`, `startRangeChange(id)` | Whether the member may change the range; begins it |

What `open`, `reveal`, `openThread`, `threads`, `thread` and the writes refuse, they refuse in the language of the interface: the error has the sentence as `memberMessage`, and the `code` if there is one.

| Event | Says |
| --- | --- |
| `orbit-comments:ready`, `orbit-comments:unload` | The API can be used; it must not be used any more |
| `orbit-comments:changed` | A comment, the place of one or the account has changed |
| `orbit-comments:open-thread` | Sent by others: does what `openThread` does |
| `orbit-history-source:changed` | The history comes from another source, or can be read now |

- Identity has one place for the comment service. `registerCommentsProvider(factory)` takes what `factory` returns, ends the service before it, and gives a function that takes it out again. While Orbit Comments is off, `api.comments` is `null`: comments can be read from the journal, and every `comment.*` request is refused.
- The versions of a page come from the newest source that `registerHistorySource(app, source)` was given. `source.versions(path, { blob, hash, at, locate, binding }, { base, after, limit })` gives `{ base, start, versions, more, total }`, the oldest first, with `text: null` for a deleted page, or `null` for E4.

### The two editions

The Team and the Personal edition share the interface of the comments, `Obsidian/orbit-core/comments/`. What differs comes from an adapter. The plugin extends `CommentsCorePlugin` and has `this.adapter` before `onload`; code that runs without the plugin installs it with `useEdition(adapter)` before the journal is read. The Team's is `TEAM_ADAPTER`. Where its fields are not enough, an edition overrides a method of the class, such as `watchChanges`.

| Field | Gives | Without it |
| --- | --- | --- |
| `service(app)` | The API with the comments, or `null` while it is not ready | No comments |
| `connect(plugin)` | Registers the comment service; sets `plugin.service` and `plugin.unregister` | |
| `can(action, record, actor)` | Whether the member may write in the discussion of a task or decision | Everybody may, unless the record has a conflict |
| `text(key)` | The words about people and roles, and those that name a plugin of the edition or its shared workspace, in English | The neutral ones in `DEFAULT_TEXTS` |
| `catalogs` | The translations. The text of an error is shown only if one of them has it | A general message |
| `edition` | `team` shows logins with `@` at the marks in the text | Without `@` |
| `host` | The plugin whose language setting counts | Obsidian's language |
| `after`, `warming(app)` | Phases of the start that the views wait for; whether the host still starts | The views start at once |
| `events` | What refreshes the parts `thread`, `sidebar`, `posted`, `service` and `legacy` | `orbit-comments:changed` |
| `touches(detail)`, `carriesPayload(event, detail)` | Whether a change of the store can concern comments; whether an old event only repeats one | Every change refreshes |
| `excluded(path)`, or `store` | Pages that take no comments: by a rule, or as the folders of the store | All pages take them |
| `archived(path, app)`, `hidden(path)` | Pages without margin and marks | None |
| `followPath(app, path)` | Where a page is now, for the sidebar | The sidebar waits |
| `loadSettings()`, `saveSettings(values)`, `settingsTab(plugin)`, `deviceKey` | The settings, their tab, and the key for **Show resolved threads** | `data.json`, no tab, `orbit-comments-show-resolved` |
| `openHistory(path)`, `changesOf(path)`, `changesSince(path)` | The edit history; its changes as `{ all, others }`; the time of the last look | No button for the history |
| `start(plugin)`, `stop(plugin)`, `follow(plugin)` | Run at the load and the unload; follows the layout of the store | |
| `board`, `purge` | `false` hides the way to the Board, or **Delete permanently** | Both are there |

1. `service(app)` gives `version: 1`, `getActor`, `get`, `list`, `refresh` and `comments`, also `version: 1`, with `document`, `location`, `query`, `pathThreads`, `revision`, `canWrite`, `capture`, `add`, `edit`, `resolve` and `refresh`.
2. Everything else may be missing and then hides its part: reactions, **Undo**, **Change range**, permanent deletion, packed and unreadable comments, names and pictures of people.
3. Code in this folder requires neither the journal, the rights, the layout of the store, a catalog nor Git, and asks Identity and Orbit Sync only through the adapter. No text there names a plugin that only the Team edition has; `rule-comments-core` checks it.

## Older builds

- Comments from builds before 0.1.0-dev.18 have no `authors`, `origin` and `range`; their owner counts as author. Those builds do not know the fields: from the first such comment on they read nothing new and refuse every write.
- Builds up to 0.1.0-dev.22 forget the range that a member chose when its thread is resolved or packed.
- Builds up to 0.1.0-dev.22 keep how far a thread was followed in another format. After the update each device follows every thread once more from its start.
- Builds 0.0.2 and 0.0.3 do not know `selected` and show the old passage.
