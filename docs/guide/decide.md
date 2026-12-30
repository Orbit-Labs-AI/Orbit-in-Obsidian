# Settle a question

English | [简体中文](decide.zh-CN.md)

A decision keeps a question, its options, what speaks for and against each, and the reason behind what you chose. Later you can check why you settled on one option, and tasks can wait for it until it is made.

## Write the question down

Start a decision when you want to weigh options in one place and keep the reason for later.

1. Run **New decision** from the command palette.
2. Type the question. Only the question is required; you can set a deadline with **no deadline**, add **Background** or record what it replaces under **Add details** now or later.
3. Press **Create** (or Cmd+Enter on macOS, Ctrl+Enter on Windows and Linux). Typing the question alone creates nothing.

If you close the window before pressing **Create**, your draft is kept. Next time you run **New decision**, press **Go on with it** to bring it back or **Throw it away** to drop it.

The new decision opens in **New option, Enter to add**. Type an option and press Enter to add it. For a multiline option, the first sentence serves as its label. Tables and lists appear below it, as in a note.

To change the options later, press **Add details**, then **Edit options and points**. There you can add an option, change its wording, take it out with **Remove**, or type under **Add a point for** and **Add a point against** (press Enter after each). Press **Done editing** to finish.

An agent can prepare questions, options and points, and can draft an answer with its reason and task changes. You see the draft when you decide, and it changes no task before you press **Decide**. Only you can decide.

## Decide, with a reason

1. Select an option, or choose **Something else** to write your own answer. This alone doesn’t settle the question.
2. Read the sentence above **Decide**. It says what comes with the decision: the **Day to look again** (**no day to look again** by default), and what happens to the open tasks that wait for this decision or are linked to it. For each task you can choose **Leave as is**, **Start it** or **Cancel it**.
3. To make a new task with the decision, type a title under **New follow-up task, Enter to add**. If no tasks are waiting, press **Add a follow-up task** first.
4. Add a **Reason** if helpful, then press **Decide**, or **Cancel** to back out.

One **Undo** on the notice takes back the decision together with its task changes. If a related task has changed since it was listed, Orbit stops, names the change and shows the effects again before you press once more. If the options change while you are choosing, Orbit clears your selection and asks you to read them again. Your draft reason stays on this device and returns when you pick an option.

If you don’t want to settle the question yet, press **Save privately**. This keeps your answer, reason and proposed task changes without changing any task, and only you can see it. Reopen the decision to revise it and press **Save privately** again. The suggestion stops appearing if the question or options change.

To change your mind later, press **Decide again** at the top, pick an option, and adjust or clear the previous reason before pressing **Decide**. If you leave the reason empty, the decision shows none; the earlier one stays in history.

## Correct it, or ask anew

In a personal workspace, you can correct the wording without changing the outcome, but you can’t remove the chosen option. Edit the question at the top or choose **Add details**, then **Edit options and points**, to revise an option or its pros and cons. Press **Remove link** beside an earlier decision to unlink it.

In a team workspace, while voting is open, the person managing the decision can still move the deadline or choose **Change the question or options**. If people have already responded, **Only a correction** keeps their choices. **A new question** asks them to choose again. Adding or removing options always requires a new response.

In a team workspace, once the result is in, the question, options, reason and deadline stay locked until the person managing the decision presses **Decide again**. They can still edit the background and the points for or against an option. An agent can’t change a settled answer.

## Look at it again

Set a **Day to look again** when a choice may need a fresh look later. Choose the date while deciding or under **Add details**; **Clear date** removes it.

From three days before that day, the decision stands under **Look again** inside **Decisions**. Check whether it still holds. If not, press **Decide again**, or create a newer decision and name this one in its **Replaces** field.

## Let tasks wait for it, and carry it out

Link tasks to a decision when the work shouldn't start until the question is settled.

Open **Relations** and press **Add a task that follows**. Pick an existing task or type a new title and press Enter. The task appears under **Dependent tasks**. Either way, the task waits for this decision. You can also ask an agent to do this. In a task, **Add a prerequisite** lists other tasks only (see [Keep track of tasks](tasks.md)).

Waiting tasks stay unready while the decision is **To decide**, become ready once it is **Decided**, and wait again if you press **Decide again**. Archiving or deleting the decision lets them go. If a newer decision named this one under **Replaces** before it was settled, only deciding the newer one releases them.

## Find it again, put it away

Run **Open decisions** from the command palette to look up past choices or tidy old ones.

Switch between **Current** and **Archive** below the title, or under **More** on a narrow screen. Use **Find decisions** to search questions, options, outcomes, background and reasons. **Trash** is always under **More**; there you search with **Find deleted decisions** and return with **Back to decisions**.

Use **Archive** (under **More**) to put a decision aside while keeping it readable; it can't be edited and releases waiting tasks. Use **Delete** (also under **More**) to move it to **Trash** at once. The notice says how many open tasks no longer wait for it and offers **Undo**. Press **Restore** inside the open decision, or find it in **Archive** or **Trash** and press **Restore**, to bring it back. Your agent can do all three for you without asking first; the notice offers **Undo**.
