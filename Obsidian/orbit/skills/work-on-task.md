---
name: work-on-task
description: Do a task of this vault that was given to you, split one as somebody asks, or say what comes next. Not for a comment or a note that belongs to no task.
needs: [task]
---

# Work on a task

English | [简体中文](work-on-task.zh-CN.md)

<!-- note: task -->

1. Do what was asked and nothing else. These are three different requests:
   - *What comes next?* List the ready items with `task.list` and `{"filters":{"next":[true]}}`, answer, and stop. A question writes nothing.
   - *Split this task.* Read it as in step 2, split it with `task.split`, and do not start the parts.
   - *Do this task.* Go on with step 2.

   With a title and no key, look for it with `task.list` and `{"search":"…"}`. If several fit, ask which one is meant.
2. Read all of it before you write. In the answer of `task.get`, `step` names the step that is open to you, `mayNot` lists the refused operations with their reasons, `waiting` shows the prerequisites that are not met, and `partial` marks what was left out. When the description is longer than 4,000 characters, `descriptionPreview` gives only its start and its length: read the whole text with `task.get-description`. Read the notes in `files`. If context you need is missing, or `clashes` holds two versions, say so and stop. If you cannot tell what would count as done, ask one question.
3. Begin only what is yours to begin. `step` must be `start` and `waiting` must be empty; then call `task.update` with `"status":"in-progress"` and `expect` set to `revision`. If the task waits, name what it waits for and write nothing. Never remove a prerequisite to get past it.
4. Change the description without losing a word. Add or tick steps with `task.edit-description`. To replace the whole text with `task.update`, keep the person's wording, pass `revision` as `expect`, and pass the `digest` of `task.get-description` as `descriptionDigest`. On `changed`, read again, compare, and apply your steps to the new text.
5. Stay with the task. Put what you notice on the way into your report instead of creating another task.
6. Check, then submit. Compare the result with the description, sentence by sentence. Call `task.submit` with a `report` that says what was done, where it is, how to verify it and what is missing. Say that the task awaits acceptance, never that it is done.
7. If you cannot finish, report what is done, what is missing and what you need. Leave the status as it is: do not take back submitted work and do not change the state of somebody else's work.

<!-- with: comment -->
<!-- note: comment -->

If the task has `threads`, read them in step 2: later agreements are often there. Reply there only if the request came from there.
<!-- end -->

<!-- with: team -->
In a team, when you split a task leave `status`, the editing rights and the acceptor as they are. Never call `task.set-acceptor`, and get approval in Orbit before you call `task.set-permission`.
<!-- end -->
