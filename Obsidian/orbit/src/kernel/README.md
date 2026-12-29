# Writing an Orbit module

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> An agent wrote this guide. It awaits human review.

Import [the kernel API](index.ts), not another module’s implementation. The [reading list and review examples](../../test/kernel/declarations.test.ts) run without Obsidian. Declare the records, operations, settings, events and contributions before loading the implementation. Name dependencies in `needs`. Register cleanup with `context.defer`; dependants stop first.

## What may change

Use one operation for the button and the tool. If the caller cannot see an existing record that the operation would change, the entire call fails with `missing`, including writes inside `tx.do`. Declare what it may write with `writes`. Use `only` for a limited set of new values and `takes` to name personal decisions the operation may replace. An agent cannot set a value reserved for a person, even by creating a record, settling a conflict or undoing another operation.

The caller passed to `implement` ends when startup finishes. To keep a device receipt while several runs overlap, pass `context.own` as `from` to `work.run` or `work.after`. It lasts until the module stops. It can read the module's device collections with `get` and `all` and call its own `silent: true` writes without services, composed operations or personal request keys. The same limits apply to the job's caller. Use the initiating caller for everything else.

Only `agent` and `tool` may declare `uses: [agentEntry]` on their contract or an operation. Pass the live caller that started the run as `from` in `context.use(agentEntry).open({ agent, from, signal, bounds })`. The caller acts as this device’s person and that agent until the signal or module ends. Return the intersection of the owner’s, requester’s and rule’s current permissions from `bounds`. It can refuse a call before reading and again on the proposed changes. A child inherits the parent’s limits. The run authorizes the outer operation, including writes declared in `with`. Access rules still check each step. A module following a committed act keeps the agent’s name and agent restrictions but finishes independently of the run, even after a restart. The agent remains the author on the owner’s other devices, too. A private read stops external operations already in progress. `entry.drew(run)` returns `true` after a private read or if the run is closed or unknown. The run can then write only private records, not even a device draft. A person may undo their agent’s work; an agent may undo only its own.

Pass the displayed `$.revision` as `expect` before judging, deleting or settling. A `byPerson` vote checks your own entry and the wording it covers; deciding the outcome checks all votes. An agent also needs it before replacing a person’s value, except in quiet fields or when the declaration only permits clearing a judgement with `null`. For several records pass all their revisions on the outer call. Fetch first with `looking`, then decide synchronously with the transaction. Use `tx.do` for a write named in `with`. If a subtask changed, the whole decision fails and the refusal identifies it.

For a dry run, give `dry: true` and the same request key as the intended call. Repeat with the plan’s seal as `plan`. Declare `shown: true` to require that seal on every real call, including retries with the same key. If a marked write runs inside another operation, the outer preview also shows its terms and seals its input. A note button requires `inNotes` and a real press. It may use that press for one preview and one matching run. For an agent that must ask, show the pending plan from `questions`; the person calls `agree` with a fresh press. A yes applies once to that caller, key and plan. A plan lasts at most one hour and is valid only on the device and in the Obsidian session that showed it. For an agent it also ends with that run. Its question disappears and a late approval returns `plan-changed`. Automatic followers cannot leave questions.

Reads run separately for each caller, even with the same key. A module that needs an implicit caller handles overlapping reads by different callers in turn. A reach never blocks other callers; pass its `turn` as `from` when callers overlap. Reuse a request key only for the same work. Ask `caller.became` for an earlier result. It reports `uncertain` while the call is in progress. Device-only writes save their answers with the local records, outside the shared log. External work keeps its answer on the originating device. A reach declaring `resumes: true` must stop on cancellation and check its effect by `turn.key` before retrying. This opaque key distinguishes people and agents. If the result is `uncertain`, check the destination before repeating it. Two disconnected devices may both have acted.

## What remains visible

The owner sees shared and private records in one view. Follow the [private record rules](store/README.md) before saving or sending anything. Use `checkUndo(act, eye)` to verify the target again when access depends on it. Otherwise Orbit repeats `look` when it can reconstruct valid input. If it cannot, only an ordinary shared change can be undone. When you stop waiting for a missing private change, its ID stays in your private log.

Build a shared index from the module’s `context`, which reads as this device’s person even during an agent call. The run still records any private read. Use the operation’s `eye` or `tx.visible` to check what the caller may see before returning a result. Use `tx.all` for checks over all records. Declare dependencies in `Guard.reads` and avoid calling `sees` through its own lookups: after four nested checks the gate hides the record.

`live` follows rows and `answer` follows a read operation. Draw synchronously and use the callback’s caller for automatic actions. A service bound to a caller by `context.use(service, from)` lasts only as long as that caller, so do not keep it for a later click. A click belongs to the person. Closing a view ends the watches, not a call already sent. Use `signal` or `stop()` to cancel. A view has one second in `leaving` to save its draft.

In a read operation, `eye.deletedOf(tasks)` lists the caller’s visible trash in creation order for a collection the module owns. A deleted record stays in the trash with an `incomplete` question while an edit waits for a missing act. Restore it with `tx.restore(tasks, key)` and no other field change on that record. If a parent must be reopened, do that first.

Undo restores a previous value only where the change still stands alone. If a split cannot restore the original step, undo keeps the new subtask. In general, undo removes newly created records only if it can reverse every other change in their collection. Records created through `with` in another module’s collection stay if no operation can delete them. Read `kept` for paths left untouched. A missing predecessor is not an empty value. After a choice between rivals, review the earlier values and use `resolveConflict` again with the current revision. See the [store format](store/README.md) for replay and incomplete records.

The person layer of a solo workspace uses `module@me` on every device. The act still names the local author. After joining a team, this device uses those values only for the person who worked alone here, and only where `module@<person>` has no value. Device choices still take precedence.

## What happens later

Use a signal for current listeners and a follower for work that must survive a restart. `asOf()` reads the record after the event; `now()` reads it today. A follower can run again. Use its caller for writes, and pass that caller to `emit`, `give`, `show`, jobs and services across asynchronous steps. The chain ends after eight automatic steps.

Schedule work with `context.work`. Keys belong to one module. Yield with `breathe()`; work without a sign of life times out after 60 seconds. A module with `alarms: true` sets alarms from its records at startup and after wake. An alarm scheduled by an agent rings in its name. An unfinished `one-of-mine` alarm is cancelled when the run ends or reads private data. With `one-of-mine` another device can ring after ten minutes if the most recently used one has not reported ringing.
