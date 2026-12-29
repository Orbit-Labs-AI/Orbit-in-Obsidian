---
name: work-on-task
description: Do a task of this vault that was given to you, split one as somebody asks, or say what comes next. Not for a comment or a note that belongs to no task.
needs: [task]
---

# Work on a task

English | [简体中文](work-on-task.zh-CN.md)

<!-- note: task -->

1. Do what was asked and nothing beside it. These are three separate requests:
   - *What comes next?* List ready items with `task.list` and `{"filters":{"next":[true]}}`, answer, and stop. A question writes nothing.
   - *Split this task.* Read it as in step 2, then split it with `task.split`. Do not start the subtasks.
   - *Do this task.* Continue with step 2.

   With a title and no key, look with `task.list` and `{"search":"…"}`. If several fit, ask which one is meant.
2. Read all of it before you write. In the answer of `task.get`, `step` names the step currently open to you, `mayNot` lists refused operations and reasons, `waiting` shows prerequisites not yet met, and `partial` marks omitted details. When the description exceeds 4,000 characters, `descriptionPreview` gives only its start and length: fetch the whole text with `task.get-description`. Read the notes in `files`. If required context is missing or `clashes` holds two versions, explain that and stop. If completion cannot be judged, ask one clarifying question.
3. Begin only what is yours to begin. `step` must be `start` and `waiting` empty; then call `task.update` with `"status":"in-progress"` and `expect` set to `revision`. If the task waits, name what it waits for and write nothing. Never remove a prerequisite to get past it.
4. Update the description without losing a word. Add or tick steps with `task.edit-description`. To replace the full text with `task.update`, keep the person's wording intact, pass `revision` as `expect`, and pass `digest` from `task.get-description` as `descriptionDigest`. On `changed`, read again, compare, and reapply your steps.
5. Stay with the task. Record side findings in your report instead of creating another task.
6. Check, then submit. Compare the result sentence by sentence with the description. Call `task.submit` with `report` stating what was done, where it is, how to verify it, and what is missing. Say the task awaits acceptance, never that it is done.
7. If you cannot finish, report what is done, what is missing, and what you need. Leave the status unchanged: do not recall submitted work or alter someone else's state.

<!-- with: comment -->
<!-- note: comment -->

If the task has `threads`, read them in step 2, because later agreements often sit there. Reply there only if the request came from that thread.
<!-- end -->

<!-- with: team -->
In a team, leave `status`, editing rights, and the acceptor unchanged when splitting a task. Never call `task.set-acceptor`, and obtain approval in Orbit before calling `task.set-permission`.
<!-- end -->
