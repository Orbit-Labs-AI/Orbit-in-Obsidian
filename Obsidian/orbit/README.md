# Orbit in Obsidian (package guide)

English | [简体中文](README.zh-CN.md)

This page documents the unified `orbit` package (version in [`manifest.json`](manifest.json)) for developers and maintainers. For an overview, installation, and user guides, start at the [repository README](../../README.md).

The `orbit` plugin loads on desktop and phone from Obsidian `1.15.0`. Its [host](src/platform/host/README.md) opens one kernel per vault and profile. [Identity and devices](src/modules/identity/README.md) lets you compare device codes and start anew without losing drafts. [Device services](src/platform/services/README.md) explain which capabilities are unavailable on a phone and how file changes and shutdown are handled. Only the [module registry](src/modules/index.ts) imports individual modules. The npm registry has no `1.15` typings, so the type check uses the preceding release, `1.14.4`, to exclude newer APIs.

When an installed legacy Orbit plugin is enabled, the unified package stays asleep and shows only a status line (or a lasting toast on phones) and the [switch dialog](src/modules/transfer/README.md). It will not start a second board or sync service. After switching, old plugins stay installed and off in Settings → Community plugins; turning any of them on pauses Orbit automatically.

[Obsidian Sync](src/platform/obsidian-sync/README.md) reports the state of this device in “Sync and backup”. On a new device Orbit waits while Sync brings in records. If the download stalls, you can start without waiting.

The [store](src/kernel/store/README.md) keeps private work separate. The [file register](src/modules/document/README.md) checks the path before assigning a key.

The [kernel](src/kernel/README.md) checks each agent plan you approve separately. One click in the window can confirm up to 50 plans. A changed plan needs a new review and does not block the others.

## Older builds

A confirmed import reads old records without changing the source. In a team, only a maintainer may start it. The [reader contract](src/contracts/old-records.ts) lets each module contribute to `oldKinds` and write only its own collection. The [task reader](src/modules/task/old/import.ts) joins pages, task logs and whole-note permissions. A checkbox stays in its note unless a task references it.

The [importer](src/modules/transfer/records/index.ts) resumes from the log. Later imports compare each field with its last imported value before looking up files, people and projects. Local edits stay in place. Check conflicting edits and proposed changes to task rights before accepting them. The reader waits for Sync and also checks `Agent/collaboration/` on every pass. In mixed vaults Team marks take precedence, even with different capitalization. A Personal task can still link to a checkbox in the same note. Both editions share one project lookup. A project first mentioned in a task keeps its key when an old project file later supplies its definition. The local report counts live, deleted, waiting and unread records separately, keeps unread words with their location and names missing records without deleting them. An interrupted import also leaves a report. An edit found after a deletion is offered for review, not restored. Private records go to the private log with a separate local report. If a shared key already belongs to private work, only the person running the import sees the problem. A refused record does not stop the others. Integration with the takeover dialog is separate.

## Comments on private notes

When you work alone, start a discussion on a note in a folder named `Private`, `私有` or `私人` at any depth. The comment, its replies and changes to its resolved state stay in the private log. Drafts stay on this device. If Orbit cannot tell who can see the note, it does not post.

In a team workspace, Orbit also checks the team’s private folder setting. Private discussions stay on this device. If Orbit cannot tell whether a note is shared, it names the note when possible and explains which rules apply: a private folder or a Git ignore rule keeps it private. Nothing is sent.

Only the comment window can keep or release a selection. Closing an empty comment releases it. If you have started writing, the passages stay with your draft on this device after a restart. Agents cannot use your selection. They can still cite passages they have read and act on comments within their existing rights. Delete moves a discussion to the trash without asking again. Undo brings back the whole thread.

Moving a note never publishes its private discussions or takes back words already shared. When a note becomes private or is deleted, you can still delete or restore earlier shared comments and discussions if you had that right. This records only the original keys, never the private path, title or text. You cannot reply to or resolve those discussions. A private discussion stays read-only when the note becomes shared. Start a new discussion to use the note’s current sharing rule.

## Team chats with AlphainO

Choose **New team chat** to share a new text conversation under your name. Only your own local AlphainO answers; teammates can read but not continue your chat. Private conversations, personal instructions, drafts and files are not copied. See [What the others see of you](../../docs/guide/join.md#what-the-others-see-of-you).

## Words you have not sent

What you type into a comment, a reply, a title or a description goes to this device with every change, before you send or save it. If Obsidian is ended or its web view crashes, the words are back in the same field. A word that an input method was still composing comes back as the letters that stood there. Nothing is sent by itself.

If the device cannot keep the words, the field says so. Orbit tries again with your next key, when you leave the field and when the app goes into the background. If two changes follow each other within a few milliseconds and the app ends in that moment, the second can be lost.

Comments and quotes use the same Markdown parser as notes. Literal markup stays readable in code, and unrecognized image syntax cannot load a remote image.

A draft stays until you send it or throw it away. If the device cannot clear a sent draft, reopening the field retries the deletion. Once its field is closed it goes after 90 days on which you used Orbit and did not change it. A wrong clock does not shorten that.

## Decisions in a solo workspace

Use “New decision” to record the question. The dialog stays open. Add options and the points for and against each, then choose one or “Something else”. Write a reason and set a day to look again if you wish. If the options change, read them and choose again. Your draft stays with the question. Only “Decide” saves the answer.

“Decide again” puts dependent tasks back on hold. The previous reason appears in the field when you choose. Edit it or clear it to save the new answer without a reason. A decision can follow or replace an earlier one. Use “Open decisions” to search the list or restore an item from its archive or trash.

Agents can prepare a question with `decision.create` and `decision.update` and read it with `decision.get` and `decision.list`. An agent must ask the person to reopen a settled decision before editing it. Only a person's press can call `decision.conclude` with the wording returned by [the decision contract](src/contracts/decision.ts). If `decision.conclude` omits the reason, none is recorded. A task names the decision in its prerequisites. The [task contract](src/contracts/task.ts) supplies the same answer to the task and the board through `task.ties`.

## Reports and task history

Before you Accept, read the report beside the button. After Send back, the reason appears in the same place. Read all opens that entry in History, where you can also scroll through earlier edits and use Take this value to restore a single field.

For an agent, `task.get` returns the current report or reason in `said`. If there are no visible words it returns `null`. A shortened report marks the answer `partial`; use `detail.list-changes` to read the full entry.

## Team votes

In a team, `decision.create` saves a draft. The owner can name voters and a tie-breaker, set a deadline and quorum, allow write-ins and choose one or several answers. With no list of voters, everyone can vote. Without a named tie-breaker, the owner breaks ties. The majority option requires more than half the ballots for a single winner. Start the vote with `decision.start`.

`decision.get` returns the wording, revision and count. Pass the displayed wording and the revision as `expect` when voting or withdrawing. Someone else voting does not invalidate your ballot. A correction keeps existing votes. Asking anew leaves old answers visible and asks their voters to vote again. Two devices voting for the same person agree on one ballot by the kernel’s order, not by comparing their clocks. Both casts stay in history.

The Inbox offers a single choice directly. A person must confirm a vote, a tie-break or an outcome. An agent cannot act for them. For `decision.conclude`, pass the displayed revision as `review`. Ending early requires quorum. While people vote, the owner can set or move the deadline with `decision.update`, so a vote with too few voters ends as well. After the deadline the count waits two minutes for other devices. If there are too few votes, the deadline moves by three days, up to three times. A timely ballot that arrives later still counts and can change the result. Members can record objections with `decision.object`. The owner can use `decision.apply` to preview changes to related tasks, then confirm that exact plan.

What a person or the ballots have decided keeps its question, options and rules until its owner reopens it. `decision.reopen` asks for a new `closes`, or `null` for no deadline, unless the present one still lies ahead. What was never voted on goes back to a draft. `decision.conclude` takes `apply` along, the tasks to start, cancel, give out or make, and writes them in the same act. Whoever decided takes both back with one undo, unless something else has been carried out since. Nobody can undo a ballot or the conclusion of somebody else; the owner can decide again. Somebody who may not see a decision hears from every write that it isn’t there.

## Repeating tasks

Open a task, choose “Add” and “Repeat”, and check the next three dates before applying. “Mon–Fri” always means Monday to Friday. “Every working day” follows China’s public holidays and make-up workdays. If a year is missing, Orbit tells you and uses Monday to Friday for that year. “Custom” lets you count days, weeks on selected weekdays, months on a given day or their last day, or years. Count from the due date or from completion. Without a due date the first interval starts on completion.

“Done” and “Skip this occurrence” each create at most one successor, even when two devices act offline. It keeps the task’s text, people, permissions, project and parent. Its checklist starts unticked. Results, discussions and the old dates stay with the original. Undo takes the two changes back together. Reopening and finishing again respects edits to the successor and never restores a deleted one. Canceling ends the repeat. The Tasks plugin still owns note checkboxes marked 🔁.

Agents create without a repeat and ask before setting or ending one. Call `task.set-repeat` with `tasks` and `repeat`, using the [structured rule](src/contracts/repeat.ts) or `null`. For example, `{"from":"due","rule":{"frequency":"monthly","monthDay":-1,"onNonWorking":"previous-working-day","end":{"count":6}}}` means six occurrences including this one, on the last working day of each month. Use `task.skip` to skip one. No background timer creates tasks.

## Reviews in a solo workspace

Submit a note with `review.submit` (by an agent or via command/menu). A single hairline row appears at the top of the note with no box, showing whether the note needs review, was sent back with a reason, was revised, is approved, or was edited after sign-off. Reviews attach to the note's lasting key from [the document contract](src/contracts/document.ts), so renames and name swaps keep each page's review while copies start fresh. Only a person's press can call `review.approve`, `review.send-back` or `review.reopen` in [the review contract](src/contracts/review.ts). Signing off stores the note snapshot so edits—even outside Obsidian and without Git—flag as changed since sign-off and open the comparison door.

In a team, whoever asks may name seats such as “Development, one person” and “Maintenance, one person”, each filled by listed members, a group or the team's maintainers. One approval fills one seat, even when its author qualifies for several, and the largest matching decides whether every seat is filled. The round's submitter, the person whose agent submitted it and agents fill no seat. Each seat shows who fills it and whom it waits for, and only people who can fill a waiting seat receive the review in their Inbox. A changed note asks every seat again, and requesting changes starts the next round with the same seats. Reviews without seats keep the one-approval or everybody rule, and old reviews keep the single-verdict rule they were judged by (`review.check` reports `rule` and `seats`).

## Statistics

Open **Statistics** and choose a number below the chart to follow it over the last 7, 30, 90 or 365 days. Use the info button to see what counts. Select a day to see its figures; select it again or press Escape to return to the period. Open the summary below the chart for daily details. Under **More**, choose **Copy as CSV** or “All numbers”. The latter opens the full grid, where “Customize” lets you rearrange or hide items.

“All numbers” includes writing sources, active folders and keywords. Select a folder bar to show it in the file list. Under “Customize”, add active hours, related folders or the activity score. Hours and keywords cover this device only. The score shows participation, with the daily limits and points beside it.

The page and agents use [`metrics.list`](src/contracts/metrics.ts). For a weekly comparison, ask for `days: 7` and the metrics `metrics.words` and `task.done`. The preceding week appears only when it is covered. A blank cell or `null` means no measurement. Pass on `coverage.says` with the result. A note edited on several days counts once for the period. The team total excludes private records.

In a team, choose “Everyone” in the period sentence to switch to “Me”. Only a maintainer can allow member comparisons in team settings. When allowed, you can select a name or add the member comparison under “Customize”. The team activity score averages each person’s score from their first recorded day. Your active hours stay on your device. Turning off “My writing counts for the team” keeps future writing counts private.
## Note properties

In the command palette, choose “Tidy the properties of this note”. Orbit changes old names such as `created` to `added` without changing the date. If a property occurs twice, Orbit leaves the note unchanged and offers to open it at the duplicate line.

To preview a folder or the whole vault, open Orbit’s settings and choose “Tidy the properties of notes…” under “Maintenance”. Under “Advanced” you can select a folder and see earlier runs. Orbit preselects only tags already described elsewhere and unused in note text, queries or Bases. Custom properties stay unless you select them. Only team maintainers can tidy a batch in a shared workspace. Orbit skips excluded folders, the archive and templates.

“Stop” pauses a run. When you reopen the window, choose “Go on” or “Undo”. If the app quits unexpectedly, Orbit tries once to finish the run on restart. The command “Undo property tidying…” opens the history on this device. Orbit keeps up to 50 runs, including those taken over from Personal. It leaves a note alone if it has since changed or been tidied again.

Under “Files”, choose the properties Orbit maintains. In a solo workspace, Orbit updates the date only on notes with properties and never adds people. In a team, Orbit records the author and date after a lasting edit to the body. Returning to the original text takes back only what Orbit wrote. You can also select authors and reviewers in the note. Transferring ownership changes who can hand the note on, so Orbit asks before you give it to someone else.

## Interface language

Open Settings, then Orbit in Obsidian and General. Select the underlined language in the first sentence. Orbit follows Obsidian unless you choose Simplified Chinese or English. The choice is yours, not the team's. Open views, menus and dialogs change at once, without closing drafts. Notes are never translated. Exports use the language of the note.

## Getting around

Press the page title for the places in Orbit and its settings. The current page has a check mark. A press changes the page in the same tab, and Obsidian's Back brings back what stood there, with its filter and layout. A pinned tab stays: the place opens in a new one. With Cmd (Ctrl on Windows and Linux) or the middle button Obsidian decides where it opens. A phone or a tablet has no status bar; there the title and the commands lead to the same places. On list pages, “More” holds search and the view switch when it does not fit. *Orbit* in the status bar opens a menu of the same places from anywhere, also where Obsidian hides the ribbon. A command or a ribbon sign brings forward the page that is open in this window, else the one used last, else it opens a tab. It never replaces a note.

## Local search by meaning

On computers with `llama-embedding`, [Model and accounts](../../docs/guide/models.md) offers Google’s EmbeddingGemma 2 for text. Review the licence and space before downloading. Searches and permitted passages stay on the computer. Search by words needs no download.

## Send a request from a computer

From this package in the source checkout, run `node agent.mjs --vault "My vault" --path "/absolute/path/to/My vault" --input request.json`. Use the same Node version as the build. Obsidian’s CLI must be enabled. The [host](src/platform/host/README.md#requests-from-outside) checks both copies of the vault path. If Orbit asks you to decide, answer in that vault. A timeout does not mean a change failed. Use the returned ticket with `--became` instead of sending it again.

## Build and test

See [Touch checks in Obsidian](test/e2e/README.md) to run a phone or tablet check and add steps for a module.

Run these commands at the repository root with Node.js 22.19 or newer and npm. Tests run directly on TypeScript sources. The strict type check includes `noUncheckedIndexedAccess`. The phone check excludes Node globals even when a desktop package references Node types.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run check:boundaries
npm run check:craft
npm run check:budgets
npm run check:notices
npm run notices
npm run build
npm test -- bundle
npm run test:changed -- --base HEAD~1
npm run check:docs
node Obsidian/orbit/test/e2e/lifecycle.mjs
npm run test:apps
```

`npm run check:craft` looks at how the sources are built: files and exports that neither the product nor a test reaches, the same twelve lines in two places, files that load each other in a circle, a subscription, timer, listener or process whose end is thrown away, `any`, casts through `unknown` and `@ts-` comments, and state at the top of a file. What stands today is listed for each file in [`scripts/craft.json`](scripts/craft.json), and that list only gets shorter: more is an error that names the place and the way out. `npm run check:craft -- --renew` updates the list when it shrinks. Leave this file out of your commits. `npm run check:craft -- --show copies` prints every place of one rule, and `--show waiting` what only tests reach: code that waits for its caller or has lost it.

`npm run build` replaces `Obsidian/orbit/dist/`. For another destination, use `npm run build -- --out <folder>` with a new or empty folder. Only `main.js`, `manifest.json` and, when present, `styles.css` ship. Do not commit them from the build folder. [The build](scripts/build.ts) refuses any other output file, and `npm run check:budgets` also prints the size of each part and verifies [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) against the bundled dependencies and approved licenses. Put an optional `styles.css` in `src/ui/`; local `@import` rules are bundled.

Pass test files or parts of filenames after `npm test --`; omit filters for all offline tests. The runner accepts `*.test.*` in TypeScript and JavaScript, including `.mjs` and `.cjs`. Each file has a process of its own, and all of them finish before the report, which names every red case with its file and line. A case has 60 seconds (`--limit`). One that only ran out of time is asked again alone: if it is good then, it is listed as slow and is not red. A case that hangs again or blocks its process is red under its own name, and the other cases of its file are asked without it. A file that never ends says what it still holds open. `test:changed` follows imports (including types and dynamic imports) and uses Node to resolve relative CommonJS `require()` (`createRequire(importer).resolve`) and local `new URL(..., import.meta.url)` file or directory references (`URL` and `fileURLToPath`) through helpers in this package and its siblings. Deleted files and folders still match whoever named them, and a changed `.snapshot` selects its owning test alongside any directory reader. Refer to fixtures with `new URL("./note.md", import.meta.url)`; when in doubt it selects the next enclosing suite and names every changed file without a known reader.

To divide the tests, `npm test -- --share 2/4 --times last/round.json --out results` runs the second of four parts of equal length, measured by the durations of an earlier round, and keeps the result in `results/round.json`. `--join`, once for each part, makes one round of them: it refuses parts of different commits and names each file that no part has judged. With `--on '<command>'`, once for each machine, the runner hands the parts out by itself, and what one machine leaves open goes to another one. `--at-once` sets how many files run side by side.

`lifecycle.mjs` and `npm run test:apps` require Obsidian Desktop. The [isolated harness](../orbit-collab-core/docs/testing.md) checks imports and looks for leftover nodes, listeners and globals after reloads in `lifecycle.mjs`. Run `npm run test:apps` to build Orbit once and run every `test/**/*.app.check.ts` in a fresh profile and synthetic vault. The walkthrough in `test/e2e/person.app.check.ts` goes first when present. The rest run two at a time. To change the limit and keep the results, use `npm run test:apps -- --at-once 1 --json results/apps.json`. The report links to log excerpts and failure screenshots under its own folder. Outside a Git checkout, set `ORBIT_COMMIT` to the full commit ID.

For a packaged build, use `node Obsidian/orbit/scripts/package-app.ts PACKAGE --previous BEFORE --commit SHA --base PREVIOUS_SHA --out NEW_FOLDER` from the repository root. Point both directories at the unpacked plugin, not a vault. The two Macs need Obsidian and `gate` on the path. The phone and tablet checks use Obsidian mobile mode, not a physical iPhone or iPad. Android emulation is deferred. The package check runs the two-host scenarios in `--set all`. Use `node Obsidian/orbit/test/kit/two-host/run.ts --adapter orbit --package PACKAGE --set full` separately for the additional day-of-work stress case. The runner checks the supplied bytes, prioritizes changed app checks and writes `round.md` and `round.json`. An unavailable host is not a pass. The report separates elapsed time from time spent running checks.

`node Obsidian/orbit/test/modules/export/settings.app.check.ts` checks export settings in Obsidian, in English and Chinese: they start at Orbit’s defaults while the dialog reads its last options from `orbit-pdf`, and a change counts at once for “Export to PDF”. `node Obsidian/orbit/test/modules/export/dialog.app.check.ts` exports by real clicks: a PDF with chosen paper and pages, a Word document, each note of a folder, and Word on a phone.

A check that fails runs once more on its own at the end. A passing retry is `moody` and does not block the run (exit 0). Two failures mean `failed` (exit 1). A missing, interrupted or silent check leaves the run `broken` (exit 2) unless another check failed twice. To add a check, print its result and exit nonzero on failure. For multiple parts, declare a literal array such as `export const appParts = ["desk", "phone"]` and read the selected name from `process.argv[2]`. Save screenshots under `process.env.ORBIT_APP_PICTURES`.

`node Obsidian/orbit/test/modules/ui/look.app.check.ts` walks through the choice between Orbit's look and one's own theme in Obsidian; name one of its `appParts` to run that part alone. `npm run check:look` says whether the look in the package is the one its map gives; [the module](src/modules/ui/README.md) explains how to change it.

`node Obsidian/orbit/test/modules/comment/passages.app.check.ts` walks through comments on selected words in Obsidian: several passages, one added later, one chosen again, Reading view and a restart. Add `--recovery` to check that a formula never becomes a single digit, a second pane starts without the first pane’s selection, an unsent draft can be edited and attached to a new passage, and a private note offers no change of passage. With `ORBIT_SHOTS=<folder>` it takes pictures in both looks at 1100 and 360 px.

`node Obsidian/orbit/test/modules/editor/reading-marks.app.check.ts` checks the marks that modules set in Reading view: whether marks stay on the intended words across text formats, notes embedded in others, changes from elsewhere without one frame that lacks a mark, links, boxes and copying, a passage far below, and how long the window stands still in a note of 1 MB and a list of 100 kB. At phone width it checks that badges fit on the line and that a block has a dotted outline when its exact words are uncertain. `node Obsidian/orbit/test/modules/comment/reading.app.check.ts` does the same as a person with real comments, a rename and a restart, and takes pictures in light and dark.

## Sync and backup

Orbit checks your current rights when you undo a change or choose between conflicting versions. For example, if you are no longer a maintainer, you cannot undo a change to the team’s startup list. [What the checks cover](../../docs/guide/lead-rules.md)

[Git sync](src/platform/desktop/git-carrier/README.md) uses private Git refs. A clean working branch follows the shared commit once incoming files have landed. [Sync protection](src/modules/guard/README.md) explains private folders, team setup, deletion reviews, excluded notes and how to restore a local version.

When both devices edit the same passage, open **Sync** and choose “Review 1 conflict” to [compare the versions](../../docs/guide/two-versions.md).

## Task comments

In a solo workspace, open a saved task and write under **Comments**. **Comment** starts a thread. To ask AlphainO, pick it from the `@` list before posting. Its reply appears in that thread. Choose "All threads" to read another discussion or start one. Unsent drafts stay on this device. Discussions on deleted or imported tasks are read-only. Team workspaces do not yet accept task comments.

The [comment module](src/contracts/comment.ts) contributes `comments` to [the item dialog](src/modules/detail/README.md). To open at a reply, call `detail.open` with the task key as `item` and `comments/comment:…` as `at`. A comment on another task never opens here.

## Measuring the installed plugin

From the repository root, `npm run --silent measure` writes JSON. It compares the [Team edition baseline](scripts/measure/size.ts), the current [production build](scripts/build.ts) and Obsidian without community plugins. It counts uncompressed files installed, including manifests, and physical JS, TS and CSS lines in product source, including modules not yet enabled. It excludes tests, tooling and generated bundle copies. If your clone lacks the baseline commit, fetch the revision pinned in the measurement script. An extracted copy of its `Obsidian` folder also works with `--legacy <folder>`; the command checks the installed files by digest.

App modes need a quiet Mac, Clang, Git and Obsidian Desktop. They use the [isolated harness](../orbit-collab-core/docs/testing.md) with fresh profiles, a local Git remote and the same 1,000 synthetic notes. No path to an existing vault is accepted. For the following commands use `npm run --silent measure --` followed by:

- `--mode verify` to check the fixture, interactions and counters without reporting performance.
- `--mode start` for three interleaved rounds, each with a first launch and restart. The clock begins at process creation. The first launch includes opening and trusting the vault. Orbit answers by reading tasks; bare Obsidian answers when the layout is available. Quiet starts only after indexing and three observed seconds of low app and child CPU use, not at a timer tick.
- `--mode exercise` to add 1,000 tasks and time a visible frame and its longest renderer task. Measure retained memory around 20 cycles of opening and closing the board, task dialog and settings. Bare Obsidian has settings only; the old plugins have no unified settings search.
- `--mode closed --variant legacy` for one ten-minute idle window. Repeat with `candidate` and `bare`, then use `--mode board` for each plugin build. Allow time for preparation and cleanup beyond the idle interval. `--minutes 5` measures five minutes, never an estimate for ten. CPU and wake-ups cover the app processes and their exited children. Reads and program starts count renderer APIs, not OS-wide events.

Each first start sees the same notes without tasks. In `exercise`, `board` and `closed`, the second launch reads the thousand tasks made in the native format of each build. The bare baseline has the notes only. Idle counters may require a reload; never use an idle receipt for startup times.

Collect three rounds of separate idle receipts, in legacy, candidate, bare order. `--mode combine file1.json file2.json …` checks that the runs belong together, then reports the range and median. Use the closed bare receipt for the open-board comparison too. In JSON, `overBare` checks each candidate run against its own round’s baseline, `absolute` checks a raw value and `worst` is the largest of those differences or values. `--check` exits unsuccessfully if a measured limit fails or there are too few observations for a verdict. The normal production build still enforces its individual file limits.

Use a machine reservation for each measurement. If another job interferes, the command stops with a failure status and writes the clean observations so far plus `rejected` in JSON. The contaminated observation is never included. A missing sample is not zero. Compare medians and ranges only for the same mode, duration, machine and input digest. A smaller build or a faster launch can reflect missing work.
[Project bindings](../../docs/guide/projects.md) require shared folders. In a team, only maintainers can change the repositories. The [project lead and maintainers](../../docs/guide/share-tasks.md#know-whom-to-ask-about-a-project) can change the project team, delete a project or restore it from the trash. Agents need confirmation, and unresolved destinations cannot be used for publishing.

[GitHub in a project](src/modules/forge/README.md) explains how to read issues and pull requests, use a device copy and connect an item to a task.

## Where code goes

`src/main.ts` wires the plugin together. Each folder can import its own files. [The import rules](scripts/policy.ts) list the CodeMirror and Lezer packages provided by Obsidian. They follow the same rules as `obsidian` and stay out of the bundle. Do not re-export packages. Each folder may also import the following:

| Under `src/` | May also import |
| --- | --- |
| `main.ts` | `kernel`, `contracts`, `platform`, `ui`, `shared`, the module registry and Obsidian |
| `modules/index.ts` | `kernel`, `contracts` and module implementations |
| `contracts/` | `kernel`. Data-only module declarations. |
| `shared/` | Types from `contracts` only. Use plain ECMAScript without DOM, Obsidian, Node globals or triple-slash references. |
| `kernel/` | `shared` |
| `platform/` | `kernel`, `contracts`, `shared`, Obsidian and static imports from `fflate`. Only `platform/desktop/` can import Node or Electron. Enter it with a literal `import()` from platform code on desktop only. The boundary check catches accidental `import`, `import()`, `require`, host `window.require` and `getBuiltinModule`, not aliased hosts or nested destructuring; phone emulation in the [isolated harness](../orbit-collab-core/docs/testing.md) (`node Obsidian/orbit/test/e2e/lifecycle.mjs`) guards the phone at runtime. |
| `ui/` | `kernel`, `contracts`, `shared`, Obsidian, `preact` and `@preact/signals` |
| `modules/<id>/` | `kernel`, `contracts`, `ui`, `shared` and `import type` from `platform`. Never another module. |
| `workers/` | `kernel`, `shared` and types from `contracts` |

- Contract: Add `src/contracts/<id>.ts` for data-only module declarations and service tokens.
- Module: Add `src/modules/<id>/` and matching `*.test.ts` files in `test/modules/<id>/`. Register one `{ of, load }` entry in `src/modules/index.ts`. Use ES modules, explicit `.ts` imports and syntax that Node can strip.
- Interface: Declare views, dialogs, commands, ribbon signs, menu lines and code blocks in the contract of the module. The [shell](src/ui/shell/shell.ts) puts them into Obsidian and takes them away with the module. An operation opens a declared view or dialog with `context.use(screens).open(view, input)` from [`ui.host`](src/ui/host.ts), which also names the open note and gives the ground for a dialog of your own. A ribbon sign, a command or a menu line is offered only if its operation can run here and now, for this person, with exactly its input; a press asks again and says why if the answer has changed. If input is missing, the dialog whose `main` is the operation opens, provided that it takes what is given. A view that cannot do without input is not called when the saved one no longer fits: the person reads that it can't be found, and the ribbon sign of your module that only reads is the way back, if there is exactly one. What is not for the open workspace is never named: along `when`, `when.module` and `needs`, [`belongs`](src/ui/belongs.ts) gives the one answer. Its blocks stay plain text, its ways are not registered, and a saved view shows only Orbit's sign and a neutral sentence, also until the kernel knows the workspace; its input stays in the layout. An entry that is withdrawn while its menu stands open is refused without a name. With `needs: "note"` a command is offered only while a note is open; it stays in Obsidian's list of hotkeys, and its hotkey then says what is missing. `hotkey` is the initial shortcut unless another command already uses it, including by default. A note guard receives the open path before the command is registered. Import components and `screens` from [`src/ui/index.ts`](src/ui/index.ts) only. Lines with `at: "file"` or `at: "editor"` stand in the menus of Obsidian and receive `{ path }`. Catch a refusal that you want to explain in place with `await`; the shell says every other one in a short message. [The sample](test/ui/shell/sample.ts) shows each of these.
- Links: Declare `way("link", openBoard, { id: "board.link" })` for a read operation. The [shell](src/ui/shell/links.ts) builds `obsidian://orbit?open=board` with `linkAddress(boardLink, input, context.workspace.name)`, adding the input and vault. `readLink(boardLink, address)` checks the input and returns it or `null`. The `view` parameter holds up to 8,000 characters of JSON. Keep old actions such as `obsidian://orbit-board` in `replaces`; use `readOld` to translate their parameters.
- Places: A view with a `rank` in its declaration is a place. The smaller number stands first; `place: "side"` puts it after the main pages and opens it beside the notes. The [title menu](src/ui/parts/page/page.ts), the menu of the status bar, the commands and a restored tab ask one question whether it is there, so declare a condition only once: `when: { alone: { id: "…" } }` on the module or view says that somebody who works alone has it only while that module is on. A menu line with `at: "places"` stands below the places. A page with a filter or a layout calls `screen.keep(look)` when it stands and on every change, and begins with `screen.look`. The look belongs to that tab: two tabs never share one, a copy gets its own, and Back restores it. Obsidian's layout holds only a key; the look stays on the device, which keeps the 200 used last. Until a page has called `keep`, the line opens the next place in a new tab and leaves that page alone. Dialogs, blocks and settings have neither `look` nor `keep`.
- Settings: Declare a setting in the contract of its module, with a sentence for each value (`says`) and its place (`at`). Its words come from [the register](scripts/settings/register.jsonl); complaints, former settings and commands stand beside it. `npm run check:settings` checks them all. A setting with `first` also stands on the page that a new device sees once. Its ID is then in `told` of [`config.start`](src/contracts/config.ts), so whatever has to wait until somebody has read of it can ask. A command takes its name from its operation; `needs: "note"` offers it only while a note is open, and `hotkey` is what it begins with.
- Worker: Add `src/workers/<id>.ts`. Put helpers in subfolders; only files directly under `src/workers/` become worker entries. Platform code passes the ID to [the worker factory](src/platform/worker.ts) and terminates the worker on disposal. The build compresses its code with gzip and embeds it as base64 in `main.js`. The first request for each worker unpacks it with `fflate`, even on phones without `DecompressionStream`. Subsequent requests reuse the Blob, not the running worker. [The build](scripts/build.ts) replaces `@earendil-works/pi-ai`’s environment helpers and the three provider SDK transports inside the worker with narrow browser shims so the worker never imports `node:*`, reads `process.env`, retries behind the host’s back or ships unused SDK surfaces, failing the build if any pinned version, export or importer changes.
- Dependency: Check the license, phone compatibility and bundle size. Run `npm install --save-exact --ignore-scripts <name>@<version>` at the root. Add `--save-dev` for tooling. Allow each runtime import as `npm:<specifier>` only in its owning layer, test that boundary, run `npm run notices` when bundled dependencies change, and commit the root manifest, lockfile and [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) together.

## Pick a name in a note

Selecting a name from the @ menu inserts the name without sending a question. If the list has not caught up with your typing, Enter takes the first match for the current text only if it is available immediately. Otherwise your text stays as typed. Clicking always takes the row you clicked. To ask, click the action beside a waiting name, or put the caret in its paragraph and press Command+Enter on Mac or Ctrl+Enter on other platforms. In other paragraphs, the title, properties and panel inputs, Obsidian keeps the shortcut. Pasting a name does not make it wait. Waiting names follow the file when it moves or reopens in the same session, provided the name is still in place and the question in its Markdown block is unchanged. Once missing on reopen, a name cannot be reactivated by pasting it. They are not offered in canvas cards or table cells. The slash menu stays out of frontmatter.

A module can use [the editor contract](src/contracts/editor.ts) to put a panel below a paragraph. A panel keeps its input across edits by `id`; change `key` to redraw it. A failed render shows a short message in place, without changing the note. A call to `set()` during an editor update takes effect after that update.

## Diagnostics on this device

If Orbit cannot read records, the settings list marks the Maintenance page on phones and computers. Open it to see what might be missing and whether this device needs an update. The warning clears when the records can be read again. Advanced settings let you search the device log by local time or event. A copied report includes the Orbit version and exact UTC times for all recent entries, not just the search results. Rebuilding caches replaces local indexes without changing notes, drafts or settings.

In a team space, a verified maintainer on a computer with Git sync can open **Maintenance → Advanced → Obsolete shared files**. After migration, review the paths and sizes of old index snapshots and silent device markers. Cancel to keep everything. Confirm to remove the listed files in one Git commit. If the files, device activity, permissions or branch change, review again. This removes the shared copies. Local copies in `Collaboration/` stay on the device, and Git history keeps a copy. Notes, account data, settings and unsynced changes stay in place.

Modules emit [`diagnostic`](src/contracts/system.ts) once per occurrence. Only declared steps and levels, duration, count and the device time enter the log. Keep messages, paths, names and credentials out of the event. The device keeps one list of the latest 500 entries and saves pending entries on quit. `system.recent` returns up to 500 entries, newest first, with optional module, step, level and time filters. `system.stats` counts retained, pending and dropped entries. `system.flush` saves pending entries. Only a person can invoke `system.copy-report` with a click or key press.

## Updates and recovery

Maintenance shows the version running on this device. Orbit checks the installed files against the official release description and checksums. It follows only visible HTTPS redirects to the project’s release pages or GitHub release assets. A verified prerelease with no newer stable release is current. If the network is off, the check stays offline.

Only your press can start a restart. Orbit names the work it is waiting for, lets you cancel and pauses after a minute. Modules use `context.work.hold(reason)` for work outside an operation or scheduled job and call the returned function when it ends. Before a restart, Orbit saves open notes and the tab layout, flushes pending work and checks the installed files again.

After 30 seconds of successful operation, Orbit keeps the files it read at startup on this device, without going online. After two failed starts, you can restore that build in one press. Each replacement is written beside the original and renamed into place, with `main.js` last. An interrupted restore never blocks startup. If the plugin cannot execute at all, use the official installer.
## Usage data

The default build has no sender, setting or receiver address. For a local integration test, run `npm run build -- --usage --out <folder>/orbit` from the repository root. Only this build includes [the sender](src/modules/telemetry/index.ts). It sends only to `127.0.0.1:8411` and never follows redirects. The [server](#the-server-for-usage-data) needs the matching `<folder>/usage/<version>.json` and `<folder>/usage/<version>.map`, not the plugin folder.

The first page explains the switch, which starts on. Nothing leaves the device until that page has shown the switch and closed. Orbit sends a daily summary of usage and errors, never note contents, names, titles or paths. In “Settings → Orbit in Obsidian → Maintenance”, turn sending off to stop an active request and clear pending counts. “See what was sent” shows each message for 30 days. Open a day to see the names of the operations and modules. Expand “Exact message” to copy the original bytes. Orbit retries for up to 14 days. If a request was interrupted and could have reached the server, switching off or reaching that limit leaves a “May have arrived” receipt instead of sending it again.

## The server for usage data

[`server/telemetry/`](server/telemetry/pulse.ts) is a program of its own for the maintainer's machine and never part of the plugin. It shares only `src/shared/usage.ts`, the one check that every message has to pass on both sides. It needs macOS, Node.js 26 and a disk of its own for the messages, and listens on `127.0.0.1` only.

```sh
node Obsidian/orbit/server/telemetry/pulse.ts init /Volumes/<disk>/orbit-pulse
node Obsidian/orbit/server/telemetry/pulse.ts password
node Obsidian/orbit/server/telemetry/pulse.ts build <version>.json <version>.map
node Obsidian/orbit/server/telemetry/pulse.ts serve
```

The first two commands are needed once: they make the store and a pass phrase for the maintainer's page, which is shown only once. `build` announces a release before it goes out, and `serve` receives. Without a command the program lists all of them.

`npm test -- telemetry` runs its tests. Run the heavier checks by name with `node --test`: [`disk.load.check.ts`](test/server/telemetry/disk.load.check.ts) tears out, exchanges and fills a disk image, [`flood.load.check.ts`](test/server/telemetry/flood.load.check.ts) floods the server, and [`day.load.check.ts`](test/server/telemetry/day.load.check.ts) adds up the fullest days.

## Third-party notices

[THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) is generated by `npm run notices` ([scripts/notices.ts](scripts/notices.ts)) from the esbuild metafiles of `main.js` and embedded workers in `src/workers/` plus the static data entries in [scripts/notices/static.json](scripts/notices/static.json), using the shared license allowlist in [scripts/licenses.ts](scripts/licenses.ts). `npm run check:notices` and `npm run check:budgets` fail when notices drift or a bundled package lacks an approved license.

Bundled linguistic tables in `src/shared/match/` require no npm dependencies. The sources are listed below, with full license texts in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt):

- `src/shared/match/pinyin-data.ts`: characters in the General Standard Chinese Characters Table (kTGH) and their Mandarin readings (kTGHZ2013 and kXHC1983) from Unicode 18.0.0 Unihan (<https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip>), licensed under `Unicode-3.0`.
- `src/shared/match/t2s-data.ts`: Traditional-to-Simplified mappings from `opencc-js` 1.4.2 TSCharacters (derived from `opencc-data`, <https://github.com/nk2028/opencc-data>), licensed under `Apache-2.0`.

Bundled Obsidian format skills in `skills/obsidian-skills/` (Obsidian Markdown, Bases and JSON Canvas) come from `obsidianmd/obsidian-skills` under the `MIT` license, copyright Steph Ango (@kepano); the verbatim license is in `skills/obsidian-skills/LICENSE` and its notice is in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).
