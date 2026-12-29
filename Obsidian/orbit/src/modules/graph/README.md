# Module `graph`

English | [简体中文](README.zh-CN.md)

Gives every view and agent one reading of task relations, readiness, deciding chains and contradictions. The [contract](../../contracts/graph.ts) holds the four read operations, fault labels, reason labels and skill guidance.

## What it does

- `graph.explain` answers for one task whether it is ready, in which steps it stands, what it waits for and where that begins, what waits for it directly (`dependents`), what becomes free at once (`frees`), how many open tasks it affects in the end (`affects`), to which goals it leads, whether it lies on a deciding chain, and its faults.
- `graph.list-next` lists the tasks in column Now (in progress, awaiting acceptance and ready, without open subtasks or waits), ordered by urgency, deciding chain, unlocked count and progress, with reasons and unlocked counts. Only a person accepts tasks awaiting acceptance.
- `graph.list-steps` returns the longest open chain to a goal (or across a project or workspace), counted in working days when every step has an estimate and in steps otherwise. When a later start day decides the end, `held` names it. When a chain reaches into a year without a holiday table (from 2028 on), weekdays only are stepped, `lacks` includes `holidays`, and no calendar day is called certain.
- `graph.check` reports loops, date contradictions, missing, deleted or canceled prerequisites, missing parents, closed parents with open subtasks, duplicate records and damaged records, with a deterministic `cut` relation wherever removing one tie settles the fault.
- Privacy holds across every operation: a task or project the caller may not see is never named, not even by its key, and sets `partial` where applicable. In a solo workspace no colleagues are mentioned.

## Where things are

| File | What it holds |
| --- | --- |
| `index.ts` | Module entry implementing `graph.explain`, `graph.list-next`, `graph.list-steps` and `graph.check` over shared `taskReading` |
| `answers.ts` | Pure query functions over `Read` (`TaskIndex`) shared by operations and views |
| `says.ts` | Maps reading `Issue` records to contract `Fault` objects, deterministic loop cuts and bilingual sentences |
| `ties.ts` | Relation checks, loop refusals and `task.update` / `task.move` actions |
| `seat.ts` | Shared `Read` and board `LayoutSeat` types for graph layouts |

## Tests

```sh
node --test Obsidian/orbit/test/modules/graph/answers.test.ts Obsidian/orbit/test/modules/graph/ties.test.ts
```
