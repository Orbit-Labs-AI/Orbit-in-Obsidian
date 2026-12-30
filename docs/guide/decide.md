# Settle a question

English | [简体中文](decide.zh-CN.md)

A decision keeps a question, its options, what speaks for and against each, and the reason behind what you chose. Later you can check why you settled on one option, and tasks can wait for it until it is made.

## Write the question down

Start a decision when you want to weigh options in one place and keep the reason for later.

1. Run **New decision** from the command palette.
2. Type the question. Only the question is required; you can set a deadline with **no deadline**, add **Background** or record what it replaces under **Add details** now or later.
3. Press **Create** (or Cmd+Enter on macOS, Ctrl+Enter on Windows and Linux). Typing the question alone creates nothing.

If you close the window before pressing **Create**, your draft is kept. Next time you run **New decision**, press **Go on with it** to bring it back or **Throw it away** to drop it.

After you create the decision, it opens in **New option, Enter to add**. Type an option and press Enter to add it. Later, press **Add details**, then **Edit options and points**, to add another option, change wording, remove an option with **Remove**, or add notes under **Add a point for** and **Add a point against** (press Enter after each). Press **Done editing** to finish. For a multiline option, the first sentence serves as its label. Tables and lists appear below it, as in a note. An agent can prepare questions, options, and points, and can draft an answer with its reason and task changes for your turn. What it drafts shows only when you decide and changes no task before you press **Decide**; only you can decide.

## Decide, with a reason

Picking an option doesn’t settle the question. Press **Save privately** to keep your answer, reason and proposed task changes without settling the question or changing any tasks. Only you can see the suggestion. Reopen the decision to revise it and press **Save privately** again. The suggestion stops appearing if the question or options change.

Select an option, or choose **Something else** to write your own answer. The sentence above **Decide** says what comes with the decision: the **Day to look again** (**no day to look again** by default), and what happens to the open tasks that wait for this decision or are linked to it. If no tasks are waiting, press **Add a follow-up task**. You can choose **Leave as is**, **Start it** or **Cancel it** for a task, and type a title under **New follow-up task, Enter to add** to make a new task with the decision. Add a **Reason** if helpful, then press **Decide** (or **Cancel** to back out). One **Undo** on the notice takes the decision and those task changes back. If a related task changed since it was listed, Orbit stops the decision, names the change and shows the effects again before you press once more. If options change while you are choosing, Orbit clears your selection and asks you to read it again; your draft reason stays on this device and returns when you pick an option again.

To change your mind later, press **Decide again** at the top, pick an option, and adjust or clear the previous reason before pressing **Decide**. Leaving the reason empty clears the current reason while the earlier record stays in history.

## Correct it, or ask anew

In a personal workspace, you can correct the wording without changing the outcome, but you can’t remove the chosen option. Edit the question at the top or choose **Add details**, then **Edit options and points**, to revise an option or its pros and cons. Press **Remove link** beside an earlier decision to unlink it.

In a team workspace, while voting is open, the person managing the decision can still move the deadline or choose **Change the question or options**. If people have already responded, **Only a correction** keeps their choices. **A new question** asks them to choose again. Adding or removing options always requires a new response.

In a team workspace, once the result is in, the question, options, reason and deadline stay locked until the person managing the decision presses **Decide again**. They can still edit the background and the points for or against an option. An agent can’t change a settled answer.

## Look at it again

Set a **Day to look again** when a choice may need a fresh look once circumstances change.

Choose the date while deciding or under **Add details**, and use **Clear date** to remove it. Starting three days before that day, the decided question moves into **Look again** inside **Decisions**, where you can check whether it still holds and press **Decide again**, or create a newer decision and add this decision under the newer decision’s **Replaces** field, so the new decision replaces this one.

## Let tasks wait for it, and carry it out

Link tasks to a decision when the work shouldn't start until the question is settled.

Under **Dependent tasks**, press **Add a task that follows** to pick an existing task or type a new title; both make the task wait on this decision. A task’s own **It waits for** picker lists existing tasks only; to attach an existing task to a decision, use **Add a task that follows** here, or ask an agent to add the prerequisite (see [Keep track of tasks](tasks.md)). Waiting tasks stay unready while the decision is **To decide**, become ready once it is **Decided**, and wait again if you press **Decide again**. Archiving or deleting the decision lets waiting tasks go; if a newer decision lists this one under its own **Replaces** field before this one is settled, only deciding the newer one releases them.

## Find it again, put it away

Run **Open decisions** from the command palette to look up past choices or tidy old ones.

Switch between **Current** and **Archive** below the title (under **More** on narrow screens or a phone). **Trash** is always in the **More** menu, not beside them below the title. Use **Find decisions** to search questions, options, outcomes, background and reasons. Inside **Trash**, the switcher is replaced by **Back to decisions** and search becomes **Find deleted decisions**.

Use **Archive** (under **More**) to put a decision aside while keeping it readable; it can't be edited and releases waiting tasks. Use **Delete** (also under **More**) to move it to **Trash**: Orbit asks first and lists open tasks that will stop waiting. Press **Restore** inside the open decision, or find it in **Archive** or **Trash** and press **Restore**, to bring it back. Your agent can do all three for you without asking first; the notice offers **Undo**.
