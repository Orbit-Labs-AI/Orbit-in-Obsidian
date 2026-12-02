# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased

Toward Orbit Collab 0.1.0 (not released; the changes below are part of its development builds, the newest being 0.1.0-dev.12).

### Development build 0.1.0-dev.12

#### Improved

- Voting, starting and ending votes, saving the context, archiving and the other owner actions no longer refresh all of Orbit Identity first, so results appear sooner; a record changed meanwhile is refused with a message to refresh, and the draft stays.
- After you vote in the decision dialog, the counts, bars and voter avatars update at once; a refused save puts them back and says why. While a save runs, the pressed button keeps focus and shows that it is pressed, with a spinner only after a moment, and the other controls no longer turn grey; creating a decision marks only the pressed button busy, and if the dialog closed first, a notification says the decision was saved.
- A decision card that loads older history shows a placeholder at once and draws the decision as soon as it loads; older decisions on cards and the Board appear together, about one frame after they are first shown; a failed or slow load says so and offers Retry.
- Decision cards in notes no longer redraw when you return to Obsidian or when unrelated records change, and their discussion shows only a button with its count until you open it.
- Browse decisions updates rows in place without losing keyboard focus, the arrow keys move between rows, and the Page review chip appears as soon as the review changes.
- The quick vote uses the shared overlay, so its date picker, focus and Escape behave like other popovers; Undo after starting a vote in a note or deleting a decision is an Undo button in an Orbit notification, and the removed, restored and failure messages of those flows use the same notifications, which close when Orbit Decisions is turned off.
- The decision and New decision dialogs open faster: an editor is created only when you edit the context, choose Other or open More settings; plain-text questions and options appear at once without the Markdown renderer.
- The change history and review trajectory dialogs show a placeholder while they load and update in place; opening a decision or comment from a history row shows a spinner after a moment, and a second click does nothing.
- At startup Decisions no longer reads every note to find decision blocks: only notes changed since last time, while Obsidian is idle; it evaluates 30 modules at load instead of 78.
- The option and progress bars animate with a transform within 100 ms; their ends are square, a side effect of animating them by scaling.

#### Fixed

- Votes inside list items, callouts and quotes are found too: Open source appears, and deleting their note archives the decision like any other.
- A vote inserted under a numbered item stays inside the item, also when the item's text repeats its number; a vote inserted after a quoted line with text starts on the next line instead of adding a stray ">" to that line.
- Inserting a vote at the end of a code block's opening line is refused, and at the end of a closing fence or comment line it is no longer refused by mistake.
- While the team enforces its folder rules, a vote's block still goes into a note you may not edit, as before, because Orbit Sync lets exactly that block out. What Orbit Sync would hold there is refused before anything is written, instead of leaving a change that Orbit Sync keeps on your device: turning a list into a vote, and an agent's @ line inside a list item or a quote, naming someone outside the team, or `@all`/`@everyone`. The message names the people in charge, or says that the rules are still loading.
- One-click voting refuses a review decision even before the review list has loaded, and clicking an option of a review decision whose review is not loaded yet no longer casts a plain ballot: it asks you to review on the page.
- A priority or permission change made while another save ran is no longer dropped, and an option clicked while another save ran is saved right after; Cancel and other buttons no longer stay unavailable after a decision failed to load once; editing a vote without changes no longer reports "Saved."
- Escape closes the quick vote also while it saves, and a failure after it closed shows as a notification; when a quick vote fails to save, its message fills in names such as the people in charge.
- Rows in Browse decisions are no longer buttons that contain buttons, so screen readers read them correctly.
- Loading older decisions, or one decision from older history, ends after 15 seconds with a reason when nothing answers; a decision that arrives later still shows.
- Reference-style remote images are replaced by their alt text before rendering, so they send no request, and a link later on the line is no longer swallowed as an image; a "<" inside an indented code block of a decision's context shows as written instead of "&lt;".
- When saving a decision or a ballot is refused (an invalid field, not the owner, a record changed meanwhile), the reason shows in Chinese instead of only the general message; a low-level error without a translation shows a general message, and the raw text goes to diagnostics.
- The change history and review trajectory dialogs show an error with Retry when the history fails or Orbit Identity is missing, instead of a loading text that never ended; their errors, such as "Decision unavailable", show in Chinese also when opened from Identity, Notify or Projects.

#### For agents and developers

- The dialogs write through Identity's `api.mutate` with `expectedHeads` and never call `api.refresh()` first (agent requests still refresh first). Where `api.access.can("edit", path)` refuses with `enforced: true`, Decisions refuses with `code: "access"` only the writes that Orbit Sync's guard would hold: `captureSource` with `replace: true` (Turn into a vote), and for `decision.create` with `insert` an @ line that `mentionGoesOut` does not let out, judged on the dry-run placement before anything is written; the block itself goes in. Its tests run Orbit Sync's `access-guard.js` `judgeChange` on what Decisions writes.
- Cards wait on Identity's batched warm (`api.warming([key])`) and call `api.thaw` only beside an Identity build without it or on the member's Retry; they subscribe to `store.records` and `identity.actor` on the change bus and no longer listen to `orbit-workspace:changed`.
- The block index (`orbit-decisions-homes`, schema 1) also keeps `stamps` of the notes it read, built at the startup scheduler's `idle` priority (`decisions:homes`); the Git backfill (`decisions:backfill`) runs only while some decision has neither a known placement nor a reference note. The installed build ignores the new field.
- `QuickVote` options gain `owner`; busy controls follow the kit's `runBusy`; the refusal catalog is `orbit-core/locales/collab/decision-refusals.js`.

### Earlier development builds

- **48x faster ballot tallying, grace-period timer refresh, and ballot lookup fixes (0.1.0-dev.9).** Memoized decision state and ballot tallies per journal revision (48.3x benchmark speedup), fixed card redraw scheduling when the 2-minute `VOTE_GRACE_MS` counting window expires, and tightened voter ballot lookup matching.

- **Newest first in Browse decisions.** Active decisions by priority, then the latest change; closed ones by when voting ended; archived ones by when they were archived, newest first.
- **Admins without the wait.** Admins edit, end, reopen and otherwise change others' decisions at once; the nine "waiting for members' updates" checks are gone. The change is written in the owner's name with an admin receipt, so every member's build reads it.
- **One redraw per change (0.1.0-dev.4).** Decision cards in notes redraw once per animation frame for the several events that one change fires.
- **Fewer ballot events (0.1.0-dev.5).** A multiple-choice ballot saves once, 1.5 s after the last click, when focus leaves the options or when the dialog closes, so ticking three options is one event; a click while a save runs is saved after it instead of being lost. A ballot save names the revision it replaces, so it never overwrites a ballot saved meanwhile elsewhere.
- **Every decision block counts (0.1.0-dev.5).** Blocks in list items, quotes and callouts and `~~~` fences are found like top-level ones: by the index of deleted pages, by **Open source** and `locate`, and in a pasted reference. A block in an archived page keeps its decision live instead of letting a deleted page archive it.
- **Front matter after a byte order mark (0.1.0-dev.5).** An agent's vote with `insert.line: 0`, and the slash menu and commands, recognize front matter that starts after a byte order mark.
- **Decision format 2: counting, three extensions, Other in the lead (0.1.0-dev.5).** For two minutes after a deadline a vote reads **Counting** with the time of its result and takes no ballot; an unanswered vote extends at most three times, then ends and waits for its owner; when Other leads a single-choice vote, it reads "Other leads, waiting for the owner" and its owner chooses the result with **Choose the result** (agents: `decision.end` with `choice`). Edit previews count like the vote's state. Format 1 is unchanged.
- **Fewer redraws (0.1.0-dev.5).** A card redraws only when its decision, its ballots, the decisions that supersede it or the reader changed, not on every save of any note; cards, the dialog and Browse decisions share one listing of ballots, comments and decisions per journal change; **Open source** asks the index of decision blocks instead of reading every note; a card's or dialog's thread is not refreshed a second time; change histories reload only for a change of their own decision or page.
- **Shared speedups (0.1.0-dev.4).** Decision discussions share one listing of comments, and path checks are reused briefly (see Orbit Identity and Orbit Comments).
- **Buttons on the suite's UI kit (0.1.0-dev.6).** Every button of the card, the decision dialog, Browse decisions, New decision, the quick vote and the Undo notices is the kit's button in one variant (primary, secondary, quiet, danger, link) at the kit's sizes (28 px, small 24 px). Dialog footers put the alternative on the left and Cancel, then the primary action, on the right; the trash arms as a red fill and still needs a second click; the quick vote's **Start voting** carries its shortcut; the reviewed page, linked items and a newer decision open from kit links; loading older decisions shows a spinner; a focused button shows one focus ring instead of two. A superseded decision's banner names the newer decision with a link that wraps with its sentence.

## 0.0.9 — 2026-10-29

Released with Orbit Collab 0.0.9. Round "Feature 3": admins manage others' decisions, and `api.vote` lets Notify cast a ballot.

- **`api.vote(id, choices)`** casts your ballot from Notify's To-do with the dialog's checks (voting now, eligible, current options, no Other); a review decision is answered on its page instead.
- Admins (the team's maintainers, Orbit Identity 0.0.9) have every owner action on other members' decisions: start, end and reopen the vote, context, priority, linked task, permission, links, editing under decision format 2, Apply to task, archive, unarchive and delete. Ballots stay the voter's own and a tie stays the tie-breaker's.
- An admin's writes into another member's decision record are disabled, with the waiting members in the tooltip and in a quiet line in the Properties panel, until every member runs Orbit Collab 0.0.9; archive, unarchive, delete and Apply to task do not wait.
- A quiet line in the Properties panel reads "As an admin, you can change {name}'s decision." ("You are changing {name}'s decision as an admin." while editing).
- Agent requests follow the same rules; a write that waits fails with `admin-wait`. Decisions configures the shared permission checks with Identity's `isAdmin` on load.

## 0.0.8 — 2026-10-29

Released with Orbit Collab 0.0.8. The build includes the shared fixes for store layout 2 (member folders, history packing), the property model's new notification properties and the shared translations; Decisions itself did not change.

## 0.0.7 — 2026-10-29

Released with Orbit Collab 0.0.7. The build includes the shared discussion state (comments.js `topicState`: a discussion closed by its person in charge counts as resolved), the translations of Board's **Resolve discussion** and the license notice that names Orbit Labs; Decisions itself did not change.

## 0.0.6 — 2026-10-29

Round "Feature 2": Decisions follows the new store layout.

- **Store layout.** Decision notes and the checks that keep votes out of the store follow the collaboration store's layout: from `Agent/collaboration/` to `collaboration/` at the vault root once the team moves the store.

## 0.0.5 — 2026-10-27

Released with Orbit Collab 0.0.5. The build includes the shared translation that Orbit Sync's new status line uses; Decisions itself did not change.

## 0.0.4 — 2026-10-26

Round 6 ("Bug Fix 3"): page links follow moved pages.

### Fixed

- A decision's page links follow renamed and moved pages: they are shown and opened at the new place, and the owner's next edit stores the new path (decision format 2). Agent output (`decision.get`, `decision.query`) lists the current paths, and `decision.link` removes a link by its old or its new path.
- The decision history and review trajectories list page moves ("Related document “A” moved to “B”").

## 0.0.3 — 2026-10-23

### Changed

- Rebuilt with the shared core of the Orbit collaboration suite 0.0.3 (account state, editing sessions, team settings applied live by the other plugins). Orbit Decisions itself has no new behavior.

## 0.0.2 — 2026-10-22

First release of Orbit Decisions: attributed votes started in place, with results computed from the ballots and a Git-style history.

### Changed: nothing is written when a deadline passes

- **Every surface shows the vote as every device computes it** (Identity's computed vote state): before its deadline a vote is **Voting**; from its deadline on it is **Closed** (已结束) with the result its ballots give, on the dialog, note cards, Browse decisions and Board (ended votes move to Closed). A tie reads "Tied, waiting for {name}" (平票，等待 {name} 拍板) until the tie-breaker chooses; under decision format 2 a vote nobody (or too few) answered runs 3 more days and reads "No votes by the deadline, extended to {date}" (截止时无人投票，已延长到 {date}). There is no deadline job, no automatic close, extension or repair, and no device setting for them.
- **End voting** is for a vote that is still running; after the deadline there is nothing to end, and `decision.end` answers the computed state. The tie-breaker's choice is a tie-break record that every device reads as the result (the owner who breaks a tie closes it), two minutes after voting ended. **Reopen voting** after the deadline asks for a new deadline (decision format 2), or reopens a closed vote with its ballots closed (format 1). `decision.get` and `decision.query` return the computed state; `decision.apply` takes the result of a vote that ended at its deadline.
- **Conflicts between your devices** (one ended a vote, the other reopened it, or both moved its deadline) wait for you: the dialog's **Resolve conflicts** step lets you pick the status, result or deadline among the versions, or what the votes give.

### Fixed (review of quick creation and ties)

- **Tie-breaks:** the tie-breaker waits two minutes after voting ends (also `decision.tiebreak`), and can break the tie again when the recorded choice no longer counts.
- **Tie-breaks:** the tie-breaker waits two minutes after voting stops (also `decision.tiebreak`), and can break the tie again when the recorded choice no longer counts.
- **Undo after a quick vote:** after `/投票` or **Turn into a vote**, a notice reads **Vote started · Undo**; **Undo** deletes the vote and takes its block out of the note (restoring the list). Editor undo alone keeps the vote.
- **Where a vote goes:** **Start a vote at the cursor** and **Insert a new decision** never put a vote into front matter, a code block or a comment, never split a line and never replace selected text (the vote goes below it); over a selected list, **Start a vote at the cursor** turns it into a vote. Obsidian `%%` comments and indented code blocks in lists now count like HTML comments and fences, also for agents' `insert` places.
- **The quorum can be at most the people who can vote** (the eligible voters, or every member), in the dialogs and in `decision.create`, `decision.edit` and `decision.propose`.

### Added (decision format 2, once the team switches it on in Orbit Identity)

- **Edit a vote in place.** The owner of a draft or open vote gets **Edit**: the question, the options (kept options keep their IDs and ballots, new ones get IDs the decision never used; drag or Alt+↑/↓ to reorder), voting mode, deadline, quorum, eligible voters and Other, with **When you save** saying which ballots become void and that voters are asked to check their vote again. **Save changes** writes only what changed. Before format 2 the owner reads one quiet line that editing comes with it.
- **Ballots after an edit:** **Votes to check** marks ballots cast before the edit (**Cast before the edit**, a dashed ring on the voter's avatar) and void ones with their reason; a voter reads "Your vote is void: {reason}. Please vote again." or "You voted before the edit: {choices}" with **Keep my choice**, which casts the same choices again. Note cards read **Check your vote**.
- **Links** to tasks (the linked task first), pages and decisions (**Supersedes**, **Follows**, **Related**) through the shared pickers, removed with ×, plus the decisions that link here (**Superseded by**, **Follow-up**); a superseded decision says "Superseded by {title}" at the top and on its card.
- **Tie-breaks on other members' votes:** the owner's **End voting** on a running tie ends voting now; the tie-breaker chooses among the tied options only (**Tied: break the tie**), and that choice is the result.
- **Unanswered votes run 3 more days:** a vote with no counted voter or below its quorum at its deadline runs 3 more days, again while that holds (computed, nothing written).
- Agent requests `decision.edit`, `decision.link` and `decision.tiebreak`; `decision.get` returns `tiebreak` and `linkedFrom`; `decision.end` on a running tie answers `stopped`.

### Changed

- Request errors keep their code in `error.code` only; the message no longer starts with "{code}: " (the CLI bridge prints "[code]").
- Void ballots are no longer counted as "not counted; review More" in the tally line: **Votes to check** lists them with their reason.
- Context, the Other answer and the new decision's context are Live Preview editors (Mod+Enter saves). **Linked task** (Properties and the creation dialog) uses the shared task picker: a removable chip and **Link task** / **Change**.
- `api.openDecision(id, { ballot, commentId })`: with `commentId` the dialog opens with its discussion scrolled to that comment and flashed.

- **Ending a vote sets the result.** **End voting** replaces the owner's outcome form: a single choice records its unique top option (Other included), a multiple choice closes with the final per-option counts as its result, a tie is broken by the team's tie-breaker (the owner when there is none) by choosing among the tied options only, and a vote with no votes or below its quorum cannot end yet, with the reason beside the button. **Reopen voting** clears the outcome. From its deadline on, a vote's result follows from its ballots on every device (see above).
- **The creation dialog is one page**: the question and the options first; voting mode, deadline (date picker and time), voters, priority, quorum, linked task, permission, Other and context under **More settings**, whose header names what differs from the defaults. **Start voting** is the primary action, **Save as draft** the secondary one; Board's + and `api.create` open it.
- Decision cards in notes show **Result: {counts}** for a closed multiple-choice vote and a **Tied** chip while a single choice is tied; the dialog shows the multiple-choice counts as its result card.
- The owner edits the **Context** in place (**Edit context** / **Add context**, saved against the displayed revision); a rationale written when a vote ended the old way still shows with its outcome.
- `decision.query` returns `{count, older, decisions}` summaries with filters instead of raw records; `decision.open` on a closed decision clears its outcome; by-ID requests accept a unique 8-character prefix and load packed decisions first; refusals carry a code.

- One-click voting: clicking an option saves your ballot. With multiple choices each toggle saves, and clearing the last choice withdraws; only an Other answer waits for **Save answer**. **Save ballot** is gone.
- The decision dialog is redesigned: a header with status, deadline and priority chips; options as selectable cards with counts, percentages, bars and voter avatars; the recorded outcome as a highlighted card; the discussion folded to the latest comment; a **Properties** panel; and a sticky footer with the owner's next step (**Start voting**, **End voting**, **Reopen voting**, **Apply to task**). The owner changes **Priority**, **Linked task** and **Permission** in place; **Save owner changes** and the **Advanced** section are gone.
- The creation dialog starts with Yes / No rows (presets **Yes / No** and **A / B / C / D**, add and remove rows).
- Decision blocks in notes are compact cards (status, question, deadline, votes, outcome, priority) with **Vote** and **Open details**; voting happens in the dialog.
- **Apply the outcome to the task** is a compact confirmation that states the status change.
- Open decisions show the status **Voting** (投票中 in Chinese), so they no longer share a label with the task status In progress. The **Decisions** list groups **Active decisions**, **Closed** and, when there are any, **Archived**.
- Proposing a decision from a mention or request first gives its source line a block ID, so the decision stays linked when the text changes; when that fails, the creation dialog shows a warning.
- Comments in decision discussions are deleted in two levels (**Delete** with **Undo**, **Delete permanently** with a confirmation), and an archived decision's discussion is read-only.
- Alignment pass: the decision dialog follows the task-details layout (a 280 px properties panel, the shared label column, and a rule with 16 px above and below each titled section). Footer controls start on the edge, also when the footer wraps; note cards, browse rows and the create dialog use the shared inset.

### Added

- **Quick vote**: `/投票` or `/vote` (and **Start a vote at the cursor**) opens a compact popover at the cursor with the question, the options one per line and an optional deadline; **Start voting** or Mod+Enter creates, starts and inserts the vote in one editor change, Escape leaves the note unchanged, and **More settings…** continues in the full dialog. `/决策` and `/decision` open the full dialog; a bare `/` offers both.
- **Turn into a vote** in the editor menu turns a selected Markdown list (bullets, numbers or checkboxes) into a vote: the items become the options, nested items join their item, the line above becomes the question, and one Cmd+Z restores the list.
- **Change history**: a decision's Git-style history (created, started, ended with its result, reopened in rounds, context, settings and definition changes as field diffs, ballots, comments, the tie-breaker's choice, archiving, and the computed steps nobody writes: 3-day extensions and the end at the deadline) in the same graph as the review trajectory, from the dialog's header and the **Decisions** list. `trajectory.js` adds `decisionTimeline(api, id)` and `openDecisionHistory(app, id)`.
- **Older decisions**: the **Decisions** list loads packed decisions from **Show {count} older decisions**; note cards and dialogs of a packed decision show a neutral loading line until it loads.
- Agent requests `decision.get`, `decision.create` (create, start, insert into a page after a line, a matching line or a heading's section, with an `@所有人` or `@login` line), `decision.end` and `decision.delete` (returns the receipt for `journal.restore`).
- **Delete** for the owner (red, two clicks): hides the decision from every view, with its ballots, its discussion and their reactions, and moves its unchanged reference note to the trash. A notice "Decision deleted." offers **Undo** for 10 seconds, which restores everything and recreates the note; the events stay in the vault and in Git. Notes of yours that embed the block are kept and show "This decision was deleted."
- **Archive** / **Unarchive** for the owner (dialog footer, Board card menu): an archived decision stays readable with its results, ballots and discussion, accepts no votes, comments or owner changes, cannot be deleted, produces no reminders and is listed apart. Its note blocks show an **Archived** chip and who archived it when.
- Review decisions of agent pages: a **Page review** chip, a **Reviewed page** section with the page's state, round, remaining steps (**Mark revised**, **Reopen review**) and **Review trajectory**. **Approve** and **Request changes** run the page's review step through Identity, so the page's state and banner stay in step; the owner's voting steps and **Withdraw** are hidden. A review decision raises no vote reminder: the page's review reminder is the review's one to-do.
- API: `create(defaults)` opens the creation dialog with defaults, and `locate(id)` returns the note that holds a decision (the reviewed page for a review decision). Board uses both for **New decision** and to open a decision's note.

### Removed

- The owner's outcome form (**Record the outcome**, "Counts never choose the outcome", **Edit outcome**, **Save outcome**) and the dialog's **More → Activity** list, replaced by **Change history**.
- **Save ballot**, **Save owner changes**, **Create & insert**, the Custom option preset and the voting controls on note blocks.

### Earlier changes

- Decision threads come from Orbit Comments. Without it, decision blocks in notes have no comment button and the decision dialog shows "Enable Orbit Comments to read and write comments." Threads refresh when Orbit Comments is enabled, reloaded or disabled; unsent drafts are kept.

- A decision block inside an archived note shows only an **Archived** notice with its question: no voting, owner actions or discussion. The `/decision` suggestion and the insert command refuse archived notes.

- New **Browse decisions** list (command **Browse decisions or open the selected reference**; its ID `open-decision` is unchanged): decisions sit under **Open decisions** (Draft, Open) and **Closed decisions**, each a collapsible, counted list; Closed starts collapsed. Rows show the status chip, Markdown title, priority, people and Discussion / Copy reference / Open icons. Pasting a reference moved into Advanced.
- Decision cards and rows use one vertically centered line: status chip, title, priority label and icon actions. Fixed-height chips no longer sit lower than the title.
- Priority shows as a colored left border on draft and open decisions (urgent red, high orange, medium yellow, low gray) plus a small label; closed decisions are muted. A proposal made from a task inherits its priority.
- The comment button in the decision header opens the discussion inline under the card, also inside the decision dialog; there is no separate panel. The composer is Obsidian's Markdown editor with Live Preview: Mod+Enter posts and Escape collapses, with a text area and live preview as fallback. `api.openDecision(id, { discussion: true })` opens the dialog with the thread expanded.
- No popups for saved ballots, voting changes, owner changes, inserted decisions or copied references: results and errors appear in a status line next to the action. A popup remains only for a command with no open dialog.
- Hover tooltips that came from container labels are gone. Raw decision IDs are no longer shown (the created reference stays in a collapsed Advanced section), owner and voter facts show aliases, and "Participants" now reads "Eligible voters". The Chinese UI calls the owner 创建者 throughout, and every new string is translated.

- Render all comment drafts/edits/saved bodies with native live Markdown and LaTeX, await/cancel stale generations and clean up Components. Add Like AND Dislike with independent actor-owned revisions, neutral withdrawal and explicit conflict handling, never changing ballots/outcomes. Update bilingual notes for selection shortcuts and stacked identity underlines; no version bump or real-host verification claim.

- Reuse root-author resolve/reopen and revision-guarded discussion actions without changing voting. Document the standalone Comments plugin, shared document/task/mention/decision Posts aggregation, immutable thread identity and conservative range/rename handling; no second store, arbitrary source rewrite, Word/.docx implementation or host-acceptance claim.

- Document Identity's local ReminderService for eligible decision participants, draft/deadline owner action and comment mentions, alongside assignment, missing-deadline, 3-day due-soon/overdue daily and review reminders. Use **Show my reminders**, the local inbox, persistent status count/hints or `reminders.list` / `reminders.ack`, without automatic reminder Notice popups. Assigned, nonarchived document review remains pending even when execution is done/canceled; reminders never vote, close decisions or infer/apply outcomes.
- Keep receipts in device-local `reminders.json`; `remindersEnabled` defaults to `true` and controls new-item status hints and their `shown` receipt recording, not the inbox, pending count or shared state. Other actors receive their own reminders only after shared data sync and running Identity locally. No push/email/offline remote delivery or verified multi-device acceptance is claimed.
- Clarify document/range comment mentions: require the optional CommentsService's validated, allowed source binding and an unresolved, conflict-free root, without inferred source reattachment or edits. Reminder list `kind` adds `document`, opened through the optional `orbit-comments` API; `task`/`decision` still open through Board/Decisions, and whole-document task/review reminders remain `task`.
- Document immediate visible-inbox clearing/re-rendering on actor/scope invalidation and diagnostic errors, rather than retaining stale actor content. Explicit-action error/validation Notices remain separate from reminders.
- Clarify document-task opt-in and frontmatter-only task application preserving the body, editorial `status: review` and `Author` (including `[]`). Workflow `document.update` likewise records the audit actor without appending a contributor; use `document.author` for explicit appends. Canonical multi-contributor `Author` never grants document or decision ownership; explicit `Author: []` blocks automatic attribution/legacy fallback, and Agent `document.create` records its operator only as audit actor by default. Native human notes use dates/Author/owner without people tags. No version or release change.

- Default Decisions UI to Simplified Chinese through the shared catalog, with English selected in Identity. Translate controls/help/errors without changing saved user content or protocol identifiers.
- Add optional decision priority (`none` by default), selectable at creation and editable only by the owner. Priority is mutable metadata, not an immutable voting definition; only draft and open cards show priority borders.
- Render question/options/outcome/rationale Markdown with lifecycle cleanup and add the shared inline discussion with nested replies and refresh-safe in-memory drafts. Preserve explicit ballot saves, author-only comment edits and owner-only lifecycle/outcome controls.
- Align note cards and tighten spacing. Keep raw UUIDs/hashes out of ordinary notices and cards; explicit reference copying remains available.
- Update both guides for member-task storage, source-preserving mention promotion, aliases/folder rename safety, safe-vault defaults, local permission guards and external Obsidian Git boundaries. Existing scopes/history/unknown authorship remain protected; no new verification pass or release is claimed.
- Focus decision cards on the question, options/counts, status and voter circles. Move metadata, saved-ballot details, owner fields/actions and reference tools into collapsed Advanced; keep Question, Options and Priority above Advanced during creation.
- Remove visible raw IDs, empty-voter/outcome placeholders and repeated guidance. Keep unsaved-draft and read-only/conflict warnings, explicit ballot saves and outcome confirmation intact; toggling Advanced preserves drafts.
- Disambiguate duplicate task titles with source/project context or stable numbered labels instead of UUIDs. Outcome confirmation shows the chosen option label, not its internal ID.

### 0.0.2 iteration

- Update Identity, Board and Decisions together. Add `/decision` and `/vote` editor suggestions with `/决策` and `/投票` aliases; Obsidian's core Slash commands can invoke the registered insertion command.
- Add task/candidate-context draft proposals from Board and Agent `decision.propose`, with reference notes under `Agent/collaboration/decisions/`. Saved definitions remain immutable even in drafts: revised questions require new proposals, not edits to the old definition.
- Add member pickers and local circular initials for participants, owners and transparent voters, without remote avatars. Ballots and personal Other responses still require explicit own saves; counts never decide an outcome.
- Let the owner explicitly open reviewed drafts, conclude voting, and separately confirm applying a closed, recorded outcome to a linked task. Agent requests require current decision/task revisions; linking or reaching quorum does not automatically change work.
- Pin persistent native source IDs before durable decision links and use full document-hash guards for task source edits. Preserve original-editor insertion and manual-copy recovery if the target changes after creation.
- Document new `Agent/collaboration/` events, derived indexes and append-only history, including external observations with `observedBy` and `actor: null`. Legacy events remain readable and are mirrored byte-exact, originals retained and identical UUID events deduplicated.
- Refresh bilingual setup, defaults, local Agent integration and trust limits. No Git sync, authenticated identity, full Linear/Notion parity or host acceptance is claimed. Regressions are still being extended; host interaction, native rendering and cross-device sync remain unverified.

- Recheck the live provider, captured actor/decision owner and reviewed decision heads at the final task write when applying an outcome. A late provider or decision change stops application; local guards do not provide a distributed transaction or cross-record rollback guarantee.
- Recheck actual `TFile`, path/current lookup, current scope and actor inside source process callbacks. Invalid shared scope remains blocking until repaired, physical path aliases cannot bypass protected source folders/vault-root containment, and duplicate unpinned IDs cannot collide with pinned siblings.
- Document Board's fresh JSON Canvas 1.0 snapshots for 1–200 filtered Tasks or Mentions & requests, not the Decisions tab. Identity `workspace.canvas` and Board `api.exportCanvas(ids, { title })` use queried IDs and an optional title, creating `Agent/collaboration/canvases/<uuid>.canvas` without overwriting canvases, pinning sources or writing tasks. Native cards link Markdown/existing anchors (the whole note without an anchor), legacy tasks use captions and included dependencies become edges. Layout/caption/group edits do not assign members, change status or apply outcomes; linked-file edits use native Markdown and normal indexing. Canvas core is required for viewing; no undocumented Canvas APIs are used.
- Document public Identity `refresh({ identity: true })` option forwarding and snapshot privacy. Recheck integrated sources rather than treating earlier results as proof for this upgrade; host UI/Canvas/Tasks/Bases interaction and cross-device sync remain unverified. Keep 0.0.2 Unreleased, not a publication.

The earlier unreleased 0.0.1 entries below are retained as implementation history; the 0.0.2 notes above supersede changed defaults and behavior.

### Added in 0.0.1

- Initial unreleased 0.0.1 desktop Obsidian plugin, requiring Obsidian 1.5.0+ and the live Orbit Identity v1 provider.
- Theme-native `orbit-decision` fenced JSON references, with the same interactive renderer available in standalone decision modals and through `api.version = 1` / `api.openDecision(id)`.
- Immutable decision creation with A/B/C/D, Yes/No and custom option presets, single/multiple choices, attributed Other responses, eligible GitHub logins, quorum, an optional deadline and an existing-task link.
- Editor-bound creation and insertion after a successful journal write; if the original target changes, a successful creation offers its reference for manual copying instead of editing another note.
- Explicit atomic own-ballot save/update/withdraw actions, transparent per-option voters and totals, and read-only author-labelled Other text. No autosave or editing of other members' ballots.
- Refresh-safe, actor-separated in-memory drafts; invalid, withdrawn and conflicted ballots are excluded by the shared tally. Explicit own-ballot conflict resolution confirms a complete replacement or withdrawal and preserves history.
- Owner-only close/reopen and deliberate outcome/rationale controls. Neither a majority, quorum nor a deadline automatically records an outcome. Explicit `taskId` linking and dynamic Orbit Board task navigation.
- Dynamic provider lookup, actionable unavailable/read-only states, bounded validation Notices, plain-text labels, and renderer subscription/timer cleanup.
- A three-file installer that preserves journal/settings data, source-build metadata, syntax checks, and complete English/Simplified Chinese installation, privacy, limitations and uninstall guides. Shared core builds/tests and isolated Obsidian host acceptance remain separate integration checks.
