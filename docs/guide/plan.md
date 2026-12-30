# See what holds up what

English | [简体中文](plan.zh-CN.md)

The dependency graph arranges your open tasks into the way to one goal, so you see what can start first and what waits behind it. To create tasks, add prerequisites, or set estimates, see [Keep track of tasks](tasks.md).

## Read the map

Run **Open the dependency graph** from the command palette, or open the board with **Open the board** and switch to **Dependency graph**. If no tasks are connected yet, the empty view offers **Show the list**.

Tasks run from left to right: what can start now stands at the left, the goal stands at the right, each column is one step, and tasks that can move forward together stack in the same column. A parent task on the way folds into one card showing its open subtask count; open it to inspect its level and press the parent name above the heading to return. When three or more parallel tasks lead straight to the goal with the same prerequisites, Orbit groups them on one card with their count.

The goal stands as the heading, with the other goals listed under **Another goal** due first and tasks without relations below them. When columns have no room to open, they fold into a step-count word on the line until you select it or swipe horizontally across the map. On a phone held upright, or in a narrow pane, Orbit switches to step rows from **Now** onward, collapsing more than four parallel items behind a button to show the rest and “Show fewer” to fold them back. Turn the phone sideways to read the full map. If the heading is shortened, hold the goal name or focus the goal selector with the keyboard to read it in full.

Press ArrowLeft and ArrowRight to step between what a task waits for and what waits for it, ArrowUp and ArrowDown to move within the same step, Home to jump to the first ready task, and End to jump to the goal. Press Enter or Space to open the explanation, Enter again to enter a parent task or open the task, Escape to close the explanation, and Shift+F10 for task actions.

## Find what to do now

The leftmost column lists every task you can start right away. When something can start now, **Ready now** stands above that column; press it to pick those tasks out.

Asking an agent what to do next (`graph.list-next`) returns the tasks from the map’s “Now” column — what can start now plus tasks already under way and tasks awaiting acceptance — most worth doing first, each with its reasons (overdue, due soon, determines the finish date, how many tasks it unblocks, in progress, awaiting acceptance or ready). Only a person can accept a task awaiting acceptance. The board’s **Today** view groups **Overdue**, **Go on with**, **Ready**, **Waiting** and **Backlog** work (see [Keep track of tasks](tasks.md)), with backlog on its last line.

## See what a task holds up

Select a card to open its explanation beside the map (or below it in a narrower window). It names what the task waits for, including prerequisites inherited through a parent task, when a future start date holds it back, and which tasks wait for it directly or wait for its subtasks.

Open **Step, impact and goal** to read its step number, how many tasks wait for it directly, how many become ready at once, how many open tasks it affects in the end, where the chain begins, which parent task it belongs to, and which goal it leads to. Press **Open task** to edit it, or **Open subtasks** on a collapsed parent card to step inside. Press **Close the explanation** to dismiss the panel.

## See which chain decides the end

The thickest line across the map marks the longest open chain to the goal, which decides when the whole goal can finish.

Orbit counts this chain in working days only when every open task on it has **Estimate (working days)** set (see [Keep track of tasks](tasks.md)); otherwise it counts steps. When the chain reaches into a year without a published holiday table, it steps by weekdays only and marks the calendar day uncertain. A task whose start date is later than the finish of everything before it becomes the step that decides the end.

## When something contradicts itself

Contradictions appear on the affected card, in the heading line, and inside the explanation so you can settle them where they stand.

- Date contradictions show an alert icon on the card and a count link under the heading; selecting that link cycles through each affected task. Inside the explanation, Orbit states how many days earlier the task or parent is due than its prerequisite or subtask.
- Loops, duplicate IDs, damaged records, and unreadable states appear under the heading behind a link that counts what has to be settled first. Tasks caught in a loop lie on no path and appear in order so you can break the circle.
- Deleted or canceled prerequisites no longer hold the task back, while missing prerequisites or parents are flagged as not on this device. A closed parent with open subtasks is noted at the task.

Where removing one prerequisite or parent relation settles a contradiction, the explanation offers a direct button such as “Stop waiting for” or “Move out of” right beside the problem.
