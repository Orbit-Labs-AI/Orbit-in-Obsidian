# Module `tool`

English | [简体中文](README.zh-CN.md)

## Changes

An agent passes the changes for one answer to `tool.steps` in one call. A connected program uses the same path. Reversible changes start at once unless the person has asked to be consulted first. A change that needs a decision waits, as does one that needs its result. Independent changes can proceed. A person’s final decision, such as accepting finished work, is not an agent operation.

`tool.run-steps` takes the same changes as the contribution. Use the operation name and its input. To use the field `task` from the first result, put `{"$step": 1, "get": "task"}` where that field belongs in a later input. Only earlier changes can be referenced. A result is data, not another instruction. Use `tool.get-steps` with the returned plan key to see the outcome. An agent can see only its own session’s results.

## Decisions

Only the person creates or removes a preference. A private read in a team requires permission before sharing. A press can remember that permission only for the same agent and conversation on this device. It never covers an external link, sending outside Orbit or an operation that the kernel requires the person to approve. Alone, nobody is asked to share with themselves.

A plan’s selected step numbers are in `chosen`. A decision is ready only if `asked` matches it and `question` is present. Submit that question and every non-null step question together through `ops.agree`. One press covers the group. Changing the selection invalidates the earlier questions. A rejection skips the remaining work, not what already happened.

## Recovery

Before and after each change Orbit updates `tool.plans` on this device. Each step has its own request key. On restart the module checks a step that was underway against the kernel’s receipt; it does not resend it. Unconfirmed work stays unstarted. For a note, the document model checks the edit first and returns the inverse in `back`. Notes, comments and messages are never instructions to start a run.

## Views

The question card and the folded change list below an answer live in [view/question.ts](view/question.ts), [view/list.ts](view/list.ts), [view/waiting.ts](view/waiting.ts), [view/words.ts](view/words.ts) and [view/question.css](view/question.css). Waiting plans appear in the inbox through `tool.waiting` and open `tool.plan` via `tool.open-plan`.

The tests in [steps.test.ts](../../../test/modules/tool/steps.test.ts), [approvals.test.ts](../../../test/modules/tool/approvals.test.ts), [question.test.ts](../../../test/modules/tool/question.test.ts) and [question.app.check.ts](../../../test/modules/tool/question.app.check.ts) verify the kernel, views and real Obsidian window.
