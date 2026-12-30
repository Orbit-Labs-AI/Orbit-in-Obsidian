# See what holds up what

English | [简体中文](plan.zh-CN.md)

The dependency graph arranges your open tasks into the way to one goal, so you see what can start first and what waits behind it. To create tasks, add prerequisites, or set estimates, see [Keep track of tasks](tasks.md).

## Read the map

Run **Open the dependency graph** from the command palette, or open the board with **Open the board** and switch to **Dependency graph**. With no tasks, type the first title and press Enter. If you have tasks but no links yet, choose **Show the list** to [add a prerequisite](tasks.md).

Tasks run from left to right: what can start now stands at the left, the goal at the right. Each column is one step, and tasks that can move forward together share a column. A parent task on the way is one card with the number of its open subtasks; open it to go one level down, and press the parent name above the heading to return. Three or more parallel tasks with the same prerequisites that lead straight to the goal share one card with their count.

The goal is the heading. **Another goal** lists the others, those due first at the top and tasks without relations at the bottom. Columns without enough room fold into a step count on the line; select it or swipe across the map to open them. On a phone held upright, or in a narrow pane, the map becomes rows of steps from **Now** onward, and a step with more than four parallel tasks folds the rest behind a button. Turn the phone sideways for the full map. If the heading is shortened, hold the goal name or focus the goal selector with the keyboard to read it in full.

Press ArrowLeft and ArrowRight to step between what a task waits for and what waits for it, ArrowUp and ArrowDown to move within the same step, Home to jump to the first ready task, and End to jump to the goal. Press Enter or Space to open the explanation, Enter again to enter a parent task or open the task, Escape to close the explanation, and Shift+F10 for task actions.

## Find what to do now

The leftmost column lists every task you can start right away. When something can start now, **Ready now** stands above that column; press it to pick those tasks out.

If you ask an agent what to do next, it answers from the same map: the tasks that can start now, those under way and those awaiting acceptance, the one most worth doing first. It gives the reasons for each, such as overdue, due soon or many tasks waiting for it. Only a person can accept a task awaiting acceptance. For a list in place of a map, use the board’s **Today** view (see [Keep track of tasks](tasks.md#see-what-comes-next)).

## See what a task holds up

Select a card to open its explanation beside the map (or below it in a narrower window). It names what the task waits for, including prerequisites inherited through a parent task, when a future start date holds it back, and which tasks wait for it directly or wait for its subtasks.

Press the step number at the bottom of the explanation to see how many tasks wait for it directly, how many become ready at once, how many open tasks it affects in the end, where the chain begins, which parent task it belongs to, and which goal it leads to. Press **Open task** to edit it, or **Open subtasks** on a collapsed parent card to step inside. Press **Close the explanation** to dismiss the panel.

## See which chain decides the end

The thickest line across the map marks the longest open chain to the goal, which decides when the whole goal can finish.

Orbit counts this chain in working days only when every open task on it has **Estimate (working days)** set (see [Keep track of tasks](tasks.md)); otherwise it counts steps. For years without a published holiday table, it counts weekdays only and marks the calendar day as uncertain. If a task starts later than everything before it finishes, that task decides the end.

## When something contradicts itself

Contradictions appear on the affected card, in the heading line, and inside the explanation so you can settle them where they stand.

- Date contradictions show an alert icon on the card and a count link under the heading; selecting that link cycles through each affected task. Inside the explanation, Orbit states how many days earlier the task or parent is due than its prerequisite or subtask.
- Loops, duplicate IDs, damaged records, and unreadable states appear under the heading behind a link that counts what has to be settled first. Tasks caught in a loop lie on no path and appear in order so you can break the circle.
- Deleted or canceled prerequisites no longer hold the task back, while missing prerequisites or parents are flagged as not on this device. A closed parent with open subtasks is noted at the task.

Where removing one prerequisite or parent relation settles a contradiction, the explanation offers a direct button such as “Stop waiting for” or “Move out of” right beside the problem.
