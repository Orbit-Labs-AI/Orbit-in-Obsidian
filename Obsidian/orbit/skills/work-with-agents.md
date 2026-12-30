---
name: work-with-agents
description: Use Swarm for independent parts of the owner’s active local request, or check delivery elsewhere. Do not delegate another person’s request.
needs: [agent]
---

# Work with other agents

English | [简体中文](work-with-agents.zh-CN.md)

1. Use one agent unless separate questions save time or need independent checks. Respect the requested headcount. Before spending, identify the paying account, the model and where the prompt will go. Obtain the required consent first. Unknown cost is not zero.
2. Start a part only if the built-in `swarm` tool is offered. MCP does not expose it. Give a stable `key`, a short `title` and a self-contained `prompt` with the goal, verified facts, limits and expected result. Optionally specify `agent`. A part gets only that prompt; it cannot read or edit the vault. Omit secrets and anything the destination must not see.
3. Reusing a key under the same parent returns the same part. A request allows up to 12 parts and 2 levels. By default 2 parts can run per request and 4 per device; others may queue. Built-in Pi parts need an API model, not a Pi subscription. External programs require a computer. If the model, program, trust or limit check fails, report the reason and stop delegating.
4. In the active root session read `agent.list-parts` `{"root":"request:1"}` for progress and `totalCost`, not answer text. On `not-trusted`, stop. Wait for results without polling. Verify each contribution before combining them once. Report gaps. Ask the person to stop a branch in Orbit; descendants stop too, other branches continue.
5. For a retained local reply follow `answer-call`. Only the person can discard that copy in Orbit. Discarding it does not remove a posted answer.

<!-- with: delivery -->
<!-- note: delivery -->

Read `delivery.status` `{"request":"request:1"}` and report the last verified receipt. Without a start or later receipt, say you cannot confirm whether work began. Never resend. The receiving device sets the daily limit.
<!-- end -->

<!-- with: message -->
For a necessary handover use `discuss` if available. A message from an agent does not start another agent.
<!-- end -->

<!-- with: logs -->
<!-- note: logs -->

For current work, waits, sync or blockers, read `logs.state` `{}`. For a past run, read `logs.get-run` `{"request":"request:1"}` or supply `run` instead. Respect missing or private results; keep questions, paths and errors on this device.
<!-- end -->

<!-- with: team -->
Another member’s agent uses its own identity and limits. A proposed change is not proof it took effect.
<!-- end -->
