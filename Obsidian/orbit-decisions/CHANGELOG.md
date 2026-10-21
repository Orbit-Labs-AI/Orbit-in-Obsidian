# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased

### Changed

- One-click voting: clicking an option saves your ballot. With multiple choices each toggle saves, and clearing the last choice withdraws; only an Other answer waits for **Save answer**. **Save ballot** is gone.
- The decision dialog is redesigned: a header with status, deadline and priority chips; options as selectable cards with counts, percentages, bars and voter avatars; the recorded outcome as a highlighted card; the discussion folded to the latest comment; a **Properties** panel; and a sticky footer with the owner's next step (**Start voting**, **End voting and record the outcome**, **Edit outcome**, **Reopen voting**, **Apply to task**). The owner changes **Priority**, **Linked task** and **Permission** in place; **Save owner changes** and the **Advanced** section are gone.
- **End voting and record the outcome** closes voting and saves the outcome and rationale in one change.
- The creation dialog starts with Yes / No rows (presets **Yes / No** and **A / B / C / D**, add and remove rows), keeps rarely used fields under **More settings**, and offers **Create draft** and **Create and start voting**.
- Decision blocks in notes are compact cards (status, question, deadline, votes, outcome, priority) with **Vote** and **Open details**; voting happens in the dialog.
- **Apply the outcome to the task** is a compact confirmation that states the status change.
- Open decisions show the status **Voting** (投票中 in Chinese), so they no longer share a label with the task status In progress. The **Decisions** list groups **Active decisions**, **Closed** and, when there are any, **Archived**.
- Proposing a decision from a mention or request first gives its source line a block ID, so the decision stays linked when the text changes; when that fails, the creation dialog shows a warning.
- Comments in decision discussions are deleted in two levels (**Delete** with **Undo**, **Delete permanently** with a confirmation), and an archived decision's discussion is read-only.
- Alignment pass: the decision dialog follows the task-details layout (a 280 px properties panel, the shared label column, and a rule with 16 px above and below each titled section). Footer controls start on the edge, also when the footer wraps; note cards, browse rows and the create dialog use the shared inset.

### Added

- **Delete** for the owner (red, two clicks): hides the decision from every view, with its ballots, its discussion and their reactions, and moves its unchanged reference note to the trash. A notice "Decision deleted." offers **Undo** for 10 seconds, which restores everything and recreates the note; the events stay in the vault and in Git. Notes of yours that embed the block are kept and show "This decision was deleted."
- **Archive** / **Unarchive** for the owner (dialog footer, Board card menu): an archived decision stays readable with its results, ballots and discussion, accepts no votes, comments or owner changes, cannot be deleted, produces no reminders and is listed apart. Its note blocks show an **Archived** chip and who archived it when.
- Review decisions of agent pages: a **Page review** chip, a **Reviewed page** section with the page's state, round, remaining steps (**Mark revised**, **Reopen review**) and **Review trajectory**. **Approve** and **Request changes** run the page's review step through Identity, so the page's state and banner stay in step; the owner's voting steps and **Withdraw** are hidden. A review decision raises no vote reminder: the page's review reminder is the review's one to-do.
- API: `create(defaults)` opens the creation dialog with defaults, and `locate(id)` returns the note that holds a decision (the reviewed page for a review decision). Board uses both for **New decision** and to open a decision's note.

### Removed

- **Save ballot**, **Save owner changes**, **Save as draft**, **Create & insert**, the Custom option preset and the voting controls on note blocks.

### Earlier unreleased changes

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

### 0.0.2 iteration (unreleased)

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

### Added

- Initial unreleased 0.0.1 desktop Obsidian plugin, requiring Obsidian 1.5.0+ and the live Orbit Identity v1 provider.
- Theme-native `orbit-decision` fenced JSON references, with the same interactive renderer available in standalone decision modals and through `api.version = 1` / `api.openDecision(id)`.
- Immutable decision creation with A/B/C/D, Yes/No and custom option presets, single/multiple choices, attributed Other responses, eligible GitHub logins, quorum, an optional deadline and an existing-task link.
- Editor-bound creation and insertion after a successful journal write; if the original target changes, a successful creation offers its reference for manual copying instead of editing another note.
- Explicit atomic own-ballot save/update/withdraw actions, transparent per-option voters and totals, and read-only author-labelled Other text. No autosave or editing of other members' ballots.
- Refresh-safe, actor-separated in-memory drafts; invalid, withdrawn and conflicted ballots are excluded by the shared tally. Explicit own-ballot conflict resolution confirms a complete replacement or withdrawal and preserves history.
- Owner-only close/reopen and deliberate outcome/rationale controls. Neither a majority, quorum nor a deadline automatically records an outcome. Explicit `taskId` linking and dynamic Orbit Board task navigation.
- Dynamic provider lookup, actionable unavailable/read-only states, bounded validation Notices, plain-text labels, and renderer subscription/timer cleanup.
- A three-file installer that preserves journal/settings data, source-build metadata, syntax checks, and complete English/Simplified Chinese installation, privacy, limitations and uninstall guides. Shared core builds/tests and isolated Obsidian host acceptance remain separate integration checks.
