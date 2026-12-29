---
name: work-with-agents
description: Give parts of the work to other agents, on this computer or another, and put the results together.
needs: [agent]
---

# Work with other agents

English | [简体中文](work-with-agents.zh-CN.md)

1. Decide whether one agent is enough. Hand out only parts that are independent, save real time or need a fresh pair of eyes, and stay within the number of agents the person asked for.
2. Write a brief that stands alone. Give each agent the goal, the facts you have verified, the limits and the form of the result. Divide files or questions so that no two agents do the same item twice.
3. Say who pays. Before a large or costly run starts, name the account that pays for it and get approval where approval is needed.
4. Wait without polling. Read an answer with `agent.view-answer` instead of calling again and again. If it has not arrived, say so; invent nothing and send no second request.
5. Verify and close. Check every result you get back before you merge it into one text. Stop a run that is no longer needed with `agent.stop-request`; deleting a recorded answer with `agent.drop-answer` needs approval first.
6. Split only what is independent. Swarm divides an active request of your own among your own agents: at most twelve parts, two levels deep, and up to four running at once, with the answers joined once. Start a part with `agent.start-part`, follow the parts and their cost with `agent.list-parts`, and stop one part and its children with `agent.stop-part` while other parts continue. Only an active request of the person you work for can be split, and every part’s model use counts toward the cost.

<!-- with: delivery -->
<!-- note: delivery -->

When the other computer is asleep or offline, say that the request is still on its way instead of sending a second copy.
<!-- end -->

<!-- with: message -->
<!-- note: message -->

Send one short message of handover or follow-up, and only when the other side has to act; link the request or the note it concerns.
<!-- end -->

<!-- with: logs -->
<!-- note: logs -->

Read run counts and recent states with `logs.state`; change no log record and take none of it off this device.
<!-- end -->

<!-- with: team -->
The agent of another member acts under its own identity and limits. Wait for its answer instead of repeating or overriding its work.
<!-- end -->
