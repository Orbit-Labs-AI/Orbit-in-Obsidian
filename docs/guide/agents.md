# Decide what agents may do

English | [简体中文](agents.zh-CN.md)

Run **Open identity and devices** to choose which of your devices can ask an agent. To control what the agent can do, run **Find in settings** and open **Agents**. [Model accounts and spending](models.md) have separate controls.

## See your agents

**Agents here** lists local agents, including **AlphainO**. It works on computers, phones and tablets without another program. [Ask from a note](ask-agent.md) or [start a chat](chat.md). To rename a local agent, choose **Rename**, enter 1 to 40 characters and press Enter or click outside to save. Escape cancels.

1. In **Identity and devices**, [compare codes and confirm both devices](settings.md#your-name-and-your-devices). The switch may be missing without a device key or another device.
2. On the device that runs the agent, press **Allow requests**. The row lists devices that can ask or says **Allowed, but no other device can ask it yet**. On the sending device, look under **Agents on your other devices**.
3. Press **Stop answering** to return to **Used on this device only**.

After restoring a backup, **Paused for other devices** means you need to **Confirm this device**. This confirms the device you’re using, not its former identity. Orbit allows requests only if all valid signed copies of the device record agree. If the agent was off, allow requests again.

## Say what an agent may do alone

In **Permissions**, **When agents ask first** explains the limits. It doesn’t grant access. AlphainO answers where you asked. Changes that can be undone go ahead right away. Agents ask you before they archive, delete or restore notes, change edit rules, limits or important settings, make changes that can’t be undone, send anything outside Orbit, write to shared content after reading private content, or make a change that comes from an external link. Only people can vote, approve, conclude or lock notes. Check permissions separately for programs you connect.

- Orbit runs one request at a time on this device. Up to 5 more of your own wait and start in turn. Further requests are refused until space opens.
- Under **Run limits**, **Longest run** defaults to 60 minutes. Choose from 1 to 240 minutes. A run stops at the limit. Closing and reopening Obsidian won’t restart it. See [interrupted requests and saved previews](ask-agent.md#when-it-broke-off).
- Check the terms before sending. An automation you enabled, a standing permission for another device or an automatic retry can start work without another press.

## Add or remove tools and skills

Type `@` to choose a tool or skill for a question. A skill gives instructions, not extra permissions. Ask your agent which tools and skills are available, what each can do and when it must ask first. Disabled modules are left out.

For connected tools, reversible changes normally go ahead. Permanent deletion, sending outside Orbit, changing rights or limits and changes from external links normally require approval. Under **When agents ask me first**, check exceptions for each agent. You can require approval for a kind of change or remember permission for a particular place. Permission to share private material lasts only for that conversation. Use **Restore default** or **Ask again** to remove an exception.

Check the list below an answer to see what changed, including changes made before a stop. For notes of at least 600 characters, Orbit flags a reduction of at least 25% or a rewrite that keeps under 60% of the lines. Choose **See note changes** before deciding whether to undo.

## Let your agent act when something happens

Under **Automations**, choose **Add**. Edit the example to say what AlphainO should do when a task is created. Check the model and paying account, then press **Turn on**. Only you can enable it. Changing the request, model or account requires new approval. To stop it, choose **Change**, then **Turn off**.

On this device, AlphainO reads and replies in a task comment once per eligible event, up to 20 times a day. Private tasks, actions by agents or automations, and undone actions don’t trigger it. An event waiting a day without starting is skipped.

## Let Claude Code, Codex, Pi or Antigravity work here

On a computer, open **Run limits**. Choose the connection by who starts the work.

- To ask a program from Orbit, find **Agent programs on this computer**, press **Check again**, read the program’s permissions and destination, then **Connect**. Choose it with `@`. It uses its own sign-in and may have permissions Orbit can’t restrict. Choose **Disconnect** to stop using it. See [Pi subscriptions](models.md#connect-an-account) for sign-in.
- To let a program use Orbit, choose **Connect** beside **Connect a program**. Select a program and follow the instructions. Keep its connection command private: it contains a key. The program can read what you may read except private content, and can make reversible changes. **Disconnect** invalidates the key and stops work but leaves past changes. For a program without MCP, use **Save** beside **Instructions for outside agents**.

## Let several work at once

Swarm divides your own request into independent subtasks and combines the answers once. Each request can have up to 12 subtasks across 2 levels. In **Run limits**, **Parallel Swarm subtasks** defaults to 2 per request. At most 4 run at once on this device.

Each subtask needs an available agent on this device. AlphainO uses the confirmed API model. A connected program uses its own account. Its cost may be unknown or outside Orbit’s estimate. Start work requiring those programs on a computer. A phone or tablet won’t transfer a subtask there automatically. Asking another device is a separate request.

Follow progress below the request. Each row shows the agent, task, status and cost when known. **Stop** ends one branch and its children. **Stop all** ends every branch. Expand the count to see finished subtasks. After a restart, a waiting program subtask may continue if still eligible. A running one ends as interrupted.
