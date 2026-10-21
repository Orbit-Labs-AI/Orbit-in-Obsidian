# Orbit Identity

English | [简体中文](README.zh-CN.md)

Local GitHub attribution, a shared member roster, and the journal/Markdown service for Orbit collaboration in desktop Obsidian. **0.0.2 is unreleased. Update Orbit Identity, Orbit Board, Orbit Decisions, Orbit Comments and Orbit Notify together.** This is attribution, not authenticated identity or a role system.

## What it does

- Reads the vault repository's effective Git `user.email`. Only GitHub noreply addresses select an actor; there is no manual-login or display-name fallback.
- Automatically self-registers the current actor with their login as the initial alias. **Enabling Identity with a valid actor can write shared records.** Click your name in the status bar, or run **Edit my alias**, to change your alias: it is the name teammates see and @-mention, and old aliases keep resolving to your login. While something needs attention, the status bar opens **Identity and members** instead.
- Optionally reads a shared roster source without assigning roles or registering other people as if they had joined themselves.
- Shows each member as a locally generated circle with the alias's first Chinese character, the initials of its first two words, or the first two letters of a one-word alias (FHGS → FH), in a stable member color that avatars, mention pills and comment underlines share in every Orbit plugin. Highlights member @mentions in Live Preview, Source mode and Reading view; Live Preview shows the alias, and clicking a mention opens that member's Board. `@all`, `@所有人` and `@everyone` mention every member and show as one accent-colored `@所有人` / `@All` pill. Member pickers and `@` completion match aliases, logins and old aliases. Unambiguous member aliases resolve to stable logins; duplicate/ambiguous aliases never select a person. No remote avatars are fetched.
- Defaults the suite UI, including error messages, to Simplified Chinese, with a device-local **Language** setting for English. Creates guarded member/weekly folders named `<alias> (@<login>)` with a personal board and task document. Saving a new alias renames your own managed folders automatically, with links updated; if a rename must wait, the status bar shows the folders as pending and Orbit retries on its own.
- Attributes eligible new human notes from captured `Vault.create` intent with dates, canonical `Author` contributors and a separate `orbit_owner`, without people tags. The **New attributed note** dialog (title, folder and authors) does the same and then adds the co-authors you chose; Agent `document.create` defaults to `Author: []`. It does not infer authors from filesystem imports, Git checkouts or existing documents.
- Labels an allowed note with a priority and an editing permission in the **Document priority and permission** dialog (command **Set document priority and permission**, **Set priority and permission** in the file and editor menus). When the active note has a priority or a restricted permission, a status-bar badge shows a colored dot, the priority and a lock for a restricted permission; its tooltip reads "Priority: … · Permissions: …", and clicking it opens the dialog.
- Provides a device-local reminder inbox, persistent status count and new-item status hints for the current actor, without automatic reminder Notice popups; with Orbit Notify enabled, the inbox opens in Notify. Shared data must reach this device through your external sync; reminders are not remote delivery.
- Hosts the comment service slot that [Orbit Comments](../orbit-comments/README.md) fills. Identity itself contains no comment service or comment UI.
- Shows no popups for routine or background events: problems stay in the status bar and diagnostics, and errors of an open dialog appear inside it. Its dialogs share one layout: a header, sections with small titles, problems as banners with the fix in one line, and a footer with one primary button.
- Hosts the shared **Orbit UI kit** in its stylesheet (buttons, tinted chips, cards, the dialog layout, property lists and form fields), which Board, Decisions, Comments and Notify use; keep Identity enabled with them.
- Supplies API v1, a deterministic watched-folder scanner, derived indexes and append-only history. Journal refresh runs every **5 seconds** and on window focus; focus also rereads Git identity. Refreshes share one in-flight operation.

## Requirements and installation

- **Obsidian desktop 1.5.0+**, a local filesystem vault that is the Git repository root, and Git available to Obsidian's process. Mobile is unsupported. Missing identity makes collaboration writes unavailable.
- **Node.js 22.19+** for building and offline checks; no package downloads or npm runtime dependencies. Obsidian supplies its host API. Bash is needed only for the installer.
- Use the complete repository and matching plugin builds. `src/plugin.js` alone is not installable. Optional Tasks/Bases integration is described in [Orbit Board](../orbit-board/README.md).

From the repository root, build the collaboration plugins, then install Identity into an authorized disposable vault:

```sh
node Obsidian/orbit-collab-core/build.mjs
cd Obsidian/orbit-identity
bash install.sh /absolute/path/to/test-vault
```

Disable the installed plugin or close Obsidian before replacing files. For a custom **existing** configuration directory, use:

```sh
bash install.sh /absolute/path/to/test-vault .custom-obsidian
```

The installer preflights the existing vault/configuration directory and regular build files, then copies only `main.js`, `manifest.json` and `styles.css` into `<config>/plugins/orbit-identity/`. It preserves `data.json` and other files, refuses linked configuration/plugin directories or distribution files, and does not build, enable plugins, edit Git/sync settings or touch notes/history. Copying three files is not an atomic upgrade.

Manual installation uses the same three files in `<vault>/<config>/plugins/orbit-identity/`. Preserve local configuration and installation links; use a stable copy rather than a branch-switching checkout. Enable **Orbit Identity** in **Settings → Community plugins** before Board/Decisions. Do not install into personal configuration just to validate source changes.

## Quick start and commands

1. Find your noreply address in GitHub's email settings and configure it yourself in the vault repository, for example:

   ```sh
   git config --local user.email "123456+your-login@users.noreply.github.com"
   ```

   The plugin never runs this configuration command. Both `login@users.noreply.github.com` and `123456+login@users.noreply.github.com` are recognized; ordinary email addresses are not.
2. Run **Orbit Identity: Refresh Git identity and collaboration records**. The status chip shows your avatar and `Orbit · <your alias>` (with **Folders pending** while a folder rename waits), **Set up identity**, or **Needs attention**; a dot on the avatar flags anything that is not ready. Click it or press Enter/Space: when everything is healthy it opens **My member card** with the alias field focused (Enter saves; an unfinished Chinese IME composition does not submit), otherwise **Identity and members**, which shows the problem and its fix. On startup, focus and every identity refresh, a valid actor automatically joins if their member card is missing; this is not membership approval or access control.
3. Review exclusions before working with notes. Use **Scan scope…** in Board's **More actions** (⋯) menu to choose scanner scope. Identity's local exclusions apply as an additional safety boundary.
4. Use an eligible native new-note action, **Create attributed Markdown note**, or the Agent `document.create` operation. Do not use attribution as a historical-author inference tool.

| Command under `Orbit Identity` | Behavior |
| --- | --- |
| `Open identity and collaboration status` | Open **Identity and members**: your identity card with the Git email state (**Recognized** or **Not set up**), problems as banners with their fix, the member list (**You** and **Not joined** chips; a row opens that member's profile), the **How identity works** setup steps with **Copy command**, **Refresh identity** and the primary **Edit my alias** (**Publish member card** or **Resolve card conflict** when needed). |
| `Refresh Git identity and collaboration records` | Reread Git identity and refresh events; if your member card is missing it joins, and it updates your managed member folders and files. No Git mutation or network request. |
| `Edit my alias` | Open **My member card** with the alias field focused. The alias is checked as you type, with the message under the field; earlier aliases show as read-only chips; **Save** stays disabled until something changed. Saving renames your managed folders; resolving alias conflicts requires separate consent. |
| `Create attributed Markdown note` | Open **New attributed note**: **Title**, **Folder** (an existing allowed folder, with suggestions; empty means the vault root) and **Authors** (you, plus anyone added with **Add**). It creates `<folder>/<title>.md` only when the folder exists and holds no note with that title, with the creator's `Author` and `orbit_owner`, then adds the chosen co-authors. |
| `Show my reminders` | Open the current actor's local inbox; open items or acknowledge reminders on this device. With Orbit Notify enabled, it opens Notify's inbox instead. |
| `Set document priority and permission` | For the active note, open **Document priority and permission**: priority for anyone allowed to edit it, permission and editors for its owner only. Also **Set priority and permission** in the file and editor menus, and the status-bar badge. |

## People and note attribution

The local actor always comes from Git, not a selected member or roster entry. **`Author` is the canonical list of GitHub contributors**, for example `Author: [alice, bob]`. **Add document author** and Agent `document.author` append a selected registered member without replacing existing contributors; adding an existing contributor does not duplicate them. This is an explicit, history-recorded edit, not an actor switch. **Add document author** is a "+" circle in the `Author` property row (or the note header) that appears only when you may edit contributors: without `orbit_permission`, only the note's owner may add authors. It opens the **Choose member** picker, which stays open while saving and shows a refusal inline.

**`orbit_owner` is separate, explicit ownership.** Being listed in `Author` never grants ownership or permission to change the ownership policy. Legacy scalar `orbit_author` is a read-compatibility fallback only when `Author` is absent; it supplies legacy ownership only if `orbit_owner` is absent too. An explicit **`Author: []`** means no attributed contributors: it prevents automatic actor attribution and does not fall back to `orbit_author`. Existing lowercase `author` / `authors` also block automatic attribution, but are not the canonical contributor field. There is no bulk author migration.

An alias is a display label, never a new account or evidence of authorship. Mention parsing retains heading/list context, accepts `@login`, unique `@alias` and `@{alias with spaces}`, and ignores protected literal syntax. Ambiguous names require explicit selection. Member controls show initials and an alias/login tooltip. The Properties decoration uses a header fallback where needed; it is not a guaranteed native custom-property API. Markdown `@` completion, in notes and in Orbit comment composers that use Obsidian's embedded editor, ranks prefix matches first and inserts ordinary `@Alias` text, or `@{alias with spaces}`; it does not trigger inside hidden, private or archived notes, or in a composer whose note is one of them. The text-area composer fallback has no completion.

`@all`, `@All`, `@所有人`, `@everyone` and `@{all}` mention every member, so the aliases `All`, `所有人` and `Everyone` are reserved, except as a member's own login. The picker's **@All** row (`@所有人` in Chinese, with the hint "Notify every member") inserts `@all`. It comes first for `@` alone and for a complete word such as `@all` or `@所有人`; for a partial word such as `@al`, members whose names start with it come first, so Enter never broadcasts by accident. A broadcast shows as one accent-colored pill; clicking it opens your own mentions on the Board. Only text that resolves to a member, or a broadcast, is highlighted. In Live Preview the alias pill shows the raw text while the cursor is on it; in Source mode, Cmd/Ctrl-click opens the member. Clicking a mention opens the Board filtered to that member. When Board is unavailable it opens the read-only **Member profile**, which a row of the member list in **Identity and members** also opens: avatar, alias and `@login`, **Also known as**, **Open tasks** and **Mentions** counts, **Open task list**, and **View on the board** while Board is enabled.

Automatic attribution is on by default, but requires all of the following:

- Identity captured a new `Vault.create` call while active, not merely a filesystem `create` event or a file-open event.
- The Markdown path is allowed and Git confirms it is **untracked**. A Git index lock delays the check; a provenance error does not select a fallback author.
- The note has no existing `Author`, `author`, `orbit_author` or `authors` property, including an explicitly empty value, and a valid local actor is available.

Creation intent is bound to the **actual created `TFile` and the actor captured at creation**, not just a path. It follows a rename only when the same file object is renamed to an allowed path, and is cleared on deletion or replacement. The actor must still match before attribution. Reusing a path for an external import cannot inherit the old file's intent or attribution.

Eligible new human notes receive `Author: [<actor>]`, a missing explicit `orbit_owner`, and missing local-calendar `added` / `updated` dates. **No `people/<login>` tags are added.** Existing tags and metadata are not a reason to infer ownership. There is **no blanket external-create hook or startup backfill**. Git checkouts, external imports, offline creations and existing documents are not relabeled from the current observer. Local plugins/importers using `Vault.create` are treated as local creators and should preserve originals and their authors. A captured API call is local creation intent, not proof of human authorship; agents should use **`document.create`** for a reliable, explicit creation route rather than writing a file externally and expecting attribution later. That API defaults to **`Author: []`**, not the operator's login: the operator is the audit actor, not an inferred contributor or owner. If authorship is unknown, leave it unknown.

The explicit creation command creates the note with attribution already present, for example:

```yaml
---
added: 2026-10-18
updated: 2026-10-18
Author: ["your-login"]
orbit_owner: "your-login"
---
```

The dates are local creation dates, not the fixed example date. The dialog checks the destination as you type and disables **Create** for an existing note ("This folder already has a note with this title.") or a missing folder ("The folder “{folder}” does not exist."); it never overwrites a note or creates a folder. Co-authors chosen under **Authors** are added after creation, one `document.author` write each; if one fails, a notice names that member and the remaining co-authors are not added. If opening fails after creation, a notice says that the note was created but could not be opened.

Agent `document.create` accepts frontmatter in `content`, preserves explicit canonical contributors (including `[]`) and ownership, adds missing dates and defaults `origin` to `agent`. It does not assign the operator as author or owner. A supplied legacy `orbit_author` is normalized into canonical fields only when their absence permits that fallback. `document.author` is **append-only, never a replacement**; it retains an evidenced legacy owner when introducing `Author`. Workflow `document.update` preserves `Author`, including `[]`; it records the operator as audit actor, not an appended contributor. Use `document.author` for an explicit contributor append. Agent request fields and guarded `document.update` behavior are defined in [CONTRACT.md](../orbit-collab-core/CONTRACT.md).

Whole-note execution requires an explicit **`orbit_kind: document-task`** opt-in. Assignees, execution status, due date and decision link live in `orbit_assignees`, `orbit_status`, `orbit_due` and `orbit_decision`, separate from contributors and ownership. Updates preserve the body and editorial `status: review`; neither that review marker nor a decision link infers completion or an outcome. See [Board's document tasks](../orbit-board/README.md#document-tasks).

## Managed member folders

With a valid actor, Identity automatically creates `团队/成员与分工/<alias> (@<login>)/` and `团队/进展汇报/周报/<alias> (@<login>)/` on startup and identity refresh, with no manual setup. The member folder contains a generated `个人看板.md`, linking to that member's Board Tasks view (`obsidian://orbit-board?…&member=<login>&panel=tasks`) and to the member's task document `任务与待办.md`, which is created right after the folders, not only with the first task. Both are Orbit-managed Board data (`orbit_kind: personal-board` / `personal-tasks`, `Author: []`, one neutral “由 Orbit 自动维护” line), not Agent prose, so new-note attribution leaves them alone. An archived copy is never read or restored; missing files are created fresh. If the shared scope, local exclusions or Obsidian's Excluded files cover them, the status bar names the rule to remove instead of failing silently; once it is lifted, the next refresh creates them. New Board/Agent tasks are blocks in that document under one heading per status: four core sections (To do, In progress, In review, Done) and auxiliary Backlog/Canceled sections. Changing a task's status on the Board moves its block under the matching heading.

Under each task, a readable line shows its parent task, assignees, priority, due date and a link back to the source document and heading. Comments on the task follow under `评论：` as a list, `@login · YYYY-MM-DD HH:mm：content` in time order, with replies indented. A deleted comment leaves the list at once, together with its replies; a comment that an older build only marked as deleted stays as `- （已删除）` while replies hang below it. These generated labels are always Chinese and times use team time (UTC+08:00), so every device writes the same bytes. Identity refreshes each changed comment list on the journal refresh; a failed update stays in the status bar and retries, never as a popup, and a manually edited comment list stops updating until reviewed. These vault data paths do not change when UI language changes. Earlier `Agent/collaboration/tasks/<uuid>.md` notes and legacy journal tasks remain readable; no blanket migration or author backfill occurs.

Alias updates use **`app.fileManager.renameFile`**, not filesystem moves, to let Obsidian update internal links. A rename requires Obsidian's **Automatically update internal links** option, a ready link index, proven managed ownership, safe allowed source/destination paths, the current actor and collision checks (including case/Unicode equivalents). Open notes do not block it: unsaved Markdown editors are saved first and the rename continues shortly after; open editors of private or excluded notes are never read. Hidden (dot) linking notes are skipped. A linking note in a private, archived or excluded path is never read either, but it blocks the rename until the rule changes; a readable linking note blocks it only when its explicit `orbit_permission` does not let you edit it. Saving the alias succeeds even when the rename has to wait: **My member card** shows "Alias saved." with the reason, the status bar shows **Folders pending** and Orbit retries on its own (after 15 seconds, then less often, up to every 5 minutes). Alias changes that arrive through sync are picked up the same way. Lasting blockers, such as unproven ownership, an existing destination or a protected path, refuse the alias change and explain why. Handwritten folders are never adopted or overwritten merely because their names match. Only the member may rename their managed folders after changing their own alias. Preserve `Agent/collaboration/member-folders/` ownership maps and folder markers; partial operations are not atomic transactions and require review before retrying.

## Local preferences and shared scope

The suite defaults to **Simplified Chinese**. Choose **English** in Identity's local Language preference; stored content, logins, protocol values and data paths remain unchanged. Reopen an existing dialog if its labels still show the previous language. The English control names below refer to English mode.

**Settings → Orbit Identity** opens with a banner naming the current identity or the problem, then groups its settings under **Identity**, **New notes**, **Reminders** and **Privacy**. The **Refresh identity**, **Identity and members** and **Edit my alias** buttons act at once. The stored preferences below apply only after **Save** in the **Save settings** row at the end of the tab; the row shows "Unsaved changes." until then, "Settings saved on this device." afterwards, and any error inline:

| `data.json` field | Default | Meaning |
| --- | --- | --- |
| `language` | `"zh-CN"` | **Language**: shared suite UI language on this device; `"en"` selects English. |
| `autoAttributeNewNotes` | `true` | **Automatically attribute locally created notes**: the provenance-gated new-note behavior above. |
| `remindersEnabled` | `true` | **Enable local reminders**: new-item status hints and their local `shown` receipt recording, not automatic popups. Disabling this leaves the inbox and pending count available, does not disable acknowledgement and changes no shared state. |
| `enableFolderAttribution` | `false` | **Attribute new notes from the folder menu**: adds **New attributed Markdown note** to allowed folder menus, which opens **New attributed note** for that folder. |
| `defaultFolder` | `""` | **Default new-note folder**: existing folder where **Create attributed Markdown note** starts; empty means vault root. |
| `excludedFolders` | `[]` | **Additional excluded folders**: one vault-relative folder prefix per line, blocked case-insensitively, at most 100. |

Absolute/traversing paths, hidden segments, invalid/control characters and non-Markdown destinations are rejected. Folder names `private`, `archive`, `archives`, `archived`, `私有`, `私人` and `归档` are protected at any depth, case-insensitively. Physical path checks also prevent aliases from reaching protected source folders or escaping the vault root. Obsidian exclusions are also honored when its ignore API is available. Add custom sensitive folders to local exclusions. Invalid local exclusion settings stop scanning/file operations rather than silently widening scope. **Archived content is absent for every Orbit plugin**: a path with an `Archive` segment or covered by Obsidian's Excluded files (such as TeamHub's `Archive/`) is never scanned, completed, commented, discussed or reminded about, and moving a source there drops its records at once. The protection is built in; do not add `Archive` to exclusions.

Shared scanner settings live in **`Agent/collaboration/settings.json`**, not `data.json`. **New scopes include all safe vault Markdown**; explicitly configured existing scopes stay unchanged. Defaults, used only while no settings file exists:

```json
{
  "version": 1,
  "rosterSource": "",
  "watchedFolders": [""],
  "excludedFolders": ["templates", "attachments", "tools", "memory", "guides", "materials", "collaboration", "Agent/templates", "Agent/attachments"],
  "maxFiles": 5000,
  "maxFileBytes": 1048576
}
```

Invalid shared scope remains blocking until the settings are repaired and successfully revalidated. Repeated scans/refreshes do not clear the failure or silently fall back to broader defaults; restore and review a removed settings file rather than using its absence to bypass scope.

Watched/excluded folders use vault-relative paths, not wildcards; the empty include prefix means the whole safe vault. Managed member task documents and earlier task notes under `Agent/collaboration/tasks/` are included independently of watched folders, still subject to protected paths and Identity/Obsidian exclusions. Other collaboration storage is not scanned as task input. The limits are fixed at 5,000 notes and 1 MiB per source file. Scanning recognizes Markdown checkboxes, mentions and request markers through deterministic rules, **not model/AI reasoning**. Candidates do not become tasks automatically. Explicit promotion creates a separate task in the canonical member document and **never rewrites the mention source**. Structural headings/lists and unambiguous aliases supply context, not inferred obligations.

To offer a shared roster, set `rosterSource` to an allowed Markdown path such as `People/Roster.md`. Only valid **backtick-quoted GitHub logins in the first table column** are read, for example ``| `example-login` | ... |``. Other columns, including any roles, are ignored. This produces roster suggestions and a derived `members.json`; it does **not** write self-join events on behalf of those logins. An absent source disables this feature; an invalid/missing/conflicted configured source is a diagnostic, not permission to guess members.

## Local reminders

Enable the optional [Orbit Notify](../orbit-notify/README.md) adapter for native macOS/Windows banners, a right-sidebar inbox and snooze using this same reminder service. Notify also reads the vault's Git history (read-only) and announces what other members did that concerns you, with the sender; while that works, it does not raise a second banner for the matching mention reminders. Synced records are evaluated locally; OS permissions/Focus control visibility. Notify quietly baselines existing work once per identity, then persists device-local deduplication receipts. Its banner preference is separate from Identity's status-hint preference. With Notify enabled, **Show my reminders** and the status count open Notify's inbox. `reminders.open` accepts a current reminder ID and opens its comment thread, topic or page, rechecking availability; comment-mention rows additionally identify the known `sender` and `commentId`. Unknown Markdown editors are never inferred from the observer.

Identity owns the shared suite's **ReminderService**. Run **Orbit Identity: Show my reminders** or activate the persistent **Orbit reminders: …** status count to open its local inbox. Each item offers **Open item** and **Acknowledge on this device**. Task and decision reminders open through Board and Decisions respectively, including comment mentions on a task or decision, and agent page reminders open the page. Document/range comment reminders require [Orbit Comments](../orbit-comments/README.md) for navigation. The `reminders.open` request instead opens a comment mention's thread inline when Orbit Comments is enabled, and otherwise its task or decision. There are **no automatic reminder Notice popups**. The `remindersEnabled` preference defaults to `true` and controls new-item status hints and their local `shown` receipt recording, not inbox availability, the pending count or shared task/decision state. Explicit-action error/validation Notices remain separate.

| Locally available item addressed to the current actor | Reminder behavior |
| --- | --- |
| Active assigned task or explicit mention/request | Assignment, mention or decision-request reminder; not automatic task acceptance. |
| Assigned task without a deadline | **Deadline needs confirmation**; no date is guessed or written. |
| Assigned task due within 3 days, including today, or overdue | **Due soon** / **Overdue**, with a new reminder key each local calendar day while applicable. |
| Assigned, nonarchived whole document with `status: review` | **Document review pending**, even when execution is done/canceled; editorial review is separate from execution status. Archived records are excluded. |
| Decision participation | Open eligible decisions without a valid active own ballot request a vote; draft owners get an action reminder, and expired open decisions remind the owner to review. No vote, close or outcome is inferred. |
| Another person's nondeleted, conflict-free task/decision/document comment mentioning the actor, including range topics | A comment-mention reminder using explicit logins, unambiguous aliases or a broadcast (`@all`). Document/range topics require the validated, currently allowed source binding of Orbit Comments' service and an unresolved, conflict-free root; without that service/binding, those reminders are omitted. No source reattachment or edit is inferred. |
| An allowed, nonarchived page with `origin: agent`, `status: review` and `orbit_reviewers` naming the actor | **Agent page waits for your review**; **Open item** opens the page. It disappears when a person removes `status: review`, and it replaces **Document review pending** for the same page. |

Reminders are recomputed from local indexed/journal data on collaboration changes, on front matter changes of pages with `orbit_reviewers`, and on a one-minute timer. Only the **current Git actor** receives this device's inbox; another member sees their own reminders only after shared data syncs to their device and Obsidian/Identity runs there. Conflicted records are not reminder evidence; with blocking settings/workspace/journal diagnostics the inbox still opens but shows the problem instead of guessing reminders. Actor/scope invalidation and diagnostic errors immediately clear and re-render open inboxes so stale actor content is not retained.

The JSON requests **`reminders.list`** and **`reminders.ack`** expose the same inbox. List `kind` is `task`, `decision`, `document` or `page`; document/range comment mentions use `document`, agent page reviews use `page`, and whole-document task/review reminders remain `task`. Each row also has a `category` (for example `assignment`, `comment-mention` or `page-review`). Reminder IDs are stable per subject: one per task assignment, document review, vote, draft, comment mention and review page, so status, due-date or co-assignee changes no longer raise a reminder again; only due-soon, overdue and expired-decision reminders renew daily. Reminder IDs changed once with this upgrade, so items you acknowledged before it can show once more. Shown/acknowledged receipts are stored only in **`<config>/plugins/orbit-identity/reminders.json`**, not shared history. `shown` records new-item status hints, not proof that an inbox item was read. Acknowledgement dismisses that reminder revision on this device; it does not accept work, complete a task, vote, resolve editorial review or confirm another person's receipt. Daily deadline reminders or changed records can produce new entries. Keep receipts out of Git/sync; resetting them can show reminders again. **No push, email or offline remote delivery is provided, and multi-device delivery/acceptance is not verified.**

## Document comments service

Identity no longer contains the comment service or any comment UI. [Orbit Comments](../orbit-comments/README.md) owns them and registers its service in Identity's provider slot (`api.registerCommentsProvider`); Identity hands it the shared journal and workspace and serves it to every plugin as **`api.comments` v1**. Install Orbit Comments to read and write comments anywhere in the suite. Without it, `api.comments` is `null`, the `comment.*` requests answer "Enable Orbit Comments to use comments.", comment reminders on tasks and decisions open their task or decision, and document comment reminders are not produced. Install the current matching builds; Comments starts at unreleased **0.0.1**, while Identity remains unreleased **0.0.2**. Document, task, mention/request and decision replies share the existing `comment` journal, with additive `documentId`, root `anchor` and root-only `resolved`. Existing event bytes remain unchanged; old installed consumers must be updated before reading new fields.

Automatic metadata indexing includes ordinary Markdown with no task syntax, using the **same configured scope and protections**. New scopes cover the safe vault; existing explicit scopes are never widened. Document commenting does not add frontmatter/block anchors or project comments into arbitrary notes; only comments on a task are projected, into its member task document (see [Managed member folders](#managed-member-folders)). Capture validates saved source/editor hashes; append rechecks actor/provider, file identity, scope and explicit comment/topic/parent revisions. Only the author edits or deletes a comment, and only the root author resolves/reopens or explicitly reattaches it. Deleting is true deletion through Identity's `api.purge`: the comment goes for good with its replies and their reactions, a document thread's root takes its whole thread, and no placeholder remains.

Ranges store quoted source/context in shared events. Changed/missing context is detached, duplicate matches ambiguous. A live binding follows the same TFile through allowed renames. After a reload or on another device, a thread binds to the page with its unique existing `orbit_document_id`, or else to the page at its captured path, even after that page changed; a range still needs its exact unique quotation and context. A rename this device did not observe may need explicit owner reattachment; no fuzzy matching or source rewrite is attempted. `api.comments.open(commentId)` navigates through the live topic plugin, and `orbit-comments:changed` announces derived anchor changes. Exact methods, fields, JSON `comment.*` requests and notification-consumer details are in [CONTRACT.md](../orbit-collab-core/CONTRACT.md#document-comments-and-consumer-api). Drafts remain view-local and disappear on close/reload; source/quote history is not erased by exclusions or uninstall. Real sidebar/Reading/Live Preview interaction remains unverified.

Comments now exposes `react(id,value,options)` and `reactions(id)`, also JSON `comment.react` / `comment.reactions`. **Like AND Dislike** use one actor-owned `reaction` record per comment/member (`<comment UUID>--<login>`); pressing the active reaction withdraws to `neutral`. Independent own-reaction, comment, topic and source revisions are required. Immutable history is retained, same-value concurrent roots converge, different values are excluded until explicit own resolution, and duplicate projections never increase counts. No reaction edits another author's comment, casts a ballot or acknowledges a notification; source permissions and exclusions still apply. Upgrade old consumers before using the new journal kind.

The discussion and composer styles live in Orbit Comments' stylesheet; Identity's stylesheet keeps the avatars, the member and broadcast mention pills, its own dialogs, the member pickers and the shared Orbit UI kit. Discussions open inline directly under the task, mention, decision or Posts card, never in a popup or floating panel; document threads show as margin notes beside the text and on the Comments page in the sidebar. The composer is Obsidian's own Markdown editor in Live Preview, so formulas, lists, code and links render as you type; Cmd/Ctrl+Enter sends, and Esc closes the composer and keeps the draft. Hosts without that editor get a text area with a live preview below it. Saved comments use native Obsidian Markdown/LaTeX rendering with async-generation cancellation and Component cleanup. Avatars, mention pills and author/range underlines use the same member color. The optional [Comments UI](../orbit-comments/README.md#placement-underlines-and-reactions) registers host CM6 selection/decorations, immediate pointer/keyboard selection actions and suggested `Mod+Shift+M`; uncertain Reading mappings safely refuse. No source rewrite, broader scope or new installation is implied. These contracts have offline DOM/CM fixtures. An isolated Obsidian 1.14.4 check on 2026-10-20 exercised the embedded editor, the `@` picker with its **@All** row and the broadcast pills in Live Preview and Reading view ([verification record](../../docs/orbit-upgrade-verification.md)); IME input, other themes and Windows still need a live check.

## Service, storage and privacy

Consumers must reacquire `app.plugins.plugins["orbit-identity"]?.api` for each action and require `version === 1`; never cache it across reloads. It provides actor/member access, journal operations (including `purge(kind, id, {expectedHeads})`, which deletes your own comment or decision for good and returns the removed `kind/id` keys), people controls, workspace operations, the comment provider slot and JSON requests. Deletion has no JSON request. [CONTRACT.md](../orbit-collab-core/CONTRACT.md) is the protocol reference; the [core guide](../orbit-collab-core/README.md) covers the local Agent CLI.

The public `api.refresh({ identity: true })` forwards its options, so callers can explicitly request a Git identity reread as well as a journal refresh.

For a Canvas snapshot, query current task/candidate IDs, then call `api.request({ operation: 'workspace.canvas', ids, title })`: `ids` must contain **1–200 unique queried IDs**, and `title` is an optional string (default `Orbit tasks`, nonblank and at most 160 characters when supplied). Board also exposes `api.exportCanvas(ids, { title })`. Each export returns `{ path, count, snapshot: true }` for a fresh `Agent/collaboration/canvases/<uuid>.canvas`, never overwrites an existing canvas and does not pin or write source tasks. Native file cards link Markdown/existing anchors; unanchored cards show the whole note, legacy tasks use text captions, and dependencies between included items become edges. Layout, captions and groups are snapshots: moving/editing caption cards does not assign members or change status; editing a linked file uses native Markdown and normal indexing. The Board header exports filtered Tasks or Mentions & requests, not Decisions. Viewing requires the Canvas core plugin; no undocumented Canvas APIs are used. See [Board's Canvas guide and the official format reference](../orbit-board/README.md#canvas-snapshots).

| Location | Contents |
| --- | --- |
| `<config>/plugins/orbit-identity/data.json` | Local preferences only; no actor override, credential or member label. |
| `<config>/plugins/orbit-identity/creation-baseline.json` | Local creation-tracking paths; not an authorship database. Keep device-local. |
| `<config>/plugins/orbit-identity/reminders.json` | Device-local shown/acknowledged reminder receipts; not shared delivery receipts or task state. |
| `Agent/collaboration/events/` | Immutable journal events: member self-joins/labels, legacy tasks, comments, actor-owned reactions, views, decisions and ballots. Only an owner's deletion of a comment or decision removes event files. |
| `Agent/collaboration/purged/` | Content-free deletion receipts: who deleted which records and when, never their text. Keep them: a receipt also hides late copies of the deleted records from devices that had not synced yet. |
| `Agent/collaboration/index/`, `members.json` | Derived source snapshots and optional roster snapshot; not authoritative authorship/history. |
| `Agent/collaboration/history/` | Append-only action/observation records, potentially including source text. External observations use `observedBy` with `actor: null`, not a fabricated author. |
| `团队/成员与分工/<alias> (@<login>)/` | Canonical `任务与待办.md` with managed task blocks under status headings and their projected comments, plus `个人看板.md`. |
| `团队/进展汇报/周报/<alias> (@<login>)/`, `Agent/collaboration/member-folders/` | Managed weekly folders and guarded folder ownership/rename records. |
| `Agent/collaboration/tasks/`, `decisions/`, `tasks.base` | Earlier per-task notes, decision reference notes and note-level Bases definition; not the canonical location for new tasks. |
| `Agent/collaboration/canvases/` | Fresh JSON Canvas snapshots with source links, captions, groups and included dependency edges. |
| `Agent/collaboration/settings.json` | Shared scanner/roster scope. |
| `.orbit-collab/events/` | Legacy events remain readable and are mirrored byte-for-byte to the new event directory. Originals are preserved; identical UUID events are deduplicated. |

Native task edits check the **full document hash** before changing the reviewed source. Inside the `Vault.process` callback, writes also recheck the actual `TFile`, path/current lookup, current scope and captured actor; a moved, replaced or newly excluded source cannot inherit an earlier write check. Duplicate unpinned IDs cannot collide with a pinned sibling, including one that moved or changed text. Persistent IDs are pinned before durable task/mention comments or decision links (not standalone document comments), so intentional collaboration can add a block anchor or whole-document `orbit_document_id` without converting the source into a task note. Journal fields use causal merging; different concurrent values require explicit resolution. Corruption, disagreeing legacy copies, missing parents and Git conflict markers block writes; do not delete originals to hide diagnostics. Indexes can be regenerated; history is append-only, not a disposable cache.

Task/decision `permission` (`team`, `participants`, `owner`) and explicit `editors` express **local editing guards, not repository ACLs**. Notes carry the same policy in frontmatter as `orbit_priority`, `orbit_permission` and `orbit_editors`; with `participants`, assignees and the listed editors may edit. Records and notes without these optional fields retain `team` behavior. Only the owner changes a permission or editor list, so a note without `orbit_owner` cannot be restricted. Adding a contributor to `Author` uses a stricter default: without `orbit_permission`, only the owner may do it. Decision lifecycle and immutable definitions remain owner-only regardless of policy. Direct vault/Git access is not restricted by these controls.

Keep local preferences, creation baselines, reminder receipts, workspace layouts and backups out of external sync. Shared JSON/Markdown contains logins, labels, note/task text and prior versions; even an observed source snapshot can expose watched content. Canvas snapshots retain captions, people, source paths and dependencies too; a later source edit or exclusion does not erase an existing export. Exclude sensitive paths **before** scanning. Deleting your own comment or decision removes its events from the vault and leaves a content-free receipt in `Agent/collaboration/purged/`, but earlier Git commits, backups and devices that have not synced still hold the text. Uninstalling erases nothing. No model calls, telemetry, network avatar/identity requests, Git commits/pulls/pushes or live presence are provided. Five-second journal polling is not transport; any five-second Obsidian Git interval is separately configured outside Orbit and is not managed by these plugins. Git identity is editable local metadata, not authentication; no full Linear/Notion parity is claimed.

## Development and verification

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
node --test scripts/release-policy.test.mjs
```

These are offline verification commands, not a claim that this upgrade passed. Run them against the integrated sources; regressions are still being added and no fixed test count is promised. Offline results are not host acceptance or release approval. See the [core verification/release limits](../orbit-collab-core/README.md#verification-and-release-status). An isolated host check on 2026-10-20 covered member and broadcast mention pills and the embedded comment editor with `@` completion ([verification record](../../docs/orbit-upgrade-verification.md)); it predates the 2026-10-21 redesign of the dialogs, member pickers and settings, so see the record for later checks. Other host UI interaction, native Properties rendering, IME input, Canvas/Tasks/Bases interaction, reminder inbox/status-count/hint behavior and cross-device synchronization/delivery remain **unverified**. Syntax-only LSP output is not type checking or host acceptance. Use disposable fixtures, never private records or paid model calls.

## Refresh feedback

Identity shows no popups for routine or background events. Five-second refreshes, folder renames and task comment projections keep their problems in the status bar and Identity diagnostics until they recover. Successful actions (refresh, alias, preferences, new note) show their result in place, without a toast; errors of an open dialog appear inside it, and discussion save errors appear beside the draft. A popup remains only for an explicit action with no open dialog to report in, such as opening reminders before Identity is ready. External Git notifications remain a separate plugin setting.

## Uninstall

1. Preserve needed in-memory drafts, disable Identity, and close Obsidian. Its consumers become read-only/unavailable.
2. Remove only `<config>/plugins/orbit-identity/` (only the link if using a linked installation). Back up local preferences and reminder receipts first if needed; removing receipts can cause reminders to reappear after reinstalling.
3. Keep notes, `Agent/collaboration/` and legacy `.orbit-collab/events/` unless shared-history removal is separately authorized. Attribution remains ordinary Markdown; uninstall does not change Git configuration or purge historical copies.

## License

[MIT](../../LICENSE) © Orbit Labs contributors. See the [changelog](CHANGELOG.md) for unreleased changes.
