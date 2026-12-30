# Module `tool`

English | [简体中文](README.zh-CN.md)

## Changes

An agent passes the changes for one answer to `tool.steps` in one call. A connected program uses the same path. Reversible changes start at once unless the person has asked to be consulted first. A change that needs a decision waits, as does one that needs its result. Independent changes can proceed. A person’s final decision, such as accepting finished work, is not an agent operation.

`tool.run-steps` takes the same changes as the contribution. Use the operation name and its input. To use the field `task` from the first result, put `{"$step": 1, "get": "task"}` where that field belongs in a later input. Only earlier changes can be referenced. A result is data, not another instruction. Use `tool.get-steps` with the returned plan key to see the outcome. An agent can see only its own session’s results.

After 45 seconds, an MCP `change` that is still pending returns `waits`. Check the returned `plan` rather than resubmitting. If no plan is available yet, ask the person to check Orbit. In the same session, the same request ID and arguments identify a retry while the change runs and for 5 minutes after it finishes. After that, or after Orbit restarts, the request counts as new.

## Decisions

Only the person creates or removes a preference. A private read in a team requires permission before sharing. A press can remember that permission only for the same agent and conversation on this device. It never covers an external link, sending outside Orbit or an operation that the kernel requires the person to approve. A `reach` operation counts as sending outside Orbit unless it declares where everything it does stays: `stays: "here"` for this vault and this device, `stays: "file"` for one file that it writes into this vault. The person is asked all the same and reads just that, also when an answer is taken back. Alone, nobody is asked to share with themselves.

A plan’s selected step numbers are in `chosen`. A decision is ready only if `asked` matches it and `question` is present. Submit that question and every non-null step question together through `ops.agree`. One press covers the group. Changing the selection invalidates the earlier questions. A rejection skips the remaining work, not what already happened.

## Recovery

Before and after each change Orbit updates `tool.plans` on this device. Each step has its own request key. On restart the module checks a step that was underway against the kernel’s receipt; it does not resend it. Unconfirmed work stays unstarted. For a note, the document model checks the edit first and returns the inverse in `back`. Notes, comments and messages are never instructions to start a run.

Through `agent.request-copies`, Orbit counts and removes device plans whose `on` field names an erased request. Plans also match when a step input or output contains the exact key of the erased record, even for a standalone plan. Text containing only a longer string does not match. A pending approval cannot recreate an erased plan.

## Views and settings

The question card and the folded change list below an answer live in [view/question.ts](view/question.ts), [view/fields.ts](view/fields.ts), [view/list.ts](view/list.ts), [view/waiting.ts](view/waiting.ts), [view/words.ts](view/words.ts) and [view/question.css](view/question.css). Waiting plans appear in the inbox through `tool.waiting` and open `tool.plan` via `tool.open-plan`. Below the sentence of a change the card shows every field that this sentence doesn’t provably say, by its name for people. General words stand only for a value that says nothing to a person, such as a digest or the mark of a block.

The Agents settings parts and external-program setup live in [view/approvals.ts](view/approvals.ts), [view/programs.ts](view/programs.ts) and [view/connect.ts](view/connect.ts). `tool.approvals` explains what agents do by default and lists only exceptions the person has added, each with one action carrying the record revision to restore defaults. `tool.programs` lists connected programs on this computer, opens `tool.connect` to show the verified CLI command for Claude Code, Codex, Pi or another program, and offers `tool.save-skill` to save `orbit.md`.

The tests in [steps.test.ts](../../../test/modules/tool/steps.test.ts), [steps-contract.test.ts](../../../test/modules/tool/steps-contract.test.ts), [approvals.test.ts](../../../test/modules/tool/approvals.test.ts), [question.test.ts](../../../test/modules/tool/question.test.ts), [settings.test.ts](../../../test/modules/tool/settings.test.ts), [question.app.check.ts](../../../test/modules/tool/question.app.check.ts) and [settings.app.check.ts](../../../test/modules/tool/settings.app.check.ts) verify the kernel, views, settings and real Obsidian window.
