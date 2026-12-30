# Decide what agents may do

English | [简体中文](agents.zh-CN.md)

**AlphainO** is built into Orbit, so you do not need another program to ask an agent about your notes. Use this page to see where your agents live, control whether your other devices may ask them, and check the limits Orbit enforces. For models, accounts, and spending caps, see [Choose models and limit the cost](models.md).

## See your agents

**AlphainO** runs inside Orbit on computers, tablets, and phones. How you ask it from a note or comment is described in [Ask an agent from a note](ask-agent.md), and chats are covered in [Chat with AlphainO](chat.md).

Open **Open identity and devices** from the command palette to reach **Identity and devices**. **Agents here** lists the agents running on this device, and **Agents on your other devices** lists agents on your other confirmed devices.

- Press **Rename** beside a local agent, type 1 to 40 characters, and press Enter or click outside to save (Escape cancels).
- Press **Allow requests** or **Stop answering** to control whether your other confirmed devices can ask a local agent. The row shows **Answers other devices here**, **Used on this device only**, or **Paused for other devices**, and names the devices that can ask now.
- To ask an agent on another device, first compare codes and confirm both devices in **Identity and devices**, then press **Allow requests** on the device where that agent runs.

After a backup is restored, Orbit checks the signed versions of this device's card. An agent answers other devices only if every valid version allows it; until you press **Confirm this device**, agents here stay paused (**Paused for other devices**). Any agent that was off remains off until you press **Allow requests** again.

## Say what an agent may do alone

Open **Find in settings** from the command palette, go to **Agents**, and look under **Permissions** for **What agents may do**.

Orbit enforces these boundaries for every request on this device:

- With tools enabled, **AlphainO** can make changes that can be undone right away on this device, including deletions. It asks before making changes that can’t be undone, sending data off the device or editing shared content after reading private notes. Only people can give approval or make final decisions.
- Only one request runs at a time on this device; up to 5 more of your own requests wait in line and start automatically in turn, and further requests are refused until space opens.
- By default, a single run may take at most 60 minutes before Orbit stops it (you can set **Longest run** from 1 to 240 minutes in **Agents** settings). If Obsidian closes during a run, it does not restart automatically; any saved preview stays on this device as described in [Ask an agent from a note](ask-agent.md).
- Every request leaves only after you see the terms and press to send it. Set your monthly spending estimate and reply length limit under **Agents** in [Choose models and limit the cost](models.md).

## Let several work at once

Swarm lets one active request of yours be divided among several agents. A request can split into at most twelve parts, two levels deep, and at most four parts run at once on this device; the answers are joined once. Each part uses one of your own agents or connected programs.

Open **Swarm progress** to watch the parts of a request: each row names the agent, its task, what it is doing now and its share of the cost. Press **Stop** to stop one part and its children while the other parts continue, or **Stop all** to stop every part of that request.

Under Advanced in Agents settings, **Parallel Swarm subtasks** sets how many parts one request may run at once; the default is 2, and on this device all requests together run at most four parts at once, with at most twelve parts and two levels in all. Splitting pays off for independent work that would otherwise wait for each other, and every part’s model use counts toward your spending estimate. On a phone or tablet, AlphainO parts run there or your computer is asked through delivery; parts that use Claude Code, Codex, Pi or Antigravity run on a computer. After a restart a waiting part of a connected program goes on; a part that was working is closed as interrupted.
