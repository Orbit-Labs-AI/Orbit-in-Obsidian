---
name: work-with-agents
description: Give parts of the work to other agents, here or on another computer, and put the results together.
needs: [agent]
---

# Work with other agents

English | [简体中文](work-with-agents.zh-CN.md)

1. Check whether one agent is enough. Delegate only independent parts that save real time or benefit from fresh eyes, and stay within the number of agents the person asked for.
2. Write a self-contained brief. Give each agent the goal, verified facts, boundaries, and expected output form. Partition files or questions so two agents never redo the same item.
3. Note who pays. Before starting large or costly delegated runs, make clear which account pays for the work and confirm when approval is required.
4. Wait without polling. Inspect an answer with `agent.view-answer` rather than calling repeatedly. If the answer has not arrived yet, say so plainly without inventing a result or sending a duplicate request.
5. Verify and clean up. Check every returned result before merging it into one final text. Stop runs that are no longer needed with `agent.stop-request`; deleting a recorded answer with `agent.drop-answer` requires approval first.

<!-- with: delivery -->
<!-- note: delivery -->

When another computer is asleep or offline, report that the request is still on its way instead of sending a second copy.
<!-- end -->

<!-- with: message -->
<!-- note: message -->

Send one brief handoff or follow-up message only when the other side has to act, linking the relevant request or note.
<!-- end -->

<!-- with: logs -->
<!-- note: logs -->

Use `logs.state` to check run counts and recent states without modifying log records or sharing them outside this device.
<!-- end -->

<!-- with: team -->
Another member's agent acts under its own identity and limits. Wait for its response instead of duplicating or overriding its work.
<!-- end -->
