---
name: work-on-task
description: Suggest a next action, split a task, or do assigned work. For a standalone note or question, use the relevant skill instead.
needs: [task]
---

# Work on a task

English | [简体中文](work-on-task.zh-CN.md)

<!-- note: task -->

1. Match the request before you act.
   - For suggestions, use `task.list` `{"filters":{"next":[true]}}`. To find work ready to start, use `task.list` `{"filters":{"ready":[true]}}`. Suggestions can include work in progress or awaiting acceptance. Answer and stop.
   - To split a task, read it, then follow step 3 only. To do it, read it and continue at step 4.
2. If you have only a title, use `task.list` `{"search":"…"}`. Results can match tags or descriptions too. Pass `more` as `after` and ask if several match. Read `task.get` `{"task":"task:1"}`. Keep this full answer: `revision`, the action in `step` and the refusals in `mayNot`. For more rows, repeat the read with the section name in `part` and its cursor in `after`. Read the notes in `files` by their keys.
   `partial` warns of missing information. A description over 4,000 characters appears as `descriptionPreview`. Even for short text, check `task.get-description` `{"task":"task:1"}` for `clashes`. Stop if versions conflict or necessary context is missing. If success is unclear, ask how to verify it.
3. Split only separate deliverables with `task.split` `{"task":"task:1","into":[{"title":"…"},{"title":"…"}]}`. A child’s `step` removes the matching checklist line from its parent. On `step-changed`, reread it. Do not start the children. Use checkboxes for your own steps.
4. Start only if `step` is `start` and `waiting` has no `rows` and its `more` is null. Name any blocker and stop; never remove a prerequisite to proceed. To start, use `task.update` `{"tasks":["task:1"],"status":"in-progress"}` with the revision in the step’s `expect` array. If the next step is `submit`, do not start again; check what work remains yours.
5. For a checklist use `task.edit-description` `{"task":"task:1","edits":[{"do":"tick-step","step":"…","done":true}]}`. Set `done` explicitly. To add a step use `add-step` with `text`. For an agreed full replacement, preserve the person’s wording. Use `task.update` `{"tasks":["task:1"],"set":{"description":"…"},"descriptionDigest":"…"}` with the latest `digest` as `descriptionDigest`. If a passage or step no longer matches, reread and compare before changing it.
6. Verify each requirement. Reread the task and check that submission is allowed. Submit `task.submit` `{"tasks":["task:1"],"report":"…"}` with the result, location, how to check it and gaps in `report`. Report unrelated findings instead of creating tasks. A proposal is not a submission; `already-submitted` does not prove the report was saved. After submission say “awaiting acceptance.” Only a person can accept the work.
7. If blocked, say what is done, what is missing and what you need. Leave the status alone. Do not withdraw submitted work or change somebody else’s progress.

<!-- with: comment -->
At step 2, follow the keys in `threads` and read all replies as in `discuss`. Reply there only if asked there.
<!-- end -->

<!-- with: team -->
When splitting, leave `status`, editing rights and the acceptor unchanged. Only a person selects the acceptor. A separate request to change editing rights needs proper authority and approval in Orbit; for example, `task.set-permission` `{"tasks":["task:1"],"editing":"participants"}`.
<!-- end -->
