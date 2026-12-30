# Decide what agents may do

English | [简体中文](agents.zh-CN.md)

Run **Open identity and devices** to choose which of your devices can ask an agent. To control what the agent can do, run **Find in settings** and open **Agents**. [Model accounts and spending](models.md) have separate controls.

## See your agents

**Agents here** lists local agents, including **AlphainO**. It works on computers, phones and tablets without another program. [Ask from a note](ask-agent.md) or [start a chat](chat.md). To rename a local agent, choose **Rename**, enter a name and press Enter or click outside to save. Escape cancels.

To let your other devices ask an agent on this one:

1. In **Identity and devices**, [compare codes and confirm both devices](settings.md#your-name-and-your-devices). The switch may be missing without a device key or another device.
2. On the device that runs the agent, press **Allow requests**. The row lists devices that can ask or says **Allowed, but no other device can ask it yet**. On the sending device, look under **Agents on your other devices**.
3. Press **Stop answering** to return to **Used on this device only**.

After restoring a backup, **Paused for other devices** means you need to **Confirm this device**. This confirms the device you’re using, not its former identity. If the signed copies of the device record disagree, requests stay blocked. If the agent was off, allow requests again.

## Say what an agent may do alone

In **Permissions**, read **When agents ask first**. Reading the description doesn’t grant access. AlphainO answers where you asked. Changes that can be undone go ahead right away. Agents ask you before they archive, delete or restore notes, change limits or important settings, make changes that can’t be undone, send anything outside Orbit, write to shared content after reading private content, or make a change that comes from an external link. Only people can approve, conclude or lock notes. Check permissions separately for programs you connect.

- Orbit runs one request at a time on this device. Up to 5 more of your own wait and start in turn. Further requests are refused until space opens.
- Expand **Advanced settings** and find **Run limits**. **Longest run** defaults to 60 minutes. Choose from 1 to 240 minutes. A run stops at the limit. Closing and reopening Obsidian won’t restart it. See [interrupted requests and saved previews](ask-agent.md#when-it-broke-off).
- Check the terms before sending. An automation you enabled, a standing permission for another device or an automatic retry can start work without another press.

## Add or remove tools and skills

Type `@` to choose a tool or skill for a question. A skill gives instructions, not extra permissions. Ask your agent which tools and skills are available, what each can do and when it must ask first. Disabled modules are left out.

For connected tools, reversible changes normally go ahead. Permanent deletion, sending outside Orbit, changing rights or limits and changes from external links normally require approval. Any exceptions for individual agents appear below **When agents ask first**. You can require approval for a kind of change or remember permission for a particular place. Permission to share private material lasts only for that conversation. Use **Restore default** or **Ask again** to remove an exception.

Check the list below an answer to see what changed, including changes made before a stop. If a longer note was shortened a lot or largely rewritten, Orbit marks it. Choose **See note changes** before deciding whether to undo.

## Let your agent act when something happens

AlphainO can answer by itself whenever you create a task. Under **Automations**, choose **Add** and say what it should do. Only you can turn a rule on. The steps, the limits and what doesn’t start a rule are in [Let something happen by itself](automate.md#make-a-rule).

## Let Claude Code, Codex, Pi or Antigravity work here

On a computer, expand **Advanced settings** and find **Run limits**. Choose the connection by who starts the work.

- To ask a program from Orbit, find **Agent programs on this computer**, press **Check again**, read the program’s permissions and destination, then **Connect**. Choose it with `@`. It uses its own sign-in and may have permissions Orbit can’t restrict. Choose **Disconnect** to stop using it. See [Pi subscriptions](models.md#use-a-pi-subscription) for sign-in.
- To let a program use Orbit, choose **Connect** beside **Connect a program**. Select a program and follow the instructions. Keep its connection command private: it contains a key. The program can read what you may read except private content, and can make reversible changes. **Disconnect** invalidates the key and stops work but leaves past changes. For a program without MCP, use **Save** beside **Instructions for outside agents**.

## Let several work at once

Swarm divides your own request into independent subtasks and combines the answers once. Each request can have up to 12 subtasks across 2 levels. In **Run limits**, **Parallel Swarm subtasks** defaults to 2 per request. At most 4 run at once on this device.

Each subtask needs an available agent on this device. AlphainO uses the confirmed API model. A connected program uses its own account. Its cost may be unknown or outside Orbit’s estimate. Start work requiring those programs on a computer. A phone or tablet won’t transfer a subtask there automatically. Asking another device is a separate request.

Follow progress below the request. Each row shows the agent, task, status and cost when known. **Stop** ends one branch and its children. **Stop all** ends every branch. Expand the count to see finished subtasks. After a restart, a waiting program subtask may continue if still eligible. A running one ends as interrupted.
