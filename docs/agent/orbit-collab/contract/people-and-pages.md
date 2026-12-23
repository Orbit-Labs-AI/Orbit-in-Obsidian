---
added: 2026-12-23
---

# People and pages

English | [简体中文](people-and-pages.zh-CN.md)

How Orbit knows who its member is, what a member's card and folders are, which properties a page has and who writes them, and what the team records about a page outside its text, such as its permission. Orbit Identity does this work and answers the other plugins. Who may do what stands on the page [rights](rights.md). The [guide for members](../../../human/en-US/orbit-collab/pages.md) explains what they see.

Source: `plugin.js`, `dialogs.js`, `team-admin.js` and `guide.js` in `Obsidian/orbit-identity/src`; `identity-extension.js`, `page-people.js`, `note-attribution.js`, `people-drawing.js` and `member-folders.js` in `Obsidian/orbit-collab-core`; `people.js`, `properties.js`, `document-metadata.js`, `document-facts.js`, `document-store.js`, `document-records.js` and `document-owners.js` in `Obsidian/orbit-core/collab`; `Obsidian/orbit-core/node/git-config-stamp.js`

## Records

| Record | Place | Written by | Goes |
| --- | --- | --- | --- |
| Member card | The journal: `member`, with the login as its ID | The member's device | Never |
| Folders of a member | `<login>.json` in `memberFolders`, and `orbit-member-folder.json` in each of the folders | Identity | Never by itself |
| Logins from the roster page | `members` | Identity | Never |
| Properties | The front matter of the page | Members, agents and Identity | With the page |
| Shared record of a page | `<YYYY-MM>/<login>--<device>.jsonl` in `tasksDb` | The device it names | Never |
| State of the guide | Account state, `onboarding.v1`; local storage, `orbit-guide` and `orbit-guide-progress` | The device on which it was seen | Never |

The page on the [store](store.md) gives the path of each place.

## Who the member is

1. The member is the login in the GitHub noreply address that Git has for this vault as `user.email`: `<number>+<login>@users.noreply.github.com`, also without the number. The login counts in lower case. Any other address names nobody, and there is no other place to enter a login.
2. The vault has to be the top folder of its Git repository.
3. The login says who wrote something. It proves nothing: whoever can change Git's configuration can take another name.
4. Git is asked at the start, when the window gets the focus and the configuration has changed, with **Refresh identity**, and before a dialog publishes a card or creates a note. `identityStamp` notices the change: by the size and the times of the configuration files of the repository, the worktree, the user and the system, and of all files that these include.
5. At the start the login of the last session counts at once if the stamp is the same. Git is asked once more when the start is over.
6. Without a login nothing is written in anybody's name. In a team vault, which has `sync.json`, `access.json` or `protection.json`, the pages are read-only then.

### While Git cannot say

1. A Git command that fails or takes more than 5 seconds says nothing about the member. As long as the stamp is the one of the last answer, that answer stays: the login, the rights and the open editors.
2. When the files have changed, or no answer is known yet, there is no login until Git answers.
3. In both cases Git is asked again after 5 seconds, 30 seconds and 2 minutes, and then every 5 minutes. Only a vault without a repository, in which no login was ever found, waits for the next focus.
4. The stamp is taken before and after the question. If it has changed in between, somebody may just have switched the account, and Git is asked again, up to 3 times in all. A write that waits for the answer, such as a new note, is refused and does not go out under the old name.
5. An answer without a GitHub noreply address ends the login at once.
6. The diagnostics get `identity.read-failed` once for each reason; `kept` says whether the login stayed.

## Members

1. Once the login is known and the journal is read, Identity writes the member's card if there is none. Its `label`, the alias, is the login at first.
2. Only the member's own device changes the card. The old alias then joins `aliases` and stays there for good, so that a mention by it still finds the member.
3. An alias has 1 to 60 characters: letters, digits, spaces, `_`, `-` and `.`. It begins with a letter or digit and does not end with a space or a dot. It must differ from the login, the alias and the earlier aliases of every other member, whatever the letter case and width. `all`, `所有人` and `everyone` stand for everybody and are refused.
4. When two devices have changed the card in different ways, it counts for nobody, and the folders stay as they are, until the member has chosen an alias.
5. `getMembers()` names everybody with a card (`joined: true`), and the logins of the roster page that have none (`joined: false`). The roster page is the Markdown page that `rosterSource` in `scope.json` names; of its tables Identity reads the logins that stand in backticks in the first column. A roster gives nobody a card or a right.
6. A member has the same colour everywhere: the logins in alphabetical order take turns through 10 colours.
7. The admins are the `maintainers` that Orbit Sync has verified, or those in `sync.json` where Orbit Sync gives no answer (the page [team files](team-files.md)). When that file cannot be read, the last known list stays, and Identity reads it again every 5 seconds.

### Member folders

```json
{
  "schema": 1, "login": "alice", "token": "<uuid>",
  "folders": {
    "member": { "path": "团队/Alice (@alice)", "pending": null },
    "weekly": { "path": "团队/Alice (@alice)/周报", "pending": null }
  }
}
```

1. A member has two folders, one for tasks and one for weekly reports. The settings `memberRoot` and `weeklyFolder` say where a new one is made, as a rule with the name `<alias> (@<login>)`. Folders that exist do not move when the settings change.
2. Identity makes the member's own folders at the start, with `个人看板.md` and `任务与待办.md`, and those of another member when somebody gives them their first task.
3. A folder belongs to a member when its `orbit-member-folder.json` has the login and the `token` of the record above. Identity never takes over a folder without this file, whatever its name, nor a `个人看板.md` that it did not write.
4. A folder that was moved is found by this file, except in hidden, private and archived folders, and the record is corrected: by the member's device, or by a maintainer's for all others. If two folders have the same file, Identity stops and changes neither.
5. After a new alias the member's own device renames the folders whose names end in `(@<login>)`, with Obsidian's own rename, so that links follow. The alias itself is refused when a new name is taken or excluded, or while an earlier rename is not finished.
6. Otherwise the alias counts at once and the folders follow. They wait while Obsidian does not update internal links by itself or has not read the links of every note, and while a page that links into them is closed to the member or lies in an excluded folder. Open notes are saved first. Identity tries again after 15 seconds, then after twice the time, at most every 5 minutes.
7. `pending` holds a creation or a rename that has begun. After an interruption the next try finishes it.
8. When `scope.json`, the settings of Identity or Obsidian's excluded files leave out these folders, nothing is made there, and the status names the rule.

## The seven properties

| Property | Holds | Orbit writes it |
| --- | --- | --- |
| `added` | The day on which the page was made | In a new page |
| `updated` | The day of the last change | In a new page, and when the text or the people change |
| `Author` | The logins of all who wrote the page; `agent` for an agent | For who makes the page and who edits its text |
| `Owner` | The login of the member in charge | For who makes the page, and at a hand-over |
| `Agent` | The agents that worked on the page, such as `Pi · Opus 5.5` | As an empty list; agents enter themselves |
| `Reviewer` | The logins of those who review the page | In a new page, for who makes it |
| `Types` | What the page is, from `PAGE_TYPES`, such as `Plan` or `Meeting` | As an empty list |

1. A page that people read is complete with all seven, also a member's task pages (kinds `human` and `member-board`). An `agent-file`, a page in a folder of the agents or in the agents' section of Split View, needs only the two dates.
2. An empty `Author` is an answer: nobody is known. An owner is never guessed from `Author`, nor a date from the file.
3. `Owner` names one member, never `agent`. If it is missing or no login, the page has no owner.
4. Orbit keeps no other property in a page: the rest stands in the [shared record](#the-shared-record-of-a-page) or in the journal. Only a document task has more (the page [tasks](tasks.md)).
5. People and other plugins may add any property. `editor-width` sets the width of the page's text, from 0 to 100.

### How properties are written

1. `plan` works out the new properties. It changes only what stands between the two `---` lines; the text below stays byte for byte. The closing line can also be `...`. Blanks and tabs behind it do not matter, as in Obsidian from 1.16.2 on, and are left out when Orbit writes the properties (`closesFrontmatter` in `orbit-core/markdown/frontmatter.js`). A line that Orbit writes ends like the first line of the properties.
2. The properties that Orbit knows come first, in the order of `ORDER`. All others follow with their lines as they were, last those that Orbit cannot read.
3. In those that Orbit knows a date becomes `YYYY-MM-DD`, a list has one entry in each line, and a login is in lower case without `@`. One that is empty goes unless the page must have it.
4. A value that cannot be read with certainty, such as `11/10/2026` or a name that is no login, stays as it was written.
5. Nothing is written when a property stands there twice, when a line is no property, when there is a comment, except behind a property that Orbit does not know, in an Excalidraw drawing, and with more than 2,000 lines of properties. The member is told the page and the reason.
6. **Normalize document properties** puts one page in order and fills in a missing `updated` from `added`. **Normalize all document properties** lists what it would change and lets a maintainer apply it. What else is missing is only named.
7. A maintainer's device tells Obsidian the types of these properties once in a session, so that it suggests them in this spelling.

### New pages

1. A page is the member's when Obsidian or a plugin made it on this device (`Vault.create`) and Git did not know its name. What a pull, an import or another program brings in is not.
2. It gets the properties that it lacks, an `agent-file` only the dates. A page that names an author already, in whatever spelling, stays as it is.
3. If the text has no properties, they stand in it from the first moment as a rule; otherwise they come 1.5 seconds later. What a template takes out again within 5 seconds is added once more.
4. As long as Identity is not ready, for example while the journal or Split View is loading, it tries again 10 times, every 1.5 seconds, also when the page is renamed meanwhile. After that the status names the page until somebody has added the properties.
5. There are none in hidden, private and archived folders, in those that the settings or Obsidian exclude, in the store, in task pages and drawings, where the member may not create a page, and while `autoAttributeNewNotes` is off.
6. `document.create` makes a page for an agent: `Author` is `agent`, `Owner` the member for whom it works. With `authorship: "operator"` the member is the author instead. What the content itself names stays; an `agent-file` keeps no people.

### Who edited a page

1. An edit counts when the member types, pastes, moves or deletes text below the properties, in an editor that has the focus. Changes of the properties do not count, nor do those by Orbit Sync or another plugin.
2. Identity remembers the text from before the first edit. 1.5 seconds after the last one it compares. If the text differs, the login joins `Author`, and `updated` becomes today.
3. When the text is again as it was, for example after an undo, this is taken back. If nobody has changed the properties since, they are as before, byte for byte; otherwise only the member's own entry and the date go.
4. A new comparison begins when the page was closed, after 30 minutes without an edit, with another account, and when the text was changed from outside, for example by a pull.
5. The write waits up to 20 seconds while the member composes with an input method or the cursor is in the properties, and up to 2 minutes while the focus is in the Properties panel. After that it comes with the next edit.
6. Only the date changes in an `agent-file` that has properties, in a page that `scope.json` leaves out, and while `Author` holds something that is no login. In the last case the status names the page.
7. Nothing changes in the places of rule 5 under [New pages](#new-pages), in templates, where rules in force keep the member out, and in a page whose own permission does, in force or not.

### Changing the people of a page

1. The fields in the page and the requests `document.author`, `document.authors`, `document.reviewers` and `document.owner` do the same. What was typed is saved first. If a pane still shows the text from before a pull, the change is refused.
2. In the moment of writing the account, the page at this path, its owner and the rights are checked again. If one of them has changed, nothing is written.
3. From a picker only what the member added or took away is applied. Whoever a colleague added meanwhile stays.
4. Only members can be added, and `agent` to `Author` alone. A person who has left the team stays until somebody takes them out.
5. A hand-over is written into the shared record first and then into the page. So a restricted page is not open for a moment.

## The shared record of a page

| Field | Holds | Without a record |
| --- | --- | --- |
| `permission` | `team`: everybody may edit; `participants`: the owner, the editors and the assignees; `owner`: the owner alone | `team` |
| `editors` | At most 100 logins | Nobody |
| `priority` | `none`, `low`, `medium`, `high` or `urgent` | `none` |
| `assignees` | At most 100 logins | Nobody |
| `waiting` | Those whom only an earlier owner had assigned; they may not edit a restricted page | Nobody |
| `decisionId` | A decision that belongs to the page | None |
| `documentId` | The ID of the page as a whole, written when something first refers to it | None |

Every change is a line. A device appends only to its own file, and each device works out the record from the lines of all.

```json
{
  "schema": 1, "eventId": "<uuid>", "kind": "doc-meta", "op": "update",
  "doc": "<uuid>", "path": "Notes/Plan.md",
  "at": "2026-12-23T08:00:00.000Z", "seq": 1, "actor": "alice", "device": "<device>",
  "after": "<32 digits>", "gone": "", "patch": { "permission": "owner" }
}
```

- `op` is `update`, `move` (with the old path in `from`), `owner` (a hand-over, with `from` and `to`), `delete` or `restore`.
- `doc` is the ID of the record. `after` is the beginning of the SHA-256 of the line that the writer had seen last. `gone` is the commit with which an earlier page of that name went away, `""` if there was none.
- `ahead` stands in a line only while Git still has another page at `path` than the writer's device: `{ "head": "<commit>", "to": "<path>", "by": "<login>" }`. `head` is the last commit that the device had read. `to` is where that other page had gone, `""` if it was deleted. `by` is the member.

### Reading

`readDocument(app, path)` is the one way to read. It gives the fields, the `owner` from the page's `Owner`, a `revision` that changes with the answer and is `""` without a record, and the `state`:

| `state` | When |
| --- | --- |
| `loading` | Identity is starting, the records have not been read to the end yet, the admins are not known, or Obsidian has not read the properties of a page that somebody restricts |
| `ready` | Afterwards |
| `absent` | Identity is off; only the page itself counts |

1. While the `state` is `loading`, `permission` is `owner`. Whoever forgets to look at the state refuses too much, never too little.
2. While the maintainers' file cannot be read, pages without a restriction are `ready`; the others stay `loading` with `waitingForAdmins`.
3. After the first complete reading a failure takes nothing back. The last answer stays, and the records are read again after 2 seconds, then after 10, then every 60. What a pull brings counts as a whole or not at all.
4. A line that is cut short or damaged is left out and reported once (`documents.lines-skipped`). A `permission` that this build does not know counts as `owner`.
5. When Obsidian cannot read the properties of a page, for example because one stands there twice, the owner that was known last stays in charge, or else the one that the text names without doubt. If there is none, a restricted page is open to the admins only.

### Saving

1. `saveDocument(path, patch, { revision })` reads the records again, checks, and answers when the line is on the disk.
2. It refuses when the account has changed, when the page is no longer at `path`, when `revision` is no longer the current one, without the right to the change, and with a field or value that is not valid.
3. A choice of `participants` or of its editors also records the assignees that were shown. An assignment that nobody in charge has seen gives no right. Every line with `assignees` also says who still waits.
4. A rename or a deletion counts on this device at once. If the disk refuses its line, it is tried again after 2 seconds, then after 10, then every 60, and once more when Identity is unloaded.

### Whose lines count

A line counts only in a file with the login of its `actor`. Nothing that somebody says about themselves is a proof: where the lines leave more than one answer, the one that opens least counts.

| Line | Counts from |
| --- | --- |
| `permission`, `editors` | The page's owner and the admins; an earlier owner, for the time before they handed the page on |
| `owner` | Whoever hands the page on, or an admin |
| `assignees`, `waiting`, `move`, `delete` | Whoever could edit the page at that point |
| `priority`, `decisionId`, `documentId`, `restore` | Everybody |

1. An earlier owner can only narrow. Every way in which the page may have come to its present owner is worked out by itself, and the strictest result counts. So nobody opens a page by claiming that it was once theirs.
2. A restriction therefore stays when the page changes hands. An editor whom an earlier owner took out stays out, and one whom only the earlier owner let in waits until the new owner names them. A hand-over by an admin changes nobody's right.
   - An assignee whom only the earlier owner had chosen moves to `waiting`. No function that decides about rights reads this list. The page and its to-dos stay on that member's lists, marked on the Board and in the page's permission dialog.
   - They are an assignee again when the owner or an admin confirms them there or makes them an editor, when somebody who may edit the page assigns it to them, or when the page is opened to the team.
3. The next change of `permission` or `editors` records both as the page showed them, and that settles it. An admin who limits somebody else's page to its participants always records the editors shown, so these stay when the page changes hands.
4. An owner who was entered by hand starts anew: what the earlier one had set no longer counts.
5. With more than 200 possible ways the page counts as `owner` until its owner or an admin chooses again.
6. A line stands behind the one that it names in `after`, whatever the clocks say. Only between other lines the time decides.
7. A line counts by the role that its author had when they wrote it, not by today's list of admins. Where nobody can tell the role, the line can close a page and never opens one.

### How the record follows its page

1. A rename in Obsidian writes a `move` on that device. A rename by Git, by an agent or outside Obsidian is found in Git's history (the page [lifecycle](lifecycle.md)).
2. A record belongs to the page that had the name when the line was written, not to the name. A new page with the old name begins without it.
3. `gone` tells the two apart without a clock, and `ahead` does it for a rename that is not committed yet ([Which page it is](lifecycle.md#which-page-it-is), rule 4). Where `gone` is missing, the times decide.
4. As long as the renamed page has not arrived on a device, the page at the old place keeps the record there. So a restriction is never open in between.
5. A deletion through Orbit writes `delete`, and the next page of that name begins without the record. When the page itself comes back, `restore` brings back the record with its `documentId`.
   - A deletion counts for nothing when somebody else renamed the page at the same time and it lives on under the new name, whether it was renamed in Obsidian or by Git. Once it is deleted there too, the record is closed.
   - A new page that looks like the deleted one, so that Git reports a rename, does not get its record.
   - A page that was deleted and written anew before the next commit is one page to Git. When it is renamed outside Obsidian later, it has the record again.
6. The lines cannot tell a page that was made anew after a deletion from one whose `Owner` was changed by hand. If an admin had restricted it, the restriction stays until the owner or an admin changes it.

When Orbit Sync commits, it asks the same rules about the committed lines (`foldDocuments`; the page [team files](team-files.md)).

## The guide for new members

1. The guide opens by itself for a member whose card is less than 1 day old, and in a vault whose team file names no maintainer. It waits for the first cycle of Orbit Sync.
2. For all others `onboarding.v1` becomes `existing`, and nothing opens.
3. The value is `shown` while the guide is open, and `done` or `dismissed` once it was closed. A guide that was never closed opens again at the next start. This holds for all devices of the account.
4. The path of the guide, the stops of the tour that were seen, and the choice to work alone stay on the device.

## Errors

| The member reads | When |
| --- | --- |
| **The Git configuration changed while Orbit was reading it. Orbit reads it again in a moment.** | While Git cannot say, rule 4 |
| **Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.** | A write without a login |
| **This alias belongs to another member or matches their login or a historical alias. Choose a unique alias.** | Members, rule 3 |
| **Folder rename pending: {error} Orbit retries automatically.** | Member folders, rule 6 |
| **Folder ownership cannot be proved. Existing handwritten folders are never adopted: {path}** | Member folders, rule 3 |
| **The properties of {path} were left as they are because of {reason}. Fix them by hand.** | How properties are written, rule 5 |
| **Orbit could not add properties to {path} in time. Your note is safe; add the properties by hand.** | New pages, rule 4 |
| **This note was moved or replaced, or your account changed, before the change was saved. Nothing was changed; open the note and try again.** | Changing the people, rule 2 |
| **Document permissions are still loading. Wait a moment and try again.** | A write while the `state` is `loading` |
| **This note's priority or permission changed meanwhile. Review the current values and save again.** | Saving, rule 2: `revision` |
| **Only the owner can change permissions.** | Saving, rule 2: the right |

A request gets the code `NOT_READY`, `FORBIDDEN`, `CONFLICT`, `NOT_FOUND` or `INVALID_ARGUMENT` with it.

## Interface

Another plugin takes `app.plugins.plugins["orbit-identity"]?.api` anew for each action. `version` is 1. After an unload `api` is gone; one that somebody kept names no member and refuses with `NOT_READY`.

| Name | Gives |
| --- | --- |
| `getActor()` | The login of the member, or `null` |
| `getMembers()`, `membersReady()`, `membersRevision()` | The members with `id`, `label`, `aliases` and `joined`; whether the list is complete; a number that rises with each change |
| `admins()`, `isAdmin(login)` | The admins; whether the login, or else the member, is one |
| `refresh({ identity: true })`, `currentRefresh()` | Asks Git and reads the journal again; the reading that is under way |
| `problems()` | What Identity's status lists, as texts |
| `deviceId()`, `build` | The ID of this device, for this session only if the local storage cannot keep it; the build |
| `preferences()`, `memberRoot()` | The language of the suite; the folder for new member folders |
| `renderPerson()`, `personColor()`, `pickMember()`, `pickMembers()`, `openMember()` | A member's circle and colour; the pickers; the member on Board |
| `properties` | The functions of `properties.js`; `plan(text, { path })` finds the section by itself |
| `request()` | The [requests of agents](../agent-bridge-reference.md) |
| `access`, `moves`, `documentLifecycle`, `references`, `reviews`, `comments`, `workspace` | Parts with a page of their own: [rights](rights.md), [lifecycle](lifecycle.md), [reviews](reviews.md), [comments](comments.md), [tasks](tasks.md) |

The [journal](journal.md) describes the functions for its records. For the shared record of a page a plugin takes `readDocument(app, path)` and `taskStoreOf(app)` from `document-store.js`; the second gives `saveDocument`, `ownerChanged`, `documentRemoved` and `documentReturned`.

| Event | Says |
| --- | --- |
| `orbit-identity:loaded` | `api` is there. The journal is not read yet |
| `orbit-identity:changed` | The login, a problem, the admins, the members or a setting has changed, or Identity is unloaded. A focus alone sends nothing |
| `orbit-documents:changed` | The shared record gives another answer for `paths`, or for any page if `paths` is `null` |
| `orbit-access:changed` | The rules, the admins, the login or a shared record have changed: ask `access` again |
| `orbit-identity:preferences`, `orbit-language:changed` | The language has changed |

`startupScheduler(app).when(step)` waits for a step of the start: `identity:actor`, `identity:journal`, `identity:workspace` or `identity:reminders`. A step is reached also when its work has failed. An unload takes all four back.

## Older builds

- Up to 0.1.0-dev.16 a page had its owner in `orbit_owner`, its reviewers in `orbit_reviewers`, and `origin: agent` for an agent's page. Orbit still reads them where the new property is missing. `document.normalizeAll` with `final: true` moves them once for the whole vault; a page without an owner then gets the first member in `Author`.
- Still older are `orbit_author`, `author`, `authors`, `agent` and `agents`. They are folded into `Author` and `Agent` when Orbit next writes the properties, unless a value is no login.
- Up to 0.1.0-dev.19 the fields of the shared record stood in the page, as `orbit_permission`, `orbit_editors`, `orbit_priority`, `orbit_assignees`, `orbit_decision` and `orbit_document_id`. Each still counts as long as the record has no value for it.
- 0.1.0-dev.20 to 0.1.0-dev.22 write lines without `doc`, `after`, `gone` and `ahead`, which still count, and read all lines. They keep nobody out of a page by them.
