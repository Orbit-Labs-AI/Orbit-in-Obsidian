# Module `graph`

English | [简体中文](README.zh-CN.md)

Gives every view and agent one reading of task relations, readiness, deciding chains and contradictions, and draws the one-goal dependency graph layout on the board. The [contract](../../contracts/graph.ts) defines the read operations, board layout contribution (`graph.map`), command (`graph.open`), fault labels, reason labels and skill guidance.

## What it does

- `graph.old` reads Team and Personal canvas files. The last move of each card wins across devices. The original files stay in place.

- `graph.map` and `graph.open` show the way to one goal at a time on the board, from what can be done now at the left to the goal at the right: lines to the same goal run as one line and part only at their sources, at most three lanes stand between two columns and pointing at a line lifts its whole way out; a folded step says how many steps it hides and names the first two, and a press opens it; the heading 终点 above the goal card lists the other goals ordered due-first; parent drill-down with a way back; per-device saved goal/trail/selection under `entries.place`; a side or bottom explanation of the chosen task (waits, roots, direct/frees/affects counts, separate parent vs. subtask dependents, goal and parent dates, contradictions with settling actions); keyboard walking; and narrow-width switching to `stepRows`.
- `graph.explain` answers for one task whether it is ready, in which steps it stands, what it waits for and where that begins, what waits for it directly (`dependents`), what becomes free at once (`frees`), how many open tasks it affects in the end (`affects`), to which goals it leads, whether it lies on a deciding chain, and its faults.
- `graph.list-next` lists the tasks in column Now (in progress, awaiting acceptance and ready, without open subtasks or waits), ordered by urgency, deciding chain, unlocked count and progress, with reasons and unlocked counts. Only a person accepts tasks awaiting acceptance.
- `graph.list-steps` returns the longest open chain to a goal (or across a project or workspace), counted in working days when every step has an estimate and in steps otherwise. When a later start day decides the end, `held` names it. When a chain reaches into a year without a holiday table (from 2028 on), weekdays only are stepped, `lacks` includes `holidays`, and no calendar day is called certain.
- `graph.check` reports loops, date contradictions, missing, deleted or canceled prerequisites, missing parents, closed parents with open subtasks, duplicate records and damaged records, with a deterministic `cut` relation wherever removing one tie settles the fault.
- Privacy holds across every operation: a task or project the caller may not see is never named, not even by its key, and sets `partial` where applicable. In a solo workspace no colleagues are mentioned.

## Where things are

| File | What it holds |
| --- | --- |
| `index.ts` | Module entry implementing `graph.explain`, `graph.list-next`, `graph.list-steps`, `graph.check` over shared `taskReading` and the `graph.map` board layout |
| `answers.ts` | Pure query functions over `Read` (`TaskIndex`) shared by operations and views |
| `says.ts` | Maps reading `Issue` records to contract `Fault` objects, deterministic loop cuts and bilingual sentences |
| `ties.ts` | Relation checks, loop refusals and `task.update` / `task.move` actions |
| `seat.ts` | Shared `Read` and board `LayoutSeat` types for graph layouts |
| `map/prepare.ts` | Cached per-`GraphRead` structural index, way collection, critical-chain builder and working-day durations |
| `map/place.ts` | Pure grid-row placement and crossing-minimization solver (`placeRows`) |
| `map/arrange.ts` | Pure `goalsOf`, `arrangeMap` and `faultsOf` arrangement over `Prepared` and `placeRows` |
| `map/open.ts` | Device-kept goal, parent trail, chosen task state and standalone task count |
| `map/sentence.ts` | Empty-state explanations when no relations exist or only loops remain |
| `map/explain.ts` | Pure `describeTask` query and `TaskExplanation` component for the chosen card |
| `map/view.ts` | `mountMap` wiring `arrangeMap`, `dependencyGraph`, `stepRows` and `TaskExplanation` into the board |

## Tests

```sh
node --test Obsidian/orbit/test/modules/graph/answers.test.ts Obsidian/orbit/test/modules/graph/arrange.test.ts Obsidian/orbit/test/modules/graph/ties.test.ts Obsidian/orbit/test/modules/graph/view.test.ts
node Obsidian/orbit/test/modules/graph/graph.app.check.ts
```
