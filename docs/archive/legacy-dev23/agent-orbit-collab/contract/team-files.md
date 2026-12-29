---
added: 2026-12-23
---

# Team files

English | [简体中文](team-files.zh-CN.md)

What only the maintainers change in a shared vault: the team's settings, plugins, rules and sidebars. On every device Orbit Sync decides whose version of such a file counts, and what happens to a change that may not go out. Who may do what in all plugins stands on the page [rights](rights.md). The [guide](../../../human/en-US/orbit-collab/maintainers.md) explains the work of a maintainer.

Source: `Obsidian/orbit-sync/src/config-policy.js`, `Obsidian/orbit-sync/src/config-sync.js`, `Obsidian/orbit-sync/src/config-publish.js`, `Obsidian/orbit-sync/src/held-files.js`, `Obsidian/orbit-sync/src/trust.js`, `Obsidian/orbit-sync/src/engine.js`, `Obsidian/orbit-sync/src/engine-access.js`, `Obsidian/orbit-sync/src/page-ways.js`, `Obsidian/orbit-sync/src/access-guard.js`, `Obsidian/orbit-sync/src/layout-sync.js`, `Obsidian/orbit-core/collab/team-rules.js`, `Obsidian/orbit-core/collab/own-places.js`, `Obsidian/orbit-core/collab/kept-settings.js`

## Records

These files belong to the team. `<config>` is Obsidian's folder, usually `.obsidian`. `Tools` may be spelled as in the [table of agent folders](store.md#agent-folders).

| File | Holds | Written by |
| --- | --- | --- |
| `Tools/obsidian/sync.json` | The maintainers; what each plugin shares; views for the start | A maintainer, by hand |
| `Tools/obsidian/plugins/<id>.json` | The shared settings of a plugin | Orbit Sync on a maintainer's device |
| `Tools/obsidian/layout.json` | The sidebars and the ribbon | Orbit Sync on a maintainer's device |
| `Tools/obsidian/protection.json` | Protected paths; the private folder | A maintainer, by hand |
| `Tools/obsidian/access.json` | Owners and edit rules of folders, see [rights](rights.md) | Orbit Identity, for a maintainer |
| `Tools/obsidian/projects.json` | The [bindings](projects.md#bindings) of Orbit Projects | Orbit Projects, for a maintainer |
| `Tools/obsidian/registries.json` | Lists of files that Orbit keeps current, see [lifecycle](lifecycle.md) | A maintainer, by hand |
| `Tools/obsidian/collaboration-plugins.json`, `Tools/obsidian/team-plugins.json` | The approved builds | A maintainer, by hand or with a script |
| `Tools/obsidian/allowed_signers` | The maintainers' SSH keys | A maintainer, by hand |
| `app.json`, `appearance.json`, `core-plugins.json`, `community-plugins.json` in `<config>` | Obsidian's settings; the plugins in use | Obsidian on a maintainer's device |
| `plugins/<id>/`, `themes/<name>/`, `snippets/<name>.css` in `<config>` | Builds, the theme, the snippets | A maintainer's device |
| `.gitattributes`, in any folder | How Git treats files | A maintainer, by hand |

These files stay on the device:

| File | Holds | Goes |
| --- | --- | --- |
| `config-state.json` in Orbit Sync's plugin folder | The maintainers this device knows; the shared settings as last agreed; the member's own appearance | Never |
| `.git/orbit-sync/trust-cache.json` | What this device has checked | When it no longer fits; it is built again |
| `.git/orbit-sync/signers-pin.json` | Which `allowed_signers` this device trusts | Never |
| `.git/orbit-sync/held-config.json` | Settings and builds that are [kept back](#what-a-device-keeps-back) | Entry by entry |
| `.git/orbit-sync/protection-last.json`, `.git/orbit-sync/access-last.json` | The rules read last, on a member's device | Never |
| `.git/orbit-sync/kept/<UTC time>/<path>` | Versions that were put aside | At a clean-up, after 30 days |
| `.git/orbit-sync/held-merges.json`, `.git/orbit-sync/held-since.json` | [Held changes](#held-changes): what is still to be merged; since when | With the held change |
| `.git/orbit-sync/access-audit.json` | How far the [audit](#the-audit) has come and what it found | Never |
| `.git/orbit-sync/private-moves.jsonl` | What moved to the private folder | Above 1 MiB, the oldest lines at a clean-up |

## Whose version counts

1. The maintainers are the GitHub logins in `maintainers` of `sync.json`; everybody else is a member. Orbit Identity names the login of the device. Without it, a GitHub noreply address in Git's `user.email` does.
2. A version of a team file counts when its author was a maintainer at that point of the history. The list comes from the commits before it, never from the working copy. What a maintainer wrote still counts after they have left the list.
3. The first `sync.json` counts when it names its own author. A device remembers this beginning. Another one, for example of a second vault that is merged in, changes nothing there. If somebody else committed the first list, a device that knows the maintainers begins with the first version that one of them saved with their own name in it, provided that the list it knows follows from it. In such a vault, a `protection.json` or `access.json` that no maintainer has saved yet only adds to what is protected, in the version that stood there at this beginning. What it restricts waits on the device, for `protection.json` also every new top-level folder, and the status names the file. If the device already knows edit rules, those apply instead of the committed ones. This ends when a maintainer saves the file.
4. To take somebody on or off, a maintainer commits `sync.json`. What counts is whom the commit adds or removes, not the whole list: a name that a member had written into the file before is not approved with it. A maintainer's own version that had no effect, because it was unsigned or could not be read, is passed over in this comparison.
5. When two versions are merged, the changes of both sides count, and a removal wins over an addition that did not know of it. Whoever was taken off stays off; somebody whom they had taken on before they could know is in charge. The merge itself adds or removes only a name that differs from all its sides, and only when a maintainer made it.
6. The list is never empty. A change that would take off the last maintainer does not count, and two maintainers who take each other off both stay.
7. So the names in `sync.json` can differ from the people in charge. The status then names those in charge and asks one of them to save the file with exactly these names; after that, the list can be changed again. No device brings back a version with other names by itself.
8. A merge approves nothing that a member wrote, also when a maintainer's device merges by itself. A maintainer who merges a member's branch and rewrites the file in that merge approves it, unless both sides had changed the file. A merge of a `.json` file that only joins what maintainers wrote counts whoever made it. Where two of them had changed the same place, the version counts that a maintainer's merge kept. A member's merge that keeps one of their versions and leaves out another one does not count.
9. When a member has changed a team file, every device goes on with the last version that counts; of `sync.json`, with the last one that names the people in charge, if there is one. When several versions that count stand beside each other, a `.json` file is used with all their changes, under the names of the version chosen by this rule. If two of them contradict each other in a setting, the newer one counts for the whole setting; for other files, the newer version counts. The status names the setting or says that it is the whole file. Such a joined version is only a Git object on the device until a maintainer's device commits it. A maintainer's device also brings that version back for the team, at most 3 times for a file and session. Only `allowed_signers` and the lists of approved builds stay as the member wrote them, without effect. A maintainer who then changes a list of approved builds approves all that stands in it; for `allowed_signers` see [Signatures](#signatures).
10. On a maintainer's device the file on the disk counts, so an edit applies there before it is committed. A version that does not count never stays there: after each pull, at the start and when the maintainers change, the device puts the last version that counts in its place. What an unfinished pull has already written does not count yet; until the branch has moved, the committed version does.
11. An invalid `sync.json`, or one with a newer `schema`, leaves the maintainers as they were. No shared setting is applied until it can be read again.
12. If a device cannot verify the first list, because the history was replaced or a shallow clone ends before it, the maintainers it knows stay in charge and the rules read last stay in force. A device that knows nobody applies no setting. For it the committed rules and the list `FALLBACK` can only forbid: a change that they restrict and a new top-level folder wait, other notes sync, and the status says once what to do.
13. While the login is unknown, changes of team files and protected paths wait. After at most 2 minutes the team settings apply all the same; the changes go on waiting.
14. Without `sync.json` there are no maintainers. Then `protection.json` and `access.json` have no effect, and nobody checks who changed `<config>`.

## Signatures

1. While `allowed_signers` lists a key, a maintainer's change of a team file counts only with an SSH signature by a listed key. The line of that key names the author by e-mail address, login or GitHub noreply address.
2. Any other signature counts as none, also the one that GitHub gives to a commit made on its web pages. An unsigned change in a maintainer's name has no effect, but no device takes it back for the team. The notice says that the signature is missing.
3. Each device pins the version of `allowed_signers` that it trusts. A later version counts there only if it follows the pinned one and a key of the version in force has signed it; then the pin moves on. A key that was removed signs nothing more.
4. What maintainers committed before the first pinned version needs no signature.
5. When a maintainer and the team changed `allowed_signers` at the same time, the maintainer's device joins the two only if every change on the other side is signed with a key that its own version lists. Otherwise its own version stays, and a [conflict record](sync.md#conflict-records) holds the other one, so a foreign key is never admitted by a merge that the device signs by itself.
6. When the file at the tip of the branch lists a key that is not in force, because its change does not count, the status of a maintainer's device names the key and who wrote it. A change of the file that keeps such a line stays on that device until the line is gone or the maintainer has chosen **Trust this key** for that version.

| `how` | The pin comes from |
| --- | --- |
| `first-use` | The only first version by a maintainer, on a device without a pin |
| `activation` | The first version, which this maintainer's device has signed itself |
| `advance` | A fingerprint that the member entered beforehand |
| `confirmed` | A version that the member chose |
| `advanced` | A signed change of the version pinned before |

7. If a device cannot choose, no maintainer's change after the start of the signatures counts there until the member confirms a key; notes go on syncing. This is so when unrelated first versions stand side by side (`ambiguous`), when no version lists the pinned key (`unmatched`), and when the pinned version or the pin itself cannot be read (`missing`).
8. On a maintainer's device Orbit Sync signs its commits when the team requires it, when it cannot find out, or when `commit.gpgsign` is set. If Git cannot sign, for whatever reason, changes of team files stay on the device together with their conflict records, and everything else goes out without a signature. It counts as such a failure when Git writes the same commit without a signature. Git has 30 seconds to sign. Orbit Sync tries again after a minute, after a slow attempt only after ten times as long (five minutes at most, however long the computer slept meanwhile), and at once when Git's settings for signing change; then the waiting changes go out by themselves. The status and one notice name the key; the status does so only as long as the running engine finds that Git cannot sign. `allowed_signers` itself goes out only with a signature; a merge that cannot be signed keeps the device's own version, as in rule 5.

## Shared settings

```json
{
  "schema": 1,
  "maintainers": ["alice", "bob"],
  "plugins": {
    "orbit-board": { "policy": "shared", "local": ["layout.width"] },
    "orbit-sync": { "policy": "keys", "keys": ["remoteHeadProbe"] },
    "obsidian-git": { "policy": "local", "defaults": { "autoPullOnBoot": false } }
  },
  "startup": [{ "view": "orbit-notify-inbox", "place": "right" }, { "file": "Home.md" }]
}
```

| `policy` | The team shares |
| --- | --- |
| `shared` | Every setting except those under `local` |
| `keys` | Only the settings under `keys` |
| `local` | Nothing, as for a plugin that is not named |

1. `keys` and `local` name settings by their path, with dots. `defaults` fill in what a device has not set, with every `policy`.
2. A setting that a maintainer changes on their device goes into `plugins/<id>.json` and out with the next commit. Changes of two maintainers are joined field by field; a list counts as one value.
3. On a member's device the shared values go into the plugin's `data.json`, and what a maintainer removed goes. Settings that are not shared stay. A shared setting that the member changes goes back, and a notice says so. `data.json` itself is never committed.
4. A setting is never shared when its name stands for a program or a secret, or when its value is a path on this device. Such a value belongs to the device: it stays in `data.json`, also as an entry of a list or as a field of such an entry, and neither changes nor removes what the team shares under that name. When the team removes an entry, its fields go with it. The status names secrets and paths. A `sync.json` that names a program in `keys` or `defaults` is invalid.
5. A plugin with `onExternalSettingsChange()` takes the settings at once. Any other is loaded again, as for a [new build](#builds).
6. When a plugin has changed a value back 3 times within an hour, Orbit Sync leaves this setting alone and names it.
7. A settings file that is no valid JSON stays as it is, here and in the vault. An empty one counts as none: when the first `plugins/<id>.json` could not be filled at once, the next look at the settings fills it.
8. The views and files in `startup` open once in a session, if they are not open. `{login}` and `{alias}` stand for the member.
9. What stands in the `data.json` of a plugin that is not installed on a maintainer's device is no change of the maintainer: the file follows `plugins/<id>.json`, and settings that are never shared (rule 4) stay in it. After an installation the device takes the team's values first, also when the plugin was turned on at once and saved its defaults. From then on the maintainer's changes count again.

## Obsidian's own settings

| In `<config>` | On a member's device |
| --- | --- |
| `app.json`, `core-plugins.json` | The team's version. A change is undone, without a copy; a notice names the file |
| `community-plugins.json` | The same. Orbit Sync turns on what the list names and turns off every other plugin but itself |
| `appearance.json` | The team's version with the member's own changes on top. **Use the team's appearance** drops them |
| `types.json` | Everybody may change it |
| A theme or snippet of the member's own | Stays on the device. The team shares the active theme and the snippets that are on |
| Anything else, such as `hotkeys.json` and `workspace.json` | Never leaves a device, not even a maintainer's |

1. On a maintainer's device Orbit Sync keeps a block in `.gitignore` that lets just these files through. The text around it stays.
2. If the same change comes back 3 times within 10 minutes, Orbit Sync stops undoing it for up to 10 minutes.
3. A member's `.gitattributes` goes to the kept folder, and the team's version comes back.
4. Obsidian keeps the first three rows in memory and saves them with a delay, also once after every start. Before Orbit Sync changes files in the vault, it lets Obsidian finish such a save. So what Obsidian read before a pull never goes out as a change of this device.
5. When a new list of plugins has arrived, Obsidian's own list follows before Orbit Sync checks the builds and turns plugins on or off. What somebody turns on or off in the meantime changes the new list.
4. Whatever Orbit Sync writes in `<config>` replaces the file in one step, and only while it holds what Orbit Sync has read. So a quit leaves the old file or the new one, never half of one. A change that cannot be undone yet, because another program has the file open, waits and is listed under **Not synced**.

## Builds

A build is the `main.js`, `manifest.json` and `styles.css` of a plugin. The two lists of approved builds have the same form; only `assets`, the SHA-256 of each file, counts:

```json
{
  "schema": 1,
  "plugins": {
    "orbit-board": {
      "assets": { "main.js": "<sha256>", "manifest.json": "<sha256>", "styles.css": "<sha256>" }
    }
  }
}
```

1. A device takes a pulled build when a maintainer wrote it and, if a list names the plugin, every file matches.
2. From a maintainer's device go only builds of plugins in `community-plugins.json`, and Orbit Sync itself. A build of a listed plugin waits until the list names exactly these files. Meanwhile a change of its entry in the list waits, too, so both leave together.
3. No older build of a listed plugin goes out by accident: when its files all come from one earlier commit, a maintainer's device puts the approved ones back. To go back to an older build, change its files and the list together.
4. A new build is loaded when nobody is disturbed: 5 seconds without a key or a click, no dialog, menu or unsent text, no sync and no other work that holds Orbit Sync. A plugin whose view is in front or that has unsaved work waits. One plugin follows the other, Orbit Identity first and Orbit Sync last.
5. If a new build does not start, the one that ran before comes back, on this device only, until the next update or another version of Obsidian.
6. Orbit Sync's own update waits beside the running build and is written right before its reload, or at the next start. When the team goes back to a build that does not know which [files of a pull](sync.md#a-pull) are still to come, it waits until those files are here, and the status names them. A newer build never waits for them.
7. A plugin that does not answer within 30 seconds is named, and the others go on.

## What a device keeps back

A device can keep a version of a setting or build that differs from the team's. `held-config.json` says why:

| Reason | When | The device keeps | Ends when |
| --- | --- | --- | --- |
| `untrusted` | No maintainer wrote the new version | The maintainers' last version | A maintainer commits one |
| `manifest` | The list of builds names other files | The build it ran, else the listed one | List and files agree |
| `unverified` | Git cannot say who wrote it | The version from before the pull | The check succeeds |
| `load-failed` | The build does not start here | The build it ran | The next update comes, or another version of Obsidian runs |
| `waiting` | It is Orbit Sync's own update | The running build | Orbit Sync loads again |

1. Each entry is judged again at the start, at every sync and after every pull, so it ends by itself.
2. A kept file is neither committed nor undone. The status lists it under **Not synced**.
3. Of a plugin file that no maintainer ever committed, the device keeps the version it had, also when Git did not know the file yet, and also when Obsidian quits during the pull. If the file is new to the device, it moves to the kept folder, so that Obsidian cannot load it. A build whose commit was made on this device stays, also after `git pull --rebase`. Any other file of this kind stays where it is, neither applied nor shared.
4. A failed check deletes no file, turns off no plugin that runs and stops no note.
5. A change that a maintainer makes to a kept file on their own device wins: a build goes out, a setting is merged with the team's newer version.
6. A maintainer's change of a setting that cannot go out yet, because Git cannot sign it or the login is unknown, stays where it is and in use. A pull merges into it only what counts, setting by setting. Where another maintainer changed the same setting, the waiting value stays, and one [conflict record](sync.md#conflict-records) for each such setting goes out with it: the value both started with, and the version that counts with the name of its author. A later pull renews that record instead of adding another.
7. While `held-config.json` cannot be read or saved, changes of settings and builds wait and notes go out. The start goes on without it. Its check of the running plugins follows with the first sync that can read the file, so a build that was taken back does not run on. A damaged one is renamed, and the device checks the team files once more.

## Protected paths

```json
{
  "schema": 1,
  "paths": ["AGENTS.md", "Guides/", "Memory/", "Tools/"],
  "allow": ["Memory/Members/{login}/"],
  "topLevel": true,
  "gitHook": false,
  "privateFolder": "私有"
}
```

`paths` and `allow` each hold at most 200 entries of at most 200 characters. An entry that ends in `/` is a folder with everything below it, any other entry one file. Letter case does not count. `{login}` in `allow` stands for the member's login; while it is unknown, such an entry allows nothing. A path is protected when an entry of `paths` matches it and none of `allow` does.

1. On a maintainer's device nothing is protected.
2. On a member's device a change to a protected path is never committed. Orbit Sync copies the member's version to the kept folder and then brings the committed version back. A new file in a protected place moves to the kept folder. If a page of the member's own has moved to a protected place, also under the name of a page that is there, it comes back to its old place.
3. When the copy fails, or the file changes meanwhile, the file stays as it is, uncommitted, until the next sync.
4. While Git cannot read the rules, those read last apply, also after a restart. If the file is damaged or has a newer `schema`, the maintainers' newest version that can be read applies. Without any, the built-in list `FALLBACK` does. In all these cases changes to protected paths wait where they are: not committed, not restored.
5. No `protection.json` means no protection. Rules that Git could not read are read again after 1 minute, then after 5, then every 15.
6. A file that was restored 3 times within 10 minutes, or that comes back with a text this device has restored before, stays uncommitted until the committed version changes. Otherwise a tool that keeps writing the file would fill the kept folder.
7. With `topLevel`, a member's new file or folder at the top of the vault stays uncommitted, and a top-level folder that a member deleted or renamed comes back.
8. When a member moves a file to a place where it may not go, the file comes back at its old place as well, whatever name and text it got there. This and rule 7 begin with an entry in [`pull.json`](sync.md#records): until a file is back, its deletion never goes out, even if writing it fails or Obsidian is closed.
9. With `gitHook`, a `pre-commit` hook on members' devices refuses a `git commit` that touches a protected path or, with `topLevel`, adds something at the top. Merges, cherry-picks and reverts pass, because they carry other people's changes, and so does a commit whose `user.email` is a maintainer's address or has a maintainer's login or name before the `@`. A hook that somebody else installed stays, and so does a set `core.hooksPath`.

## The private folder

1. `私有` at the top of the vault never leaves a device, whatever `.gitignore` says, nor does the folder that `privateFolder` names. While no version of the rules can be read, new files in a top-level folder that the team does not have wait, because it may be the private one.
2. With `privateFolder`, Orbit Sync moves files that Git ignores to `<privateFolder>/<path>`, so that they do not stay behind when the team moves a folder. It looks for them at the start, after a pull that deletes files, and at **Sync now**. It only renames, and only to a place that Git ignores.
3. Keys and `.env` files, hidden files, `node_modules` and the like, and temporary files of other programs stay. A file that is open waits 5 minutes.
4. A folder that holds only system files afterwards is removed.
5. Only `private-moves.jsonl` holds names; the status and the diagnostics hold numbers.
6. No shared record names a page in one of these two folders or in a place that Git ignores. `own-places.js` alone says which places these are (`has`, `learn`), and every writer asks it: page settings, tasks, comments, votes, reviews, history, lifecycle, the [sections of Split View](split-view.md#history) with their history, and the [open tabs](#the-layout) of an account. Another plugin asks through Identity (`api.places`); without Identity only `私有` is known, and Orbit Sync reads the rules and asks Git itself. A page that Git cannot judge, because it lies behind a linked folder or inside another repository, counts as one that stays on the device; the other pages still get their answer. While the rules or Git give no answer, nothing is written; a rename waits and goes out later.
7. For the team, a page that moves there is deleted: its settings get a `delete` line for the old path. On this device `orbit-kept-settings` in the local storage says which settings are its own. When the page comes back from there in Obsidian, a `move` line without `from` gives them back to it.
8. A page there takes no settings, comments or reviews, and no task or vote can link to it; the member is told why. A task that was linked to it before keeps the last name that the team knows; if Obsidian writes the new name into the line of links that Orbit made for the task, Orbit takes it back at once. Links that members wrote are Obsidian's. Deleting it in Obsidian is not recorded.

## Held changes

While `access.json` has `enforce` on, a member's device commits only what the member may change. The page [rights](rights.md) says who may change what. The device reads the rules at every check, also when it has nothing to commit yet. The rest is held:

1. The file stays exactly as the member wrote it and is left out of the commit. Every sync judges it again, so it goes out by itself once the member has the right or `enforce` is off.
2. Folder rules count, and so do the permission and the editors of a page, as the committed records have them. A right belongs to the page that Git has under this name. A rename that is not committed yet neither takes it along nor gives it to the page that has the name on this device.
3. The [store](store.md) is not judged, except that a device cannot change the page records of another member. The attachment index `Attachments/清单.json` is not judged either.
4. A change goes out all the same when each difference is one of these:

| Change | Condition |
| --- | --- |
| A decision block put in or taken out | The decision is the member's own. Whoever deleted the decision can take the block out, too |
| A step of a review | The review would take this step from this member |
| Links that follow a rename | The member may make this rename and made it within the last hour |
| `orbit_notify_round` raised by 1 | The member may send the mentions again |
| An edit of a member's Board page | The page is one that Orbit Board writes. Only its own member can create it |

5. A change that also holds anything else stays as a whole (`mixed`). A change of only the line ends or the byte order mark stays, too.
6. While the login is unknown, a change to a restricted folder or page waits (`account`). A device that cannot read the rules and never has holds every change outside the store (`unread`). While the commits that moved, added or deleted a page have not been read, a change to this page waits too.
7. Rules that cannot be read or are damaged are replaced as in [Protected paths](#protected-paths), rule 4. Damaged rules without an older version hold nobody. The next rule that a maintainer saves in Orbit replaces an empty `access.json` if Git's history holds no rules; any other damaged file has to be repaired first.
8. A pull never writes over a held file; the team's change is merged into it. Where both changed the same words, the member's text stays. The conflict record waits on this device as long as the change stays, whatever keeps it, and leaves in the same commit; if the record cannot be written, the change stays too. A file that the team deleted or moved stays as a new held file.
9. The member can ask for the right (**Ask to edit** creates a task for the owner) or discard the change; their version goes to the kept folder first.
10. A page and its way stay together (`page-ways.js`). Both ends of a move are held as one change, and so is every page that took over a name from another one of them: if `a` became `b` and `c` became `a`, then `a`, `b` and `c` wait as soon as one of them is refused. So the team never loses a page whose new place waits, and never gets a closed page as an open copy under its new name. New text under the name that a held page left waits too.
    - The way is known from what Obsidian reported, also after a restart. For renames by another program it is the text that tells: the same bytes, or at least half of the lines. What was once found stays on record as long as the change is held. A copy of a page that is still at its place is no move.
    - `because` names the refused path for a page that is not refused itself. When the member gives the closed page its old name back, the others go out. Discarding one of them discards all.
    - What the team changes in one of these pages goes into it at the place where it stands on this device.

## The audit

1. Devices with older builds and people who use Git by hand can commit what the rules refuse. After each pull a maintainer's device judges the members' new commits by the rules that were in force when they were made.
2. It lists the newest 50 that crossed them, under **Commits that crossed the edit rules**. Nothing is taken back.
3. A device begins with its first pull, not with the old history.

## The layout

1. A change of the sidebars on a maintainer's device goes into `layout.json` after 4 seconds: which views stand where, and which ribbon buttons show in which order. Sizes, collapsed sidebars and the chosen tab belong to each device. A panel that shows a page, such as the local graph, goes without the page: its state leaves out `file` and `path`, and its title is the type of the view.
2. On the other devices a new layout comes at the next start of Obsidian, or at once with **Apply now** or **Apply team layout**. A running session is never rebuilt by itself.
3. Applying waits for a running sync. It is refused while something is dragged or unsent text is open outside a note.
4. A maintainer's device that has not taken the team's newest layout does not write its old one back.
5. The open tabs belong to the account, in the [account state](store.md#account-state). When another computer has newer ones, the status offers **Open those tabs**; they never open by themselves. Tabs of pages that stay on the device are left out ([The private folder](#the-private-folder), 6). While the rules or Git give no answer, no tabs are saved, and Orbit Sync asks again after 2 minutes.

## Errors

| The member reads | When | The file |
| --- | --- | --- |
| **These files are managed by the maintainers; your changes were saved to {folder}. To change them, contact {maintainers}.** | Protected paths, rule 2 | The committed version |
| **New top-level files and folders are not synced ({paths}). Only the maintainers add them; contact {maintainers}.** | Protected paths, rule 7 | Stays, uncommitted |
| **Team settings are managed by {maintainers}; your change to {file} was undone.** | Shared settings, rule 3; Obsidian's own settings | The team's version |
| **{path} was changed by @{login}, who does not maintain the team settings; the maintainers' version was put back.** | Kept back, `untrusted` | The maintainers' version |
| **Two changes by maintainers contradict each other in {path} ({settings}); one of them is in use. Save the file again if the other one should count.** | Whose version counts, rule 9 | The joined version |
| **Orbit Sync could not check who wrote {path}; this device keeps the version it ran before the pull until it can.** | Kept back, `unverified` | The version from before the pull |
| **{plugin} was updated on this device but does not match the team manifest; update the manifest before sharing the build.** | Builds, rule 2 | Stays on the maintainer's device |
| **{count} of your changes are not synced: you have no permission to change them there. See the sync status.** | Held changes | Stays, uncommitted |
| **{path} is invalid ({detail}); team settings are not applied until it is fixed.** | Whose version counts, rule 11 | Unchanged |
| **Orbit Sync cannot verify the team settings yet; no changes were made. Try again shortly.** | `NOT_READY`: a plugin asked before the check was done | Unchanged |

The diagnostics name the cause, for example `sync.config-held`, `protect.kept`, `protect.unreadable`, `access.unreadable` and `trust.signers-ignored`.

## Interface

| Name | Gives |
| --- | --- |
| `teamSettings(id)` | `managed`, `editable`, `maintainers`, `local`, `policy` and `keys` for a plugin. When it changes, the workspace gets the event `orbit-sync:team-settings` |
| `readTeamFile(name)` | The version of `projects.json` or `registries.json` that counts; `null` when there is none |
| `wroteAsMaintainer(login, line)` | Whether somebody was a maintainer when they wrote this line of the page records (the page [people and pages](people-and-pages.md)): `true`, `false`, or `null` when nobody can tell. `line` is the start of its hash, as in `after` |
| `replaceTeamFile(adapter, path, expected, next, options)` | Writes a team file in one step, only if it still has the text that was read; in `Obsidian/orbit-collab-core/team-file.js` |
| `onExternalSettingsChange()`, `hasUnsavedWork()` | What a plugin offers so that it takes settings without a reload, and is not reloaded in the middle of work |
| `status()` | `kept`, `heldAccess`, `heldTotal`, `accessNotes`, `accessError`, `crossed`, `privateSort`, `teamLayoutPending`, `accountTabsPending` |
| `sync.access`, `sync.signers` | The held changes and the audit; the pin. See the [bridge reference](../agent-bridge-reference.md) |

## Older builds

- The builds of 0.0 know neither `protection.json` nor `access.json`.
- Builds before 0.1.0-dev.18 do not pin `allowed_signers`.
- Builds before 0.1.0-dev.23 take the whole list of maintainers from the newest version by a maintainer, also from a merge. After a hand-over that met another change they can have no maintainer and refuse every update, and a maintainer's device on such a build can write an older list back. So update the maintainers' devices first.
- Builds before 0.1.0-dev.23 do not know which files of a pull are still to come and would send the old ones. So a device goes back to such a build only when none is missing.
- Builds before 0.1.0-dev.23 also take `projects.json` and `registries.json` from a member, and forget at a restart what they kept back. A device that comes from such a build takes over what it finds and checks every team file once.
