# Orbit Decisions

English | [简体中文](README.zh-CN.md)

Transparent, attributed decisions inside Markdown: propose a question, vote by clicking an option (each click saves your own ballot), see who chose what, and let the owner deliberately record and apply an outcome, or delete the decision for good. **0.0.2 is unreleased. Update Orbit Identity, Orbit Board, Orbit Decisions and Orbit Comments together.** Counts and quorum never decide for you.

This is a local-first collaboration tool, not a secret-ballot service, authenticated identity system or full Linear/Notion replacement. See the [changelog](CHANGELOG.md).

## Requirements and installation

- **Obsidian desktop 1.5.0+**; mobile is unsupported.
- Matching **[Orbit Identity](../orbit-identity/README.md), API v1**, enabled in the same vault. It supplies the local GitHub noreply actor, people controls, Markdown service and journal. Configure/refresh it before writing; Decisions has no OAuth/token or manual identity override.
- **[Orbit Board](../orbit-board/README.md), API v1**, is optional for task navigation and task-context proposals. Voting does not require its view to be open.
- **[Orbit Comments](../orbit-comments/README.md), API v1**, renders every decision thread. Without it, decision blocks in notes have no comment button, the decision dialog shows "Enable Orbit Comments to read and write comments.", and `openDiscussion` reports the same message. Voting does not need it.
- **Node.js 22.19+** and the complete repository sources for builds/offline checks. No package dependencies need downloading. Bash is required only for the installer; Obsidian supplies the runtime host API.

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
cd Obsidian/orbit-decisions
bash install.sh /absolute/path/to/test-vault
```

Use an authorized disposable vault for this unreleased build. Disable Decisions or close Obsidian before replacing files. The installer requires an existing `.obsidian` directory and copies only built `main.js`, `manifest.json` and `styles.css` to `.obsidian/plugins/orbit-decisions/`. It preserves other files, refuses symlinked build files/configuration/plugin directories/targets, and does not build, install other plugins, enable anything or touch settings, notes or history. The source adapter alone is not installable; a three-file copy is not an atomic upgrade.

For manual installation or a custom configuration directory, copy the same three files to `<config>/plugins/orbit-decisions/`, preserving local files and installation links. Prefer a stable copy to a branch-switching checkout. Enable Identity first, refresh identity, then enable Decisions in **Settings → Community plugins**. Upgrade the installed Orbit plugins together and reload them. Do not install into personal configuration merely to validate a source tree.

## Create, propose and open

The suite UI defaults to **Simplified Chinese**. Select **English** in Identity's local Language setting; existing decision text, options, protocol values and logins are not translated. Reopen existing dialogs if needed. The English labels below identify controls in English mode.

1. In a Markdown editor, type **`/decision`** or **`/vote`** and choose the suggestion; **`/决策`** and **`/投票`** are also accepted. The suggestion applies on a slash-only line outside YAML, code fences and comments. Obsidian's core **Slash commands** feature can also invoke the registered **Insert a new decision** command; it is a separate host entry point.
2. Enter the question (**What needs to be decided?**) and the options: editable rows that start as Yes / No. The presets **Yes / No** and **A / B / C / D** replace all rows, **Add option** (or Enter) adds a row, and × or Backspace in an empty row removes it; 2–20 rows. Choose **Voting mode**, **Deadline**, **Priority** (None by default) and **Eligible voters**, and add an optional **Context**. The collapsed **More settings** holds **Quorum**, **Linked task**, **Permission** and **Allow Other with a written answer**. **Create draft** (primary, Cmd/Ctrl+Enter) saves a draft that waits until you start voting; **Create and start voting** opens voting at once. Option labels are editable **before creation**.
3. Alternatively, use **Propose decision** on a Board task (its ⋯ menu or context menu, or the **Linked decision** row in task details) or on a mention card. It opens **Propose a decision** prefilled with the title, the linked task, its assignees as eligible voters and its priority. Board's **New decision** (the + on the **Active decisions** lane) and `api.create` open the same dialog. A decision created there gets a reference note at `Agent/collaboration/decisions/<uuid>.md`, which opens. Agent `decision.propose` saves a draft and its reference note without a dialog.
4. The owner starts a draft with **Start voting**. Participants vote by clicking an option: with a single choice, clicking another option replaces your vote; with multiple choices, each toggle saves, and clearing the last one withdraws your ballot. **Other** needs your written answer and **Save answer**; **Withdraw** removes your ballot.
5. The owner ends voting with **End voting and record the outcome**: an inline form asks for the **Outcome** (it may stay **No recorded outcome**) and an optional **Rationale**, and **End voting** saves the close, the outcome and the rationale as one change. Applying the outcome to a linked task (**Apply to task**) is a separate, reviewed step. No tally or scanner performs these steps automatically.

| Command under `Orbit Decisions` | Use |
| --- | --- |
| `Insert a new decision` | Editor-bound creation and safe reference insertion. |
| `Browse decisions or open the selected reference` | Open a selected UUID, JSON reference or full fence; otherwise open the **Decisions** list. The command ID `open-decision` is unchanged, so existing hotkeys keep working. |

A note reference contains **only** an existing decision UUID:

````markdown
```orbit-decision
{"id":"123e4567-e89b-42d3-a456-426614174000"}
```
````

This synthetic example does not create a decision when pasted. Malformed JSON, extra fields and invalid IDs are rejected. A reference to a decision that no longer exists shows one muted line: "This decision was deleted." (also before the deletion has synced), "Decision unavailable" while the journal has diagnostics, or "Enable Orbit Identity to show this decision." without Identity. The definition is stored in the journal, not in the fence. In Reading view and rendered Live Preview, a block is a compact card ([below](#compact-decision-panel)); you vote in the decision dialog. A block inside an archived note (an `Archive` path segment or Obsidian's Excluded files) is inert: a read-only card with an **Archived** chip, the plain question and a notice, with no voting, owner actions or discussion, and decisions cannot be inserted there.

### Browse decisions

The **Decisions** list, with its count, groups every decision into **Active decisions** (drafts and open votes; expanded) and **Closed** (collapsed), each sorted by priority, then title. Each row shows the status chip, the Markdown title, a priority chip (not for `none` or closed decisions) and up to three people (the owner and invited voters); hovering shows **Discussion** and **Copy reference**, and clicking the row opens the decision. To open a decision by reference, paste it under the collapsed **Open by reference**; the list never fills in raw IDs.

### Compact decision panel

A decision block in a note is a compact card: the status chip (**Draft**, **Voting** or **Closed**), the question, one meta line (**Closes {date}**, or **Ended {date}** once the deadline has passed, "{count} of {total} voted" or "{count} voted", an **Outcome: {label}** chip once closed, and a priority chip while not closed), the comment button, and a footer with **Vote** (primary; **Change vote** after you voted; shown only while you can vote) and **Open details**. Options, voter avatars and raw decision/option IDs are not shown on the card.

**Open details** opens the wide decision dialog. Its header shows the question, the status, deadline and priority chips, and "Proposed by {name}" with the date. The main column holds the recorded outcome (a highlighted card), the **Context**, the **Options** as selectable cards with counts, percentages, bars and voter avatars, the tally and quorum line, Other answers, the owner's outcome form, the **Discussion** (folded to the latest comment) and a collapsed **More** section (**Copy reference**, **Refresh**, **Open linked task**, conflict details and **Activity**). The **Properties** panel lists **Owner**, **Voting mode**, **Eligible voters**, **Quorum**, **Deadline**, **Priority**, **Linked task** and **Permission**. The sticky footer holds the owner's **Delete** (red, two clicks), **Open source** and the next step: **Start voting**, **End voting and record the outcome**, **Edit outcome**, **Reopen voting** (quiet) or **Apply to task**. Non-owners see no owner actions. People are named by alias. Duplicate task titles in selectors use source-line/project context or stable numbered labels, not UUIDs.

Saved ballots, voting changes, owner changes ("Saved.") and copied references are confirmed in a status line next to the action, without a popup; errors stay there until your next action. A popup remains only for a command or slash suggestion that has no open dialog or card to report in, and for a deleted decision whose reference note could not be moved to the trash.

### Inline Markdown and discussion

Questions, option labels, recorded outcomes and rationale use lifecycle-managed Obsidian Markdown rendering where appropriate; raw HTML is treated as text in the decision card. Option previews inside ballot buttons are non-interactive, so following a link cannot accidentally choose a ballot. The question, options and rationale are entered in ordinary text fields, not an embedded Markdown editor; full native editing, editor extensions and Live Preview remain available through source notes. Obsidian and its enabled renderers govern Markdown links/embeds; linked resources can have their own access/network behavior.

The comment button in the card header opens the shared discussion **inline directly under the card**, also inside the decision dialog. There is no popup or floating panel; clicking the button again collapses the thread and keeps an unsent draft. Replies form an indented thread, and each comment shows avatar, alias, relative time and an edited marker, with reply, edit, delete, resolve and reactions on hover. The composer is Obsidian's own Markdown editor in Live Preview, so formulas, lists, code and links render as you type: **Send** or **Mod+Enter** posts, and **Cancel** or **Escape** closes the composer and keeps the draft. Hosts without that editor fall back to a text area with a live preview. Saved comments use Obsidian's Markdown **and LaTeX** renderer; only the newest async render publishes, and superseded/closed Component resources unload. `api.openDiscussion(id,{anchor?})` opens the thread under the given card, else under a visible decision block, else in the decision dialog with the thread expanded. Threads come from Orbit Comments and use the existing comment journal, not a separate schema/store; Decisions renders them again when Orbit Comments loads, reloads or unloads, keeping unsent drafts. Decision comments have `taskId: ""` with optional `decisionId` and `parentId`; only their author can edit or delete them. Deleting takes two clicks and removes the comment for good, with its replies and their reactions, leaving no placeholder; the text remains only in Git history. Drafts live in a view-owned Map and survive refresh/collapse, not closing the renderer/modal, disabling the plugin or reloading. Discussion does not vote, change priority, redefine a question or apply an outcome. Board's **Posts** and task discussions read these same threads. Each available comment has **Like AND Dislike** buttons: clicking the active choice withdraws to `neutral`. Separate actor-owned causal reaction records enforce own revisions, deduplicate counts and exclude conflicts until explicit own resolution/withdrawal. They never edit another author's comment, cast a ballot or change an outcome. [Comments](../orbit-comments/README.md#placement-underlines-and-reactions) also provides immediate selection actions, suggested `Mod+Shift+M` and stacked Identity-colored range underlines with exact mapping or safe refusal.

The shared discussion renderer also supports owner-only root **Mark as resolved / Reopen**, with explicit revision checks; this resolves a conversation, never a vote or outcome. [Orbit Comments](../orbit-comments/README.md), initial **0.0.1 Unreleased**, renders these decision threads and supplies Markdown document/range threads as margin notes beside the text and on a comments page in the sidebar. Board Posts aggregates those with task, mention/request and decision replies from the same journal, including source/comment-view links and member/text filters. Update installed consumers with the current Identity build; the additive comment fields do not rewrite old events. Document comments never modify arbitrary Markdown, and detached/ambiguous ranges are not guessed. Their source quotations/context remain shared history; drafts stay view-local. See [the complete comments API and identity/rename limits](../orbit-collab-core/CONTRACT.md#document-comments-and-consumer-api). This is not a Word/.docx implementation. An isolated host check on 2026-10-20 covered margin notes in Live Preview and Reading view ([verification record](../../docs/orbit-upgrade-verification.md)); IME input, other themes and multi-device sync remain unverified.

### Safe insertion and durable links

Insertion captures the original editor, file, selected range and complete editor text. It never switches to a newly active tab. If the original file/editor is renamed, closed, reused or changed, insertion stops. If the decision was already saved, the dialog offers **Copy block** and **Open decision** rather than creating a duplicate or rewriting another note; the raw reference sits in a collapsed **Reference** section that opens only if copying fails. If the dialog closed during the write, a short notice points to **Browse decisions** without displaying a raw UUID. Reference copying remains an explicit recovery tool.

Linking to a native task/candidate may pin a persistent source ID before the durable decision link: a block anchor for block sources or frontmatter `orbit_document_id` for whole documents. This is a guarded source edit, not candidate promotion or a silent task conversion. **Promoting a mention to a task is different: it creates a separate task in the member's dedicated task Markdown and never rewrites the mention source.** Native source edits check the full document hash. Protected paths and the Identity/workspace source exclusions apply to task operations; do not use a link as a way around them. Physical path aliases cannot bypass protected source folders or escape the vault root. Invalid shared scope remains blocking until repaired and successfully revalidated.

Inside the `Vault.process` callback, source writes recheck the actual `TFile`, path/current lookup, current scope and captured actor as well as the document hash. A moved, replaced or newly excluded source, invalid scope or changed actor stops the write. Duplicate unpinned IDs cannot collide with a pinned sibling, including one that moved or changed text.

## Immutable definitions and defaults

**Saved definitions are immutable, including drafts.** A draft is a saved proposal that is not open for voting, not an editable saved question. To revise the title, options, eligibility, mode, Other setting, quorum or deadline, create a **new proposal** and explicitly link to it. Do not reinterpret existing ballots by editing a definition.

| Field | Default / behavior |
| --- | --- |
| Title | Empty, required question; stored Markdown is previewed, not interpreted as executable HTML. |
| Editor options | Yes / No (`yes`, `no`). The presets **Yes / No** and **A / B / C / D** (`a`–`d`) replace all rows; rows can also be added, edited and removed (2–20 nonempty labels). IDs follow the last preset while the row count still matches it, otherwise `option-1`, `option-2`, …. Labels are localized when the dialog fills them (是 / 否 in Chinese). |
| Agent proposal options | Yes/No unless supplied in the request. Definitions are validated by the core. |
| Mode | `single` (exactly one active choice); `multiple` allows one or more. |
| Allow Other | On; reserved `other` choice requires nonempty text owned by that ballot's author. |
| Eligible members | Empty means all locally identified participants. The picker selects logins, not roles; task-context proposals can prefill assignees. |
| Quorum | `1`; nonnegative counted people, not selections. `0` means no minimum. |
| Deadline (`closesAt`) | Empty; otherwise local input saved as an ISO timestamp. Reopening does not extend it. |
| Status | Every creation dialog saves a `draft` with **Create draft** or an `open` vote with **Create and start voting**; Agent proposals always start as `draft`. |
| Priority | Optional `none`, `low`, `medium`, `high`, `urgent`; missing existing values mean `none`. Set at creation (a proposal from a task inherits its priority) or update later as the owner; it is **not an immutable definition field**. |
| Permission / Editors | Optional `team`, `participants`, `owner` and explicit login editors; missing existing values mean `team` / no extra editors. The dialogs offer **Permission** only (**Team**, **Participants and editors**, **Owner only**), with no editor list. These are local collaboration guards, **not ACLs**. They never grant non-owners decision lifecycle, priority or definition changes, nor permission to edit another person's ballot. |
| Outcome / rationale / task link | Empty unless supplied; linking an existing conflict-free task does not automatically change that task. |

Option rows can be edited, added and removed before saving; `other` is reserved. The owner may manage a decision without being eligible to vote. Member self-joins and optional roster suggestions are not appointments or access rights. People are displayed as local circular initials, never remote avatars. UI messages follow Identity's local language preference (Chinese by default, English available); both English and Chinese slash aliases remain accepted.

## Ballots, counts and conflicts

- In the decision dialog, options are keyboard-accessible cards with single- or multiple-choice semantics, showing your choice, counts, percentages and transparent voters. Multiple selections still count as **one person** toward quorum.
- Clicking an option saves your complete own ballot at once (`decisionId`, `choices`, `otherText`, `withdrawn`); typing an Other answer waits for **Save answer**. Without Other selected, saved Other text is empty. **Withdraw**, or clearing the last choice of a multiple-choice ballot, writes an empty withdrawn ballot, not a history deletion.
- Only the current actor can save, update, withdraw or resolve their own ballot. Others' Other responses are author-labelled, read-only text. Labels, responses and rationale are not rendered as executable HTML.
- Invalid, withdrawn and conflicted ballots are excluded. A conflicted own ballot requires reviewing all supported fields and explicitly confirming a complete replacement or withdrawal. A changed conflict revision resets consent; unsupported fields stop the write.
- Refresh updates saved data without discarding unsaved text. Actor-separated drafts remain in memory only; closing a renderer/modal, reloading Obsidian or disabling the plugin loses them. An intervening saved change requires review rather than silent overwrite.

A deadline blocks ballot changes using the local clock but does not save a closed status or choose an outcome. Offline devices may vote before receiving a close, and those ballots can arrive later. Client time is not trusted server time. Synchronize participants, resolve conflicts and review the tally before recording a formal conclusion. An outcome is an owner statement, not a frozen or signed tally snapshot.

Conflicted decision records are read-only; there is no draft-definition editor or general journal repair UI. Corruption, missing parents and Git conflict markers must be repaired while preserving originals/history, then refreshed in Identity.

## Owner actions and task application

In the decision dialog's footer and **Properties** panel, only the decision owner can:

- **Start voting** on a draft, **End voting and record the outcome** (one change that closes voting and saves the outcome and rationale) or **Reopen voting**. These never change the immutable deadline.
- Change **Priority**, **Linked task** and **Permission** in place ("Saved."), and change a recorded outcome or rationale later with **Edit outcome** and **Save outcome**. Priority is mutable owner metadata, not a change to the immutable question/voting rules. Quorum/majority never picks an option: "Most votes: {options}" is only a hint. Merely setting `taskId` does not change the task's reciprocal link, assignees or status.
- After a **closed decision with a recorded outcome and linked task**, select **Apply to task**: **Apply the outcome to the task** shows the outcome, the task title and **New status**, states the change as "Status: {from} → {to}", and **Update the task** writes it. The dialog changes the status only; the Agent `decision.apply` route can apply a reviewed status/people patch, with confirmation and current decision/task revisions. This is a separate action with intent/completion history, not an automatic consequence of voting.
- **Delete** the decision: the first click turns the red button into "Click again to delete", and a second click within 4 seconds removes the decision for good, with its ballots, its discussion and their reactions, through Identity's `api.purge` (an older Identity answers "Update Orbit Identity to delete decisions."). Its generated reference note `Agent/collaboration/decisions/<uuid>.md` goes to the trash only while it still holds just the generated heading and block; a note of yours that embeds the block is never deleted and then shows "This decision was deleted." If the note cannot be moved to the trash, a notice says so and the deletion stands.

All readers can **Open linked task** through the current Board API. There is no fallback URL or silent task creation. A source change after review blocks application. At the **final task write**, application rechecks the live provider, captured actor/decision owner and reviewed **decision heads**, not only the initial confirmation; a reloaded provider or changed decision stops the write. These local checks are **not a distributed transaction guarantee**: already-issued writes are not a cross-record transaction and cannot be undone by closing a dialog. Applying an outcome records the acting owner, while observation of external changes uses `observedBy` with `actor: null` rather than inventing authorship.

For an explicitly opted-in **`orbit_kind: document-task`**, a reviewed task application updates frontmatter `orbit_status` / `orbit_assignees`; the link is stored in `orbit_decision`. It preserves the original body, editorial **`status: review`** and **`Author` (including `[]`)**. Workflow `document.update` likewise preserves contributors: the operator is an audit actor, not an automatically appended author. Use `document.author` for an explicit contributor append. That review marker, a missing `orbit_due`, a decision link, tally or reminder never implies an execution status or decision outcome. Inline Tasks recurrence remains delegated to the optional Tasks API, never a guessed date or a decision side effect. See [Board's document-task rules](../orbit-board/README.md#document-tasks).

Document **`Author`** is the canonical list of GitHub contributors, not ownership. **`orbit_owner`** is separate, explicit document ownership; a decision's journal owner is also distinct from the contributors of a note containing its reference. `document.author` appends a contributor, never replaces the list or grants owner rights. Legacy scalar `orbit_author` is read only as a fallback when `Author` is absent (and as an owner only if `orbit_owner` is also absent). Explicit `Author: []` blocks automatic actor attribution and that fallback. Native human notes get `added`, `updated`, `Author` and owner without people tags; Agent `document.create` defaults to `Author: []`, with the operator recorded only as the audit actor, not an inferred author/owner.

## Local reminders

Identity's **ReminderService** provides a local in-app inbox, persistent reminder status count and new-item status hints, **not automatic reminder Notice popups**. Open **Orbit Identity: Show my reminders**, or use JSON **`reminders.list`** / **`reminders.ack`** through Identity. Open eligible decisions without a valid active own ballot can remind the current actor to vote; draft owners get an action reminder, and expired open decisions remind their owner to review. Reminders **do not cast ballots, close voting, clear review or choose/apply outcomes**.

Another person's nondeleted, conflict-free task/decision/document comment that explicitly mentions the actor can also produce a reminder, including document/range topics. Document/range reminders require the validated, currently allowed source binding of Orbit Comments' service and an unresolved, conflict-free root; without that service/binding, those reminders are omitted. No source reattachment or edit is inferred. List `kind` is `task`, `decision`, `document` or `page` (agent pages waiting for review); **Open item** uses Board, Decisions or the `orbit-comments` API respectively, and opens a `page` reminder's page. Whole-document task/review reminders remain `task`.

The same inbox covers task assignments, missing-deadline confirmation, **due soon within 3 days** / overdue reminders renewed daily, and assigned, nonarchived documents with `status: review`, **even when execution is done/canceled**. Dates are never guessed. Actor/scope invalidation and diagnostic errors immediately clear and re-render open inboxes instead of retaining stale actor content. See [Identity's reminder rules](../orbit-identity/README.md#local-reminders). Only the current actor receives reminders from locally available shared data; other members must sync that data and run Obsidian/Identity on their own device.

Identity's **`remindersEnabled` defaults to `true`** and controls new-item status hints and their local `shown` receipt recording, not the inbox, pending count or shared state. Shown/acknowledged receipts stay in **`<config>/plugins/orbit-identity/reminders.json`**, outside shared history and sync; `shown` records a status hint, not proof of reading. Acknowledgement dismisses a reminder revision on this device, not a task or another participant's obligation, and is not proof of delivery to anyone else. **No push, email or offline remote delivery is provided; multi-device delivery/acceptance remains unverified.**

## Integration and local Agent requests

Reacquire `app.plugins.plugins["orbit-decisions"]?.api` per action and require API v1. It exposes `openDecision(id,{discussion?,ballot?})` (`discussion: true` opens the dialog with the thread expanded), `openDiscussion(id,{anchor?})`, `proposeFromTask(id)`, `create(defaults)` (opens the creation dialog with these defaults; the new decision gets a reference note), `locate(id)` (the note that holds the decision as `{path, line}`: its generated reference note, else the first note outside archives that embeds its block, else `null`), `query()` and JSON requests through `request()`. Deletion has no JSON request. The local CLI requires a running Obsidian with its CLI and matching plugins enabled; see the [core Agent CLI guide](../orbit-collab-core/README.md#local-agent-cli).

[CONTRACT.md](../orbit-collab-core/CONTRACT.md) defines `decision.query`, `decision.propose`, `decision.open`, `decision.conclude`, `decision.apply`, expected revisions and failure handling. Agents use the current local actor; they do not bypass ownership or impersonate selected participants. A revised saved question still requires a new proposal. Do not blindly retry a write after a missing host response; it may already have succeeded.

Identity's public `api.refresh({ identity: true })` now forwards the option to reread Git identity as well as refresh the journal.

Board's [Canvas snapshots](../orbit-board/README.md#canvas-snapshots) export filtered Tasks or Mentions & requests, **not the Decisions tab**; keep opening decisions through their Markdown references. Identity's `workspace.canvas` request and Board's `api.exportCanvas(ids, { title })` create a fresh JSON Canvas 1.0 file from 1–200 queried task/candidate IDs without pinning sources, writing tasks or overwriting an existing canvas. Source cards link Markdown and existing block anchors; without an anchor they show the whole note. Legacy tasks use text captions and included dependencies become edges. Layout, captions and groups are snapshots: moving/editing caption cards neither assigns members nor changes status or applies outcomes. Editing a linked file uses native Markdown and normal indexing. Viewing requires the Canvas core plugin; no undocumented Canvas APIs are used.

## Data, privacy and failure behavior

Identity manages canonical member task Markdown under `团队/成员与分工/<alias> (@<login>)/任务与待办.md`, member/weekly folders and personal-board links, plus **`Agent/collaboration/events/`, `index/`, `history/`, `member-folders/`, legacy `tasks/`, `decisions/`, `canvases/`, `members.json` and `settings.json`**, and `tasks.base`. Earlier task notes remain readable; no automatic migration is implied. Alias folder renames use guarded `app.fileManager.renameFile`, never overwrite handwritten/colliding folders, and require safe link updates; see [Identity's folder rules](../orbit-identity/README.md#managed-member-folders). Decisions/ballots live in immutable events; generated proposal notes contain references, not editable definitions. An owner's deletion removes a decision's events with its ballots and discussion, leaves a content-free receipt in `Agent/collaboration/purged/` and moves the unchanged reference note to the trash. Indexes are derived and history is append-only. Legacy `.orbit-collab/events/` remains readable and is mirrored byte-for-byte without removing originals; identical UUID events are deduplicated, and conflicting copies require review.

Ballots, Other text, rationale, logins, task links and earlier versions are readable shared data. Exports under `Agent/collaboration/canvases/<uuid>.canvas` also retain captions, people, source paths and dependencies; a later source edit or exclusion does not erase an existing snapshot. Removing a fence, withdrawing a ballot, clearing text or uninstalling does **not** erase journal/Git/backup copies; deleting a decision removes its events from the vault, but not from Git history, backups or devices that have not synced. Avoid sensitive content. Decisions has no settings page or separate `data.json`; Identity's local preferences/baseline and `reminders.json` receipts should remain device-local. Its structural watched-folder scanner indexes headings/lists, explicit mentions and unambiguous aliases, not AI-generated decisions. New scopes cover all safe vault Markdown; explicit configured scopes remain unchanged. Protected paths plus Identity/Obsidian exclusions always apply. Board presents status lanes or lists for the four core task statuses (Backlog and Canceled on request), mention cards grouped by document, two decision lanes (**Active decisions** and **Closed**) and Posts topics; none of these views infers authorship or rewrites mention sources on promotion.

The collaboration service performs no model calls, telemetry, avatar downloads, network transport or Git commits/pulls/pushes. Any five-second Git interval belongs to separately configured Obsidian Git, not an Orbit-integrated sync feature. Your external sync/backup/access policy controls distribution. Local Git identity is editable attribution, not authentication or a security boundary. Missing/reloaded Identity or diagnostics disable writes; no replacement journal is silently selected. Refresh reacquires the live provider. Renderers clean up subscriptions/timers on unload. Local in-app reminders are available through Identity, but no push/email or offline remote reminder delivery, live presence, secret voting or full Linear/Notion parity is claimed.

## Development and verification

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
node --test scripts/release-policy.test.mjs
```

Offline fixtures cover protocol/adapter behavior; regressions are still being added, so this guide gives no fixed test count. Run these checks on the integrated current sources; this guide does not claim the upgrade passed, and offline results are not host acceptance or release approval. See [core verification and release status](../orbit-collab-core/README.md#verification-and-release-status). **Host UI interaction, native rendering, Canvas/Tasks/Bases interaction, local reminder UI and cross-device sync/delivery remain unverified.** Slash menus, Live Preview lifecycle, keyboard/themes, tab-switch insertion races, reloads and task application need an isolated desktop vault. LSP/syntax checks are not host acceptance. Never use private shared records or paid model calls merely for checks.

## Uninstall

1. Save intended drafts, disable Decisions in Community plugins, and close Obsidian; unsaved inputs have no recovery file.
2. Remove only `<config>/plugins/orbit-decisions/` (only the link for a linked installation).
3. Keep Identity/Board if still used, and preserve native notes, `Agent/collaboration/` and legacy `.orbit-collab/events/`. Do not delete shared history as plugin cleanup.
4. `orbit-decision` fences become ordinary readable code blocks containing IDs. Removing selected references manually does not remove their decisions/history. Historical cleanup needs separate, coordinated authorization.

## License

[MIT](../../LICENSE) © Orbit Labs contributors. See the [Unreleased changelog](CHANGELOG.md).
