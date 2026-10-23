# Orbit upgrades: development verification

This is an acceptance record, **not a release or deployment approval**. Unless a
section says otherwise, no live shared vault was changed, and no commit, push,
release or publication was made.

## Round 5 (2026-10-23): one account, one team configuration, edits announced when finished

`yhyfhgs` asked for the same TeamHub state on every device of one GitHub
account, the maintainer's layout and plugin settings for every member, fewer
and clearer sync conflicts, no repeated notifications while someone is still
editing, Split Explorer in the suite with normal dragging and path-keeping
archive drops, and a distribution notice after each installed upgrade. The
behavior is described in [CONTRACT.md](../Obsidian/orbit-collab-core/CONTRACT.md)
("Account state", "Editing sessions and presence", "Git activity feed",
"Release records", "Team settings", "Team layout and account tabs", "Split
Explorer in the suite"). Work on `orbit-collab` from `9a7d753` on, by five
workers with disjoint files and a docs pass; nothing here was run against
TeamHub.

### Checks by area (worker reports, before integration)

- **Notify** (account state, deterministic feed, releases, cards):
  `node --test Obsidian/orbit-notify/test/*.test.cjs` 21/21 (two tests
  adapted on purpose: hand-built buckets gain `feed: 2`); core and Identity
  230/230; release policy 31/31; `build.mjs --out` built all six plugins. A
  scratch Git repository with three simulated devices: an open editing
  session of three commits was held, then produced the same two rows (same
  IDs and times) on a device that pulled per commit, one that pulled once and
  a new device that backfilled. Two-device account state: an archive on one
  device kept a renewed deadline archived on the other; restore and
  `readBefore` worked. Fake-DOM renders of an edit row, a task card and a
  release card. A read-only backfill over TeamHub's real history (Git only
  read, working tree clean): 1,844 commits into 220 changes in 3.6 s.
- **Identity, Board, Comments** (receipts in account state, live team
  settings): core and Identity 230/230; scratch checks of two devices of one
  login (migration with marker, the other device seeing the acknowledgement,
  the no-device fallback, an invalid `reminders.json` reported and left
  byte-identical), Identity's `onExternalSettingsChange` (applied, events
  fired, no-op when unchanged, invalid values kept out) and Board's locked
  view options: all pass. No Obsidian host was opened.
- **Orbit Sync** (trailers, hot fetch, derived merge, commit guard, conflict
  card, presence, team layout, `.gitignore` block): scratch engine check
  11/11 against real Git repositories, presence and tracker check 11/11, a
  fake-DOM card check, and the `.gitignore` block against a copy of TeamHub's
  `.gitignore` (exactly the intended files tracked). Two isolated hosts
  (maintainer and member) on the e2e harness: team settings on the member,
  the maintainer's `.gitignore` block, the member's commit carrying
  `Orbit-Editing … Shared.md#Part%20A`, the maintainer seeing that presence
  (API, pill, status bar), one conflict record rendered as the compact card,
  resolving it, `layout.json` written and applied, an external change to an
  open note starting no session (after the fix `d980ae8`), typing starting a
  session under the right heading: all pass. The later change to a
  startup-only team layout (`54988d0`) was checked offline only.
- **Split Explorer** (drops, archive, undo, suite adaptation): `npm test`
  105/105 (one test adapted on purpose: the settings shape gains `archive`);
  scratch drop checks 17/17 after the follow-up `f0adf36`; one isolated host
  (Obsidian 1.14.4) 7/7: the native folder highlight, a drop into an Agent
  folder without a duplicate `项目`, undo, an archive merge with a dated
  suffix and the source removed, exact undo, a label drop that changes only
  the section, no console errors.
- **Release policy and docs:** Split Explorer moved into the `orbit-collab`
  tool (`32fbb57`); `node --test scripts/release-policy.test.mjs` 31/31 with
  the one Split Explorer test rewritten for the suite path.

### The end-to-end harness

`Obsidian/orbit-collab-core/e2e/` ([testing guide](../Obsidian/orbit-collab-core/docs/testing.md))
creates a bare remote and device clones under the system temp folder (it
refuses a root inside a Git work tree), builds the plugins with
`build.mjs --out`, and runs each device in its own Obsidian instance with its
own `HOME`, `--user-data-dir`, mock keychain and debugging port; banners and
the clipboard are stubbed. Scenarios: `smoke`, `concurrent-edit`,
`same-account`, `editing-hold`, `split-drag`, `team-config`, `release`.
`smoke` passed three times before integration; the other scenarios were run
once only against the unfinished tree to shake out the scenario code.

Finding: **Obsidian 1.14.4 has no `app:quit` command.**
`app.commands.executeCommandById('app:quit')` returns `false` and does
nothing, which explains test windows left open on 2026-10-22. The harness
quits with `require('@electron/remote').app.quit()` and then verifies that
the process with that user-data-dir is gone and the port is closed; every
run so far ended that way without a SIGTERM.

### Integrated end-to-end run

Four integrated runs of `node e2e/run.mjs --sync-json <planned TeamHub
sync.json>` on macOS 27.2 with Obsidian 1.14.4 (three isolated instances:
`maint`, and `bob1` and `bob2`, two devices of one member; a temporary bare
remote), each opened once and each verified closed afterwards:

| Run | Build | concurrent-edit | same-account | editing-hold | split-drag | team-config | release |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `9b62793` | PASS | FAIL | FAIL | PASS | FAIL | FAIL |
| 2 | `f1a3836` | PASS | FAIL | PASS | PASS | FAIL | FAIL |
| 3 | `45fe5c7` (three scenarios) | — | FAIL | — | — | FAIL | PASS |
| 4 | `47825ea` | PASS | PASS | PASS | PASS | PASS | PASS |

Run 1 found real defects: a release record committed by a member produced an
update to-do on the maintainer's device, and Identity's mention reminders
bannered twice while another member was still typing (the feed's grace period
after a backfill). Both were fixed, together with the findings of three
independent agent reviews, before run 4. The other failures of runs 1–3 were
scenario expectations that no longer matched the integrated design (the hold
of trailer-less commits, startup-only team layout, menus and modals that
background hosts do not render), fixed in the scenarios. Run 4: 76 checks
passed, among them identical activity row IDs on both of bob's devices, a read
mark and a to-do archive reaching the other device, exactly one notification
and one banner about 4 minutes after an editing session, a drop into Archive
rebuilding `Archive/项目/…` with an exact undo, the maintainer's
`showHidden: false` and sidebar layout reaching the member, and a forged
release record producing nothing.

### Not verified

Visual review of the redesigned Notify rows and cards, the Sync status panel
and resolver in a visible window (background hosts open no modals), in light
and dark themes; the clipboard and `app:reload` through Notify's real
buttons; per-account tab restore across two real devices; the live apply of
Board view options and the locked settings tabs in a host; Split Explorer's
undo notice, real mouse dragging and auto-expand timing; Windows (layout
apply, paths, Split Explorer); upgrade migrations from installed 0.0.2
builds (every e2e run is a first launch); real multi-device Git round trips
of `accounts/` files. Banner deduplication across one account's devices is
best effort within the seconds before account state arrives.

## 2026-10-22 (fourth round): Orbit Decisions that can be edited, linked, ended and driven by agents

`yhyfhgs` asked (relayed from session teamhub-63) for votes that are quick to
create, editable, linkable and changeable, with a Git-style change history
shared with the review module, a direct interface for agents, and results set
by the votes instead of a manual "Record outcome" step. Their choices are in
TeamHub's decision records D-20261021-2 to D-20261021-4. The behavior is
described in [CONTRACT.md](../Obsidian/orbit-collab-core/CONTRACT.md) ("Team
settings and decision format 2", "Computed vote state", the Decisions sections)
and in the Decisions, Board and Identity READMEs. Installed in TeamHub on
2026-10-22 from `orbit-collab` `73e3c11` (TeamHub `700055e`, followed by
the Orbit Sync rollout `f57cae8`). Readback on the maintainer's device after
an in-place reload: six plugin APIs at version 1, 0 journal errors, team
settings with tie-breaker `yhyfhgs` and decision format 1, Orbit Sync
synced on `collab`; only this device reported readiness for format 2.

### Design changes during the round

- Format-2 data (definition edits, links, tie-break records) is accepted by
  every round-4 build and written only after the tie-breaker switches it on in
  `Agent/collaboration/team.json`; round-3 builds reject it, which a scratch
  check proves with the round-3 core. Devices record their build in
  `Agent/collaboration/devices/` so the switch can list who is ready.
- The first implementation ended, extended and repaired votes automatically on
  the owner's device at the deadline. Two independent reviews showed that this
  cannot be made safe: no Git signal proves a device's journal is complete
  (`FETCH_HEAD` moves on every fetch, merges can fail silently, other tools
  fetch), owners have several devices, and repair interacted with tie-breaks.
  The automatic writes were removed. Every device now computes a vote's phase,
  effective deadline (format 2: 3-day steps while nobody or too few voted),
  result and tie state from the records it has (`decisionState`); only explicit
  actions write.

### Offline checks (integrated tree of the fourth round)

- `build.mjs` and `build.mjs --check`: all six bundles fresh (the five suite
  plugins and Orbit Sync); `npm run check` in orbit-collab-core passes.
- `node --test` over orbit-collab-core, orbit-identity and orbit-notify:
  251 of 251 pass on the combined tree, after the other session (Orbit Sync and
  its Comments, Notify and Board work, built in parallel) fixed its two failing
  checks (Identity strings catalogued elsewhere; a `crypto` require without the
  `node:` prefix in the Comments bundle). Tests adapted on purpose by this
  round: `core.test.cjs` and `journal-upgrade.test.cjs` (the gate message
  replaces "is immutable") and `ui.test.cjs` (the decision dialog).
- Scratch checks (in memory, outside the repository): 41 files pass on the
  integrated tree, among them the end rules, the agent operations against an
  in-memory Identity, list parsing, the decision timeline, format-2 gates and
  the round-3 core rejecting format-2 data, tally fields, tie-break validity,
  team settings and readiness, reminders and feed rows, and the computed state
  (each phase, extension steps, ties, ballots at the deadline, and 300 random
  cases against a step-by-step model). Markdown links: 431 in 32 files, no
  problems.

### Isolated Obsidian checks

One host per area, each opened once, on builds from before the computed-state
redesign: the agent-created vote with its `@所有人` line, ending (winner,
multiple choice, tie refused), the `/投票` popover, list → vote, the one-page
dialog, the change history, the team switch with its confirmations, edit mode,
ballots after an edit, links and reverse links, a tie-break and an extension.
The computed-state screens (ended votes without a stored close, folded
extension rows, the reopen row) were checked only with offline DOM stubs.

### Not verified

The computed-state screens in Obsidian; two real devices synced by Git;
installed round-3 builds meeting format-2 data after the switch; IME input in
the popover and the edit form; Windows; the other session's changes in the
same tree (Orbit Sync, the Comments popover, Notify excerpts), which this
record does not cover.

## 2026-10-21 (third round): storage without a wall, folding margin and alignment

A note in the same session warned that Orbit's shared journal refused new
comments, votes and decisions at 10,000 entries, and that deletion freed no
room since it only hides. `yhyfhgs` asked to resolve the limitation. The
history store had the same kind of limit and was closer to it: its reader
stopped at 10,001 files, and it had grown by 729 files and 27 MB in four days,
mostly from snapshots of unchanged items. In the same session `yhyfhgs` asked
for a comment margin that folds when not in use, opens at the right edge or
from underlined text, keeps its header off the notes, and glides the text aside
when it opens. An alignment pass over every Orbit surface ran alongside. The
behavior is described in [CONTRACT.md](../Obsidian/orbit-collab-core/CONTRACT.md)
("Storage tiers and capacity", "Index snapshots and observation history", the
Orbit UI kit and the margin bullets) and in the plugins' READMEs.

### Offline checks (integrated build of the second and third rounds)

- `node --test` over the orbit-collab-core, orbit-identity and orbit-notify
  tests: 254 passed, 0 failed. Tests adapted on purpose: `core.test.cjs` (the
  capacity test uses a small `limits.activeEvents`), `board-upgrade.test.cjs`
  (the `toggle-margin` command) and `ui.test.cjs` (Board's toolbar group). No
  test was added.
- `build.mjs`, then `build.mjs --check`: all five bundles and the generated
  Board stylesheet are fresh; `npm run check` in orbit-collab-core passes.
- Scratch checks (in memory, outside the repository), each run once on the
  integrated sources: journal tiers 1–7 and 9–13 (equivalence after packing
  and loading, late events from unsynced devices, two devices packing the same
  topics, crash points, restore write-back, caps and the per-record guard,
  automatic loading, the packing schedule and its issues, edits from installed
  builds, a linear `project()` compared with the original on 300 random
  histories, and the review fixes); history store 1–7 (a replay of TeamHub's
  650 observations gives 14 records instead of 650 and 643 KB instead of
  26.42 MB; reader results equal the old reader's; packing and crash points;
  flush timing; Board history rows 1,940 → 122; member-task text; temporary
  files); Board "Show older" 8/8; margin folding 44/44 and older threads
  16/16. Assertions about old builds load the core installed in TeamHub
  (`66235ed`).
- Measured with 50,000 synthetic events and an in-memory adapter: first load
  517 → 408 ms, heap 105 → 87 MB, unchanged reload 467 ms → 3–6 ms; after
  packing, the next start took 38 ms and 12 MB.

### Independent review

A separate reviewer read the journal tiers against the installed core and
reproduced its findings with scripts: partial history when a record was listed
under two topics, member task documents rewritten back and forth between
devices, an interrupted pack write that blocked the journal, a pack folder
ignored by Git, a sticky failure of automatic loading, Markdown tasks linked to
a packed decision, several old-build cases, a cap that refused the changes that
let topics settle, and smaller ones. All were fixed: topics that share a record
load together and a failing load rolls back, task threads are never packed,
packs are validated and written under temporary names, a Git-ignore guard runs
before removals, installed builds are healed by writing whole topics back,
settling changes pass at the cap, and oversized records become read-only
notices instead of diagnostics. Each repro script now shows the fixed behavior,
except `review-1`, whose task-thread precondition no longer occurs (its
document-thread form is covered by check 13). Neither before nor after the
fixes did any path remove the only copy of an event.

### Isolated Obsidian checks

Obsidian **1.14.4** on macOS, temporary hosts as above, each opened once:

- **Journal tiers.** Seeded old topics were packed through
  `api.request({operation: "journal.compact"})` (1 pack, 3 topics, 11 events);
  `journal.cold`, `journal.thaw` and `journal.receipts` behaved as documented;
  a decision loaded by a lookup and a resolved thread loaded by path rendered
  in the decision dialog and as a margin note.
- **History store.** A status edit by `bob` arriving through Git gave one
  record 60 s after its scan and a text edit one more; an explicit Board edit
  gave only its action records; a plugin reload with a pending change wrote no
  duplicate; 250 records older than 30 days went into one pack. Task History
  showed observed changes (eye icon) and explicit actions in light and dark
  themes.
- **Show older.** The Decisions tab's row, its busy state and the loaded
  decisions in light and dark themes; the Discussions row; task details
  loading a packed linked decision; the Comments page and margin rows for a
  packed resolved thread.
- **Folding margin.** Folded markers with the text centered at 1280 px and in
  a 940 px pane; every opening trigger (resting at the edge, the cursor in
  underlined text with nested ranges, a marker, the count chip, the command)
  and every folding trigger; drafts holding it open; the header hidden while
  scrolling; Reading view; reduced motion. Opening and folding glide in
  220 ms between the centered and the reserved text column (462 → 376 px,
  width 700 → 560 px in a 940 px pane), and the caret line or clicked line kept
  its height on screen.
- **Alignment.** 41 surfaces measured at 1280 px, in a 470 px leaf and in the
  dark theme: flagged misalignments went from 201, 148 and 38 to 0.

### Not verified

Packs, write-back and repair across two real devices synced by Git; the first
real retirement (deletions from late November 2026, decisions and threads from
April 2027); installed builds on members' devices meeting written-back files;
TeamHub's own history after packing; IME and touch input in the margin; the
narrow-pane marker opening the sidebar; Reading view in a visible window for
the alignment pass; Windows.

## 2026-10-21 (second round): reviews, deletion with restore, task dates and to-dos

In the same session, `yhyfhgs` asked for a second round: read items in Notify's
Activity fold away; to-dos get a read state instead of "remove", and finishing
one is the work itself, with linked effects (an article review changes the
page's banner and status); agent pages waiting for review appear on the Board,
and each review gets a decision and an automatically tracked, Git-graph-like
trajectory; due dates no longer cut off typing, use a better calendar and
default to one week out; converting a mention opens a dialog, and the assignee
of a new task is notified. Deletion was redefined at the same time: deleting
only hides and can be restored, a single comment delete is a soft delete, and
decisions can be archived. The behavior is described in the plugins' READMEs
and in [CONTRACT.md](../Obsidian/orbit-collab-core/CONTRACT.md) ("Deletion,
restore and archive", "Agent page reviews", "Due dates and the date picker" and
"Notifications and Git activity"). Where the first-round section below
disagrees with this one, this section wins.

### Isolated Obsidian checks

Obsidian **1.14.4** on macOS, one temporary host per area (temporary profile
and HOME), each built from the current sources with a synthetic Git vault: the
identities `alice`, `bob` and `carol`, seeded tasks, decisions and comments,
mention-heavy notes, and three agent pages under `Reviews/` with a
multi-commit history (pending; changes requested by `bob`; revised, round 2).
Native banners were stubbed, so no OS banner was shown. Each area took before
and after screenshots, in the light theme and once in the dark theme.

- **Reviews and decisions.** The Board's Reviews tab with all four lanes, a
  card's hover actions, the sort options, the narrow-pane layout, a drag into a
  lane that takes the step and one that refuses it (the card says why), and
  `openReviews` scrolling to and highlighting a card. A review taken through
  changes requested, a revision and an approval, with commits in the vault
  between the steps, showed in the trajectory as two rounds with commits (one
  marked Agent), state changes, the vote, the closed review decision and a
  comment; the trajectory also showed the "Git unavailable" note, an unsynced
  current state, the dark theme and the English interface. Review decisions
  showed their chip and Reviewed page section on the Board and in the decision
  dialog. Archiving: the collapsed and open archived group on the Board, an
  archived decision's dialog and note block. Deleting a decision: the armed
  button and the notice with Undo. Proposing a decision from a mention pinned
  the source, and a refused pin showed the warning. The Board's status line
  with an action button, and the decision dialog and trajectory with Board
  disabled.
- **Tasks and dates.** The date picker open in light and dark themes and with
  the keyboard; typing `2027-01-05` and Enter saved the date once, without the
  earlier cut-off. The editor's default due date with its hint. The conversion
  dialog from a Mentions card, filled in, its success line with Open details,
  the note shown when the source could not be pinned, the converted card and
  the mention's details afterwards. Linked documents in task details, the note
  picker and the document chips on cards; task details in both themes and with
  a long description.
- **Notifications.** Activity with unread rows above a collapsed and an
  expanded Read group; tasks assigned in a commit by `bob` arriving as rows
  with their due date and priority; a deleted comment's row showing "Content
  deleted" and an archived decision's result with its Archived chip; opening a
  task from a row. To-dos: review rows with Approve and Request changes, an
  author's row with Mark revised, task rows with Complete and Set due date
  (the date picker opened from the row), the conversion dialog opened from a
  mention's row, the vote dialog opened from its row, read to-dos in the Read
  group, and both tabs in the dark theme.
- **Comments.** Soft deletion with its undo row; a deleted comment with two
  replies as a placeholder in light and dark themes, with its Restore and
  Delete permanently menu; the permanent-delete confirmation, its undo and the
  restored thread; a reply that synced after its parent was hidden; a margin
  note whose first comment was deleted; Board's Posts with a placeholder; the
  read-only discussion of an archived decision; the composer and empty state in
  task details; thread alignment in the comments sidebar and in the decision
  dialog, folded and unfolded.

Tests adapted because behavior changed on purpose: `native.test.cjs`
(converting a mention now pins its source), `board-upgrade.test.cjs` (the
Reviews tab, the conversion dialog, the delete menu, placeholders and the
permanent-delete confirmation) and `orbit-notify/test/notifications.test.cjs`
(the banner title names the item). The offline results of the integrated build, together with the third
round, are in the section above.

### Not verified

Synchronization across devices (deletion receipts, archive flags, review states
and front matter changed on another device, and to-do read marks, which stay
on each device by design); IME input in the date picker and in comment
composers; Obsidian's native menus (⋯ and right-click) in hosts running in the
background; real macOS or Windows banners with the new titles and texts; the
user's own vault; Windows; the alignment pass (recorded in the third-round
section); and the reminder rule, added after these checks, that makes each review
one to-do (a review decision raises no vote, draft or deadline reminder), which
neither a host check nor an offline fixture covers.

## 2026-10-21: Suite redesign, true deletion and scanner folding

`yhyfhgs` asked (session teamhub-63) for a redesigned Board (fewer stacked bars,
clear hierarchy, collapsible long content, internal list scrolling, drag and
drop instead of move buttons, card body opens the document, `panel-right-open`
opens details, custom sorting), mentions drawn as identity circles with a
toggle, redesigned detail dialogs, a redesigned Notify inbox and comments page,
Markdown and LaTeX in notifications, complete rendering of author-declared
documents without repeated rows, true deletion of one's own comments and
decisions, collapsible comments, correct Chinese, and real banners. The behavior
was described in the plugins' READMEs and in
[CONTRACT.md](../Obsidian/orbit-collab-core/CONTRACT.md) (then "True deletion",
now "Deletion, restore and archive", and the scanner rules). The second round
above replaced true deletion: deletions now only hide records and keep their
event files, so the deletion results below describe the first-round build.

### Offline checks

Run on 2026-10-21 with Node 26.12.0 from the repository root:

- `node --test Obsidian/orbit-collab-core/test/*.test.cjs
  Obsidian/orbit-identity/test/*.test.cjs Obsidian/orbit-notify/test/*.test.cjs`:
  **254 passed, 0 failed**. No test was added. Tests adapted because behavior
  changed on purpose: `native.test.cjs` and `structural.test.cjs` (prose inside
  a listed section is no longer a second row), `ui.test.cjs` (decision dialog
  and creation dialog, Board filter panel and group markup),
  `board-upgrade.test.cjs` (status lanes, card icons, decision lanes, the
  comment composer's Send button, true deletion, Discussions cards) and
  `orbit-identity/test/plugin.test.cjs` (the modal stub gains `modalEl` and
  `titleEl`).
- `node Obsidian/orbit-collab-core/build.mjs --check`: all five bundles and the
  generated `orbit-board/styles.css` are fresh. The package `check` scripts of
  core, Comments and Notify pass.
- An ad-hoc in-memory check of `Journal.purge` (not stored in the repository):
  owner-only refusal, cascade of a decision to its ballots, comments and
  reactions, a content-free receipt, event files removed, a task linked to the
  deleted decision still editable, a late event of a deleted record ignored
  without a diagnostic, writes to a deleted record refused.

### Isolated Obsidian acceptance

Obsidian **1.14.4** on macOS, temporary profiles and HOME, a synthetic Git vault
with the identities `alice`, `bob` and `carol`, seeded tasks, decisions,
comments, a meeting note with list mentions, an author-declared note, an
Excalidraw drawing and a daily summary. Native banners were stubbed except in
the last check below.

- Each surface was redesigned and checked with before and after screenshots in
  light and dark themes: Board tabs (status lanes and list, Mentions with
  identity circles on and off, the complete author-declared note card, Decisions
  lanes, Discussions with the kind filter), task details and editor, saved view
  and scan scope dialogs, the decision dialog and blocks, the comments page and
  margin notes, the Notify inbox, and the Identity dialogs and member pickers.
- Drag and drop across and within status lanes persisted after a reload; a
  drag under a non-manual sort switched to manual order with a notice.
- True deletion: deleting an own document thread removed its five comments,
  wrote one receipt and removed the card, margin note and underline; deleting
  an own decision removed it with its ballot and comments and moved its
  generated reference note to the trash. No placeholder remained.
- The scanner listed the author-declared note once (its people folded in) plus
  its two checkbox tasks, and no rows for the Excalidraw drawing.
- An integrated pass over all surfaces with the final sources.
- **Real banners.** On the user's Mac, macOS had Obsidian's notifications
  denied while `Notification.permission` read `granted`: the `usernoted` log
  showed `authorizationStatus: Denied` and the Notify test banner "presented as
  none". After the user allowed Obsidian, the test banner was presented as a
  banner. Then, in an isolated instance without the stub, a commit by `bob`
  (a comment mentioning `alice` and a page mention) produced two feed rows with
  delivery `submitted`, and `usernoted` logged both banners as "presented as
  banner".

### Not verified

Windows, other members' Macs, Focus modes, two-device Obsidian Git sync, IME
input, performance with large journals and themes other than the default
light and dark themes.

## 2026-10-20: Comments and Notify upgrade

This round moved the comment service and every discussion UI into Orbit
Comments (Identity keeps a provider slot), added margin notes, broadcast
mentions (`@all`, `@所有人`, `@everyone`), the read-only Git activity feed and
two-section inbox of Orbit Notify, agent review requests (`notify.review`,
`orbit_reviewers`) and stable reminder IDs. The reasoning is in the
[notifications design](orbit-notifications-design.md); the fields are in
[CONTRACT.md](../Obsidian/orbit-collab-core/CONTRACT.md). Where the older
sections below disagree with this one, this section wins; see
[What this round supersedes](#what-this-round-supersedes).

### Offline checks

Run on 2026-10-20 with Node 26.12.0, from the repository root:

- `node --test Obsidian/orbit-collab-core/test/*.test.cjs
  Obsidian/orbit-identity/test/*.test.cjs Obsidian/orbit-notify/test/*.test.cjs`:
  **254 passed, 0 failed**. No test was added. Existing tests were adapted only
  where behavior changed on purpose: the subscription expectation in
  `orbit-identity/test/plugin.test.cjs` (Identity no longer starts the comment
  service), the Comments stand-in registered by the fixtures of
  `board-upgrade.test.cjs` and `ui.test.cjs`, the language setup and seven cases
  of `orbit-notify/test/notifications.test.cjs` (English templates, banner title
  and text, schema 2 state), and the two CSS-location assertions that now read
  the Comments stylesheet (`board-upgrade.test.cjs`,
  `comments-packaging.test.cjs`).
- `node Obsidian/orbit-collab-core/build.mjs --check`: all five bundles fresh.
  The package `check` scripts of core, Comments and Notify pass. The whitespace
  check is clean.
- An ad-hoc sanity script for `git-history.js` and `activity.js` in a throwaway
  Git repository: **22 PASS, 0 FAIL**. It is not a repository test and is not
  stored in the repository.

The commands under [Completed automated checks](#completed-automated-checks)
reproduce the repository checks. The Pi Metrics, pi-notify and release-policy
suites were not rerun in this round.

### Isolated Obsidian acceptance

The host was Obsidian **1.14.4** on macOS, with a temporary profile and HOME, a
synthetic Git vault and the synthetic identities `alice` and `bob` (GitHub
noreply emails). Native banners were replaced by a recording stub, so no OS
banner was shown. Results:

- All five plugins loaded, and Comments registered as Identity's comment
  provider. With Comments disabled, `api.comments` was `null` and Board cards
  showed no comment control; after re-enabling, both came back.
- Live Preview: sticky-note cards in the right margin aligned with their lines
  and stacked without overlap, under the `评论（n）` header. Wide mode appeared
  with readable line length on, and reserve mode when the sidebar narrowed the
  pane. Cards rendered Markdown and KaTeX.
- Three underline lanes on one phrase, in member colors: alice's thread, bob's
  reply in it and bob's own thread.
- A selection opened a draft note in the margin. Typing `@` in it showed
  `@所有人 · 通知所有成员` first, then the members. Picking it inserted `@all`;
  posting created an attached thread whose card showed the `@所有人` pill and
  inline math.
- Reading view: cards and underlines for plain paragraphs, and `@alice` /
  `@所有人` pills.
- One commit by bob (a reply with `@alice`, a comment on alice's text, an edit
  of alice's line, and `@alice` and `@all` in a new line) produced the rows
  `commented-your-text`, `comment-mention` and one folded page row (two mentions
  and an edit, count 3), in one grouped banner. A second commit after the
  startup window produced exactly one banner ("2 条新动态 · Bob 回复了你"), and
  the matching reminder folded.
- An agent page (`origin: agent`, `status: review`, `orbit_reviewers: [alice]`)
  plus `notify.review` produced exactly one banner. A retry with the same `key`
  returned `duplicate`. After the 2-minute grace, the page reminder folded.
- The Notify inbox showed the Activity and To do sections in Chinese, with the
  permission and Git status lines.

### Limitations seen

- Reading view does not underline or align exactly inside list items,
  headings, quotes or formatted text (the existing exact-section rule); their
  cards align with the section.
- An expanded card shows the author line twice (card header and thread row).
- A task that the actor assigns to themselves gets an assignment banner on
  their own device.

### Not verified

Visible macOS/Windows banners, Focus modes, Windows at all, real two-device
Obsidian Git sync (the test commits were made directly in the test
repository), IME input in notes, themes other than the default light theme, and
performance with large journals.

### What this round supersedes

- **Earlier gate** (formerly "Current gate"): the inline design still holds, but
  document threads now also show as margin notes, and Board and Decisions render
  their threads through Orbit Comments. The acceptance above covers the current
  build, not only the earlier composer check.
- **Completed automated checks**: the "Current collaboration source" count and
  the bundle freshness line describe an earlier build; the offline checks above
  replace them for the current sources. The Pi Metrics, pi-notify and
  release-policy results there are unchanged.
- **Earlier isolated Obsidian acceptance** (formerly "Isolated Obsidian
  acceptance"): its results and SHA-256 prefixes belong to an older snapshot
  with adjacent panels. The session above checked the current build.
- **Remaining acceptance and delivery work**: item 1 is partly done. Live
  Preview and Reading view, selection, a draft note and its post, and the
  provider handover were checked on the current build; modal handoffs, Source
  mode, replies, editing, reactions, focus, IME and Archive exclusion in a host
  remain open. Items 3 and 4 (visible banners, Focus, Windows, two-device sync)
  remain open, and items 2, 5 and 6 are unchanged.

## Earlier gate

Offline tests pass, but desktop acceptance is incomplete. The discussion design
is settled: the user chose **inline under the card** over adjacent or floating
panels. A thread and its composer open in normal flow directly under the task
card, mention row, decision card or Posts topic they belong to (also inside task
details and the decision dialog), and document threads expand inline in the
Comments sidebar. The composer is Obsidian's own Markdown editor in Live
Preview, with a text area plus live preview as fallback. There are no adjacent
or floating discussion panels, and the guides describe this inline contract.

An isolated Obsidian check on 2026-10-20 covered the Board status columns,
Mentions rows, Decisions row alignment and the native Live Preview composer with
LaTeX. It is not full acceptance: the remaining work below still applies.

## Completed automated checks

- 2026-10-20 Archive-exclusion and member-file pass: `npm test` in
  `Obsidian/orbit-collab-core` (core and Identity tests) **233 passed, 0
  failed**; all five bundles were rebuilt and `node build.mjs --check` passed.
  This run did not include the Notify, Pi or release-policy suites below.
- Pi Metrics: **84 passed, zero skipped**, including the installed Pi 1.3.0 SDK,
  local synthetic SSE, CLI loading, persistence/resume, and tmux terminal tests.
  Typechecking also passed using the existing TypeScript compiler through
  `PI_TSC_PATH`.
- pi-notify: **72 passed, zero skipped**: 24 Python CLI tests, 21 extension tests
  and 27 host-neutral notification adapter tests.
- Current collaboration source: **254 passed, zero skipped**, combining core,
  Identity and Orbit Notify tests. This includes the new identity-switch inbox
  clearing regression. An earlier integrated run had five failures during the
  concurrent refactor; the later combined run supersedes it, not desktop testing.
- Core, Comments and Notify package checks passed. All five plugin bundles were
  rebuilt and their generated-source freshness check passed at the end of the
  combined run. The pi-notify adapter mirror is byte-exact.
- Release-policy unit tests: **31 passed**. These do not register new tools for
  releases or validate an authorized release PR. No release version was raised.
- `git diff --check` passed; 312 local links/anchors in 36 affected documents
  and reciprocal README language links were checked. LSP results were
  **syntax-only**, not semantic JavaScript typechecking; Pi Metrics had its
  separate actual compiler check.

Reproduce the collaboration checks from the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
npm --prefix Obsidian/orbit-collab-core run check
npm --prefix Obsidian/orbit-comments run check
npm --prefix Obsidian/orbit-notify run check
node --test Obsidian/orbit-collab-core/test/*.test.cjs \
  Obsidian/orbit-identity/test/*.test.cjs \
  Obsidian/orbit-notify/test/*.test.cjs
node Obsidian/orbit-collab-core/build.mjs --check
git diff --check
```

## Earlier isolated Obsidian acceptance

The host was Obsidian **1.14.4** on macOS, with a temporary profile, synthetic
vault and mock Git identity. All five plugins loaded. No real member's notes or
Git identity were used. The browser was detached and the isolated application
was stopped afterwards.

The distribution snapshot tested in that host demonstrated:

- a selected saved passage exposing the comment action without a context menu;
- nonmodal document composition (then in an adjacent panel, since replaced by
  the inline composer) and native Markdown/inline/display math rendering;
- successful comment creation under the synthetic `alice` identity;
- Like followed by Dislike updating the same actor-owned reaction, with two
  history entries;
- a second synthetic author `bob`, with two separate colored underline lanes
  on the same passage;
- native math in document, task and decision discussions;
- a native notification test with permission `granted` and no adapter error.
  This establishes submission only, **not visible OS delivery**.

Two host issues were corrected with regression coverage: CodeMirror geometry
reads during its measurement write phase, and deferred Obsidian sidebar views
without a `refresh` method. The host snapshot also exposed a remaining decision
navigation path that left its centered detail modal open behind a discussion.
That path needs acceptance again after layout reconciliation.

These checks **do not validate the subsequently rewritten inline UI**. Identifying
SHA-256 prefixes for the tested `main.js` files:

| Plugin | Tested snapshot prefix |
| --- | --- |
| Identity | `dc6b339ca6df929b` |
| Board | `5d0fcb8eab994906` |
| Decisions | `40e847f877aad72b` |
| Comments | `56ae660f90bccefc` |
| Notify | `9e338c34134b1074` |

## Remaining acceptance and delivery work

1. Repeat host tests on the exact rebuilt inline artifacts, including modal
   handoffs, source/Reading modes, selection (with a collapsed right sidebar),
   replies, editing, reactions, focus and IME, plus Archive exclusion: an
   archived decision block stays inert, archived threads leave Posts and the
   Comments sidebar, and member task files are recreated outside Archive.
2. Wire the actual subagent dispatcher to the documented Pi Metrics bridge if
   child TTFT/TPS is required. Shipped Pi 1.3.0 result details provide usage but
   not request-start/first-delta clocks. Usage-only import must not be presented
   as measured child latency or streaming throughput.
3. Verify visible macOS banners under the intended notification permissions and
   Focus settings, and separately test Windows. Constructor success is not
   visual acceptance.
4. Exercise actual two-device Git synchronization and recipient delivery.
   Immutable-event transfer fixtures verify data semantics, not the real Git
   transport or a second operating system.
5. Deploy only after acceptance, preserving device-local preferences, reminder
   acknowledgements, notification receipts and existing scope exclusions. The
   notification adapter is not a background push service: Obsidian must be open
   and synchronized changes must reach Identity's index.
6. Follow the tool release policy. The collaboration plugins are released
   together as the registered tool `orbit-collab` (first release 0.0.2 on
   2026-10-22); passing policy unit tests grants no commit, PR, merge,
   publication or deployment authorization.
