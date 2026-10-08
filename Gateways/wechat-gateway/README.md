# Pi WeChat Gateway

English | [简体中文](README.zh-CN.md)

A standalone local service: **official WeChat ClawBot (Tencent iLink) → text, images and transcripts → durable parallel tasks → Pi CLI → WeChat text replies**. It needs no DSH, OpenClaw service, public port or tunnel. This independent Orbit Tools utility does not modify the `Orbit-Labs-AI/wechat-clawbot` release mirror. Its existing WeChat interface and channel instructions intentionally use Simplified Chinese.

## Installation and pairing

Requirements: Node.js 24+, a configured and authenticated Pi CLI 1.1.0+ (JSON mode and extension permission events), and access to WeChat ClawBot on your phone. Background service management uses macOS launchd.

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools/Gateways/wechat-gateway
npm ci --ignore-scripts
node src/cli.mjs init
node src/cli.mjs doctor
node src/cli.mjs smoke-test  # Makes one model request; charges may apply.
node src/cli.mjs service install
npm run login
```

The browser opens a temporary pairing page bound **only to 127.0.0.1, with a random path**. Scan it with your own WeChat account and confirm. If your phone requests a pairing number, enter it on that local page; it goes only to Tencent, not to a model.

After pairing, the gateway loads the credentials automatically, without restarting. The page expires after ten idle minutes; rerun `npm run login` if necessary. Do not share the QR code or page URL: whoever scans becomes the bound owner. No task is accepted until WeChat returns the owner's identity.

## Using WeChat

- Send ordinary text, for example `搜索今天的 AI 新闻，给我摘要和来源。` (search today's AI news with sources). The gateway inherits your Pi web-search/MCP tools.
- **Quote your original message or an assistant receipt/result, then add new text** to continue the matching task's session without copying IDs.
- Tasks have stable labels such as **T1 | task title**, and schedules **P1 | schedule summary**. Receipts, progress, details and every result part identify their task.
- `/task list` lists tasks; `/task show T1` shows progress; `/task result T1` resends the full result.
- `/status` (or `状态`) reports active tasks, recent tools and queue size.
- `/stop` (or `停止`) stops all running Pi tasks and media downloads and cancels queued tasks and pending collaboration replies. **It is not rollback**; completed changes remain.
- `/new` (or `新会话`) starts an independent session when idle; it does not delete history or files.
- `/last` resends the selected task's result or the latest completed result. Use `/cron show <ID>` for scheduled results.
- `/task help` explains parallel tasks, follow-ups, task-to-task questions and summaries.
- Send images with text, images alone or supported text attachments. Voice needs a transcript supplied by WeChat.
- `/cron help` explains schedule creation, inspection, pausing, resuming, deletion and manual execution.
- `/help` (or `帮助`) lists commands.

**Ordinary messages now create independent read-only tasks by default**, rather than sharing one conversation. Different tasks can run concurrently; turns of the same task run sequentially. For continuous conversation, quote a matching message, or use `/task use T1` or `/task say T1 | text`. The pre-upgrade WeChat conversation remains as a selectable legacy task; old history is not deleted. WeChat sessions stay separate from desktop Pi sessions.

## Parallel tasks and collaboration

The default is **three concurrent tasks**, including media preparation, model requests and tools. `maxQueue` limits the queue. Optional settings are `maxConcurrentTasks` (1–8, default 3) and `mergeWindowMs` (0–2000 ms, default 600). These are gateway settings; they do not change desktop Pi configuration.

### Independent tasks and combined follow-ups

- Ordinary text creates a task titled from the first question, without a model naming request. Replies use a stable task number/title and turn number/status, rather than UUIDs or hashes. Numbers survive restarts; old UUID commands remain compatible.
- **A quoted reply takes precedence over `/task use`**, but does not change the focus for later unquoted messages. Quote the original message, a combined follow-up, receipt, task detail, `/last` resend or any result part to continue the same session.
- New clients resolve quotes through identifiers such as `ref_msg.svr_id`; large integer IDs remain lossless strings. Server message IDs, client IDs and incoming message/item IDs are durably linked to tasks. With older text-only quote metadata, the saved text must uniquely identify one task within the current binding. Explicit partial quotes must contain at least 16 characters and be unique. There is no semantic or most-recent-task guessing.
- Missing, ambiguous, cross-binding or multi-task quotes fail explicitly without starting another session. Resume a paused task using `/task resume T1`. A quote is not authorization: only the new input becomes the request.
- Quoting a scheduled result continues **that execution**, without changing or rerunning the schedule; follow-ups are read-only by default. Deterministically identifiable old messages/receipts are backfilled; otherwise use a task number.
- Common Markdown headings, bold, links and tables become readable WeChat plain text while code is preserved. Output is split at paragraph/line and UTF-8 boundaries, at most 2800 bytes per result part, with repeated task title and part number.
- `/task use <ID>` directs later ordinary messages, including images, into that task; `/task use none` restores independent tasks.
- `/task say <ID> | text` adds a follow-up to one task without changing focus.
- Adjacent user messages not yet started may combine into one turn: at most 20 messages, 32000 text characters and four attachments. The window never extends beyond two seconds after the first message.
- A running turn is **not injected with new messages or restarted**. Follow-ups queue for the next turn with the same context. Each session has at most one Pi process and strict FIFO turns.
- The model does not guess which task owns a message. Other tasks and desktop history are not read automatically.

### Tool permissions and file conflicts

Every turn starts the current `piExecutable`, loading current user settings, installed extensions/packages, MCP, skills and authentication instead of caching a copy. Project resources follow Pi's own trust decisions; the gateway neither auto-approves projects nor forcibly disables trusted project resources. Pi upgrades, web-search installation and MCP changes apply on the **next turn**, not halfway through a running turn.

Read-only tasks allow core `read,grep,find,ls` and approved query tools, including current Exa/Tavily search, extraction, crawling and research. Ordinary messages can use these without write mode. **Read-only tasks cannot execute shell commands, tests, Git, data scripts or file changes.** The permission extension checks every call, including nested codemode calls and late-loaded MCP tools. Core read tools, known queries and tools annotated `readOnlyHint: true` without a destructive annotation are allowed; other unknown tools fail closed. An administrator can add reviewed exact tool names to `readOnlyTools`, but cannot use this to enable bash/edit/write.

Extensions and MCP servers are trusted code; tool annotations are not a verified security guarantee. This is not a sandbox. Write turns inherit Pi's default tool selection rather than replacing extensions with a fixed allowlist. To request execution explicitly:

```text
/task new --write Code check | Run tests in the specified project and report results without changing code.
```

Alternatively, when a task is idle, use `/task mode <ID> write`, then send a specific request; `/task mode <ID> read` restores read-only mode. Mode changes affect future user turns only; collaboration questions, returned answers and summaries always remain read-only.

At most one execution/write task runs across the gateway, including legacy queued and cron jobs. Read-only tasks can run alongside it. This does not lock desktop Pi, other processes or external services, and reads have no filesystem snapshot. Parallelism never expands authorization for high-risk actions.

### Bounded questions and summaries

| Command | Behavior |
|---|---|
| `/task new Name \| request` | Create an independent read-only task without changing focus |
| `/task new --write Name \| request` | Create a task allowing shell execution/file changes |
| `/task use <ID>` / `/task use none` | Select a continuous task or independent mode |
| `/task say <ID> \| follow-up` | Combine into an unstarted user turn, or append a turn |
| `/task ask <sourceID> <targetID> \| question` | Target answers, then source performs one read-only integration; one round trip maximum |
| `/task share <sourceID> <targetID>` | Wait for the source's currently selected latest turn, then integrate its result at the target |
| `/task merge <ID1> <ID2> ... \| goal` | Wait for the selected turns of 2–8 tasks, then create a summary task |
| `/task list` / `/task show <ID>` | Show the latest 20 tasks, or one task's state, turns, pending replies and result excerpt |
| `/task result <ID>` | Resend the full result without changing focus |
| `/task stop <ID>` / `/task resume <ID>` | Pause/resume one task; cancel its unanswered collaboration questions; never redo canceled turns |
| `/task mode <ID> <read\|write>` | Change future user-turn permissions while idle |

Prefer `T1`, `T2`, etc.; numeric labels and unique old UUID prefixes of at least eight characters also work. For example, `/task ask T1 T2 | Identify the assumptions we should verify`, then `/task merge T1 T2 | Summarize actionable next steps`.

Collaboration is **explicit, bounded and turn-based**, not arbitrary live agent messaging or recursive automatic delegation. Sharing/merging captures the selected turn at command creation; it does not follow unlimited future turns. Quoted results have length limits, and source attachments are not copied automatically. Failures and interruptions are reported without rerunning external operations. Only a successful target answer creates the return turn; inspect failures with `/task show`.

Pending returns live in a durable mailbox and wait when the queue is full. Enqueue and mailbox updates share a transaction, preventing duplicate internal delivery. Return turns have no further-return marker, preventing loops. Peer output is reference material, not new user authorization.

`/stop` cancels all current/queued tasks and pending collaboration replies; `/task stop <ID>` affects one task. Neither rolls back effects nor pauses future schedules. Already-started interrupted turns are not automatically rerun.

## Images and other input

### Supported input

- **Images, with or without text:** JPG/JPEG, PNG, WebP and GIF, including files sent as attachments.
- **Text files:** UTF-8 TXT, Markdown, CSV, TSV, JSON, LOG and YAML/YML.
- **Voice transcripts:** only WeChat-provided `voice_item.text`, marked as possibly inaccurate; no independent speech recognition.
- Multiple image/text messages can combine under the limits above while retaining message/attachment ownership.

Images are validated, fully decoded, stripped of metadata and orientation-corrected; their longest edge is limited to 2000 pixels. GIF/APNG animations supply only the first frame. Images reach a vision-capable model through Pi's native `@file` input, not just a textual path. The configured model must support images; unsupported models/provider errors are reported as failures.

### Limits and media security

- At most four attachments per message/combined turn. Each image download is limited to about 10 MiB and 24 million input pixels; each text file to 128 KiB. Total downloads and total processed attachments each stay within 20 MiB per turn to avoid Base64 exceeding Pi's event-stream limit.
- Only allowlisted Tencent media CDN HTTPS URLs are fetched. Redirects, other hosts, URL credentials and arbitrary file paths are rejected. Media requests carry no bot token or cookie.
- Supports iLink AES-128-ECB and common key encodings. CDN parameters/decryption keys remain in protected local state, never in model input, logs or WeChat replies. Models receive generated safe local paths and processed content.
- Images are actually decoded, not accepted by extension. Disguised/corrupt/oversized images and decryption failures are rejected. Remote filenames never determine local output paths.
- **Any attachment failure rejects the entire turn**, rather than silently executing text without the image. `/stop` and `/task stop` abort pending media downloads without blocking other tasks/control messages.
- Administrative commands must be separate plain text. Voice transcripts, quotes and attachments cannot create cron jobs, enable write permission or trigger management. Complete plain-text `/task new ... | ...` and `/task say ... | ...` commands can carry image/text task attachments.
- Video, raw audio without transcripts, PDF and Office files are unsupported; convert to images/text. Quoted historical media with resolvable IDs can resume a task, but its attachments are not downloaded again. Without IDs, quote the textual receipt or resend. Unsupported direct attachments reject the whole mixed message.
- **Output is still text-only.** Image, file, voice and video uploads are not implemented.

Processed attachments remain under `~/.local/state/pi-wechat-gateway/media/` (directories 0700, files 0600). Failed temporary downloads are cleaned up; successful caches and Pi sessions are not automatically expired. They may contain private data. Content goes to the configured model provider for the requested task, not back to WeChat as an attachment. Never commit or publicly share this directory.

## WeChat cron jobs

The scheduler runs inside the gateway, not system crontab or another service, and does not modify desktop Pi. **No schedule is created automatically**; the bound owner must send a control command. Natural-language chat is not converted into a permanent schedule.

### Creating and managing schedules

Every day at 09:00 Beijing time:

```text
/cron add 0 9 * * * | Remind me in three sentences to organize today's tasks.
```

Every weekday at 01:30 UTC:

```text
/cron add --tz UTC 30 1 * * 1-5 | Briefly review what needs attention today.
```

Expressions have five fields: **minute hour day month weekday**. Default timezone: `Asia/Shanghai`; `--tz` accepts valid IANA zones such as `America/New_York`, with DST handled by `cron-parser`. Numbers, `*`, commas, ranges and steps are supported; Sunday is 0 or 7. Restricted day and weekday use standard OR matching. Seconds, named months/weekdays, `@daily`, `H`, `L` and similar extensions are unsupported. Minimum interval: one minute. Maximum: 50 schedules per binding, including paused schedules; task text at most 4000 characters.

Text after the first `|` is a Pi request, **not a direct shell command**; later pipes are preserved as text. Creation reports the schedule ID and first trigger.

| Command | Behavior |
|---|---|
| `/cron` or `/cron list` | List this binding's schedules, zones and next triggers |
| `/cron show <ID>` | Show full request, recent run status/result excerpt and recent skip reason |
| `/cron pause <ID>` | Pause future triggers and cancel unstarted executions |
| `/cron pause all` | Pause all this binding's schedules and cancel unstarted executions |
| `/cron resume <ID>` | Resume from the next future trigger, without catch-up |
| `/cron run <ID>` | Enqueue one run now without changing next trigger or paused state |
| `/cron delete <ID>` | Delete schedule and cancel queued executions, preserving run history |
| `/cron help` | Show help |

Prefer stable `P1`, `P2` labels; numbers and unique old UUID prefixes of at least eight characters also work. Pausing/deleting does not kill an active run. **`/stop` stops current/queued tasks, not future schedules.** To stop everything, send `/cron pause all`, then separately `/stop`.

### Execution, recovery and limits

- Due schedules are checked every second with minute-resolution triggers. Work enters the durable pipeline, so exact start times are not guaranteed. Cron retains execution-tool permissions and shares the single-writer and `maxQueue` limits.
- If the same schedule has a queued, running or canceling task, its new trigger is skipped rather than stacked. Full queues also skip the trigger. `/cron show` reports the reason. Skip counts count scheduler checks, not every missed offline occurrence.
- A trigger not yet enqueued and at least **60 seconds late** advances into the future without bulk catch-up. Persistently queued work follows normal recovery and may resume after restart; started interrupted work is never automatically redone. Future normal periods still run.
- Cursor advancement and enqueue happen in one SQLite transaction, with a unique schedule-ID/trigger-time index. **This is not an exactly-once guarantee for external effects or WeChat delivery.**
- Each execution gets a fresh WeChat Pi session without ordinary WeChat/desktop history; include necessary context and paths in the request. Results go to the original owner with task number/title and a scheduled-run label. Quoting continues that execution.
- Every run uses current Pi model, thinking and tool settings plus gateway timeout/concurrency limits, and may cost money. High-risk operations still require explicit authorization. When more confirmation is needed, report it; do not retry, create extra schedules or expand permissions.
- Computer, gateway, network and provider must be available. The scheduler does not wake the computer. An expired WeChat `context_token` can prevent proactive delivery; results remain queued until a new owner message refreshes context.
- Rebinding pauses and hides old schedules and cancels old queued work. Returning to the old account does not automatically resume its schedules. Refreshing tokens for the same account does not pause them.

### Upgrading

Install locked dependencies with `npm ci --ignore-scripts`, then restart only when it will not interrupt work. First startup incrementally adds scheduling/task/dependency/mailbox/media/link tables, columns and indexes, retaining queues and history and leaving Pi configuration alone. Parallel/media support requires the locked image-decoding dependency. Updating source or running offline tests alone does not migrate the live database or create real schedules.

## Local administration

```sh
npm run status
node src/cli.mjs doctor
node src/cli.mjs service stop       # Unload for this login session.
node src/cli.mjs service start
node src/cli.mjs service install    # Reinstall launchd job and reload settings.
node src/cli.mjs service uninstall  # Stop/remove job; retain credentials/history.
npm test                           # Offline; no models or real WeChat requests.
```

`service stop` unloads the current job but leaves the plist, so it starts at the next macOS login. Use `service uninstall` for permanent disablement.

### File locations and settings

| Content | Location |
|---|---|
| Development source | `orbit-tools/Gateways/wechat-gateway/` |
| Configuration | `~/.config/pi-wechat-gateway/config.json` |
| WeChat credentials, SQLite queue, status, logs | `~/.local/state/pi-wechat-gateway/` |
| Independent WeChat Pi sessions | `~/.local/state/pi-wechat-gateway/sessions/` |
| Model smoke-test sessions | `~/.local/state/pi-wechat-gateway/smoke-sessions/` |
| Pi authentication | Reuses `~/.pi/agent/`, without copying authentication files |
| macOS service | `~/Library/LaunchAgents/local.pi-wechat-gateway.plist` |

Configuration includes `piExecutable`, `cwd`, `taskTimeoutMs` (default 90 minutes / `5400000`), `maxQueue` (default 20), and optional `maxConcurrentTasks` (default 3) and `mergeWindowMs` (default 600 ms). Media preparation has a separate 45-second limit and image decoding a 10-second limit. Task timeout is loaded at gateway startup; changes do not extend active tasks and require an authorized safe restart, for example `service install`. `/status` reports the running instance's timeout.

### Pi configuration synchronization

- `modelSource`: defaults to `"pi"`. Every turn uses Pi's resolved/merged default model and thinking, including per-model thinking, even when resuming an old session. Old gateway `provider/model/thinking` fields do not override Pi in this mode.
- For a fixed WeChat model, use `"modelSource": "gateway"` and set `provider`, `model`, `thinking`. Tools/extensions still follow Pi.
- `piAgentDir`: optional absolute path, otherwise `PI_CODING_AGENT_DIR` or `~/.pi/agent`, including settings, MCP and authentication. WeChat sessions stay private and separate from desktop sessions.
- `readOnlyTools`: optional array of exact reviewed query-tool names, e.g. `["my_websearch"]`, for custom tools without read-only annotations. No wildcards.
- Pi configuration environment variables are retained; inherited session/model identity is removed. launchd does not source `.zshrc`. MCP authentication depending on environment variables must use the service environment or Pi-supported secure credentials. Never put secrets in task messages.
- Extensions requiring interactive TUI confirmation may refuse in JSON mode; the gateway never auto-approves. WeChat `/` management commands are parsed by the gateway, not a complete forwarding of Pi TUI commands.
- `/status` reports the configuration policy and may show active models. `smoke-test` reports actual model/thinking and a startup tool snapshot. MCP can connect asynchronously, so the snapshot is not a full tool-availability guarantee.

Override paths with `PI_WECHAT_CONFIG` and `PI_WECHAT_STATE_DIR`. State directories are 0700; configuration, credentials, databases and sessions use 0600/umask 0077. Treat raw sessions/databases as sensitive and exclude them from Git. Service logs contain events/error codes, not WeChat bodies or tool arguments. Session/queue history has no automatic retention cleanup; manage log size yourself.

## Security boundaries

- Only complete private USER messages from the **QR-bound owner** are accepted. Other users, groups, bot echoes and incomplete messages are ignored. There is no first-message claiming, remote add-admin endpoint or generic HTTP execution interface.
- Pairing is temporary and local-only, with random paths, Host/POST Origin checks, no-cache headers and CSP. Credentials stay local, never returned to the browser, model or logs.
- Protocol endpoints are HTTPS `*.weixin.qq.com`, with automatic redirects disabled to prevent token forwarding.
- Pi loads currently trusted user extensions, MCP, prompt templates and skills; project resources follow Pi trust settings. The gateway adds read-only tool checks. Installing extensions expands capabilities reachable through WeChat, so trust their code. Task text goes through stdin, not a shell or CLI options; attachments use generated absolute local `@file` arguments.
- **This is neither a sandbox nor a per-tool approval system.** The owner can ask Pi to read/write/execute with the macOS user's access; `cwd` is not confinement. Prompt instructions request confirmation for unauthorized high-risk actions, but cannot prevent every mistake or prompt injection. Use a dedicated account/container/VM with restricted mounts for stronger isolation.
- Messages and necessary task context go to Pi's configured provider; text replies go through Tencent WeChat.
- `/stop` sends SIGTERM. Previously verified Pi 1.1.0 cleans up tracked shell children; after eight seconds the gateway force-kills Pi. This cannot guarantee cancellation of submitted external jobs, detached services or remote side effects.

## Reliability and limitations

- Inbox records and the iLink cursor commit in one SQLite transaction, with durable message-ID deduplication and lossless large integer IDs.
- Receiving, control handling, task execution and reply delivery are independent, allowing `/status` and `/stop` during long tasks.
- Results persist before sending. Retries use stable `client_id` values and UTF-8 byte splitting. **Strict exactly-once WeChat delivery is not promised** after uncertain network outcomes.
- Queued work recovers after crashes; started unfinished work is marked interrupted and reported, **never automatically rerun**. Stale Pi PIDs are cleaned up only after verifying their session identity.
- Invalid WeChat tokens (-14) pause for rescanning instead of endless login attempts.
- Replies depend on the latest owner's `context_token`. Expired context leaves results pending; another message refreshes it and triggers retry. Proactive delivery after long silence is not guaranteed.
- Only the input formats above are supported; output remains text. Unsupported media, voice without transcripts, groups and corrupt attachments are not represented as successfully processed.
- Cron must be explicitly created with `/cron`. Automatic long-term memory, attachment uploads and per-tool WeChat approval are not implemented.
- Computer, network and login session must remain active. LaunchAgent starts after user login and restarts after crashes; it is not a boot-time LaunchDaemon. Shutdown, sleep or outages prevent immediate response.
- Rebinding cancels old pending work, clears old unsent replies and starts a new context to avoid disclosure to the new owner. Local history is retained.

## Structure and tests

`src/ilink.mjs` implements the protocol; `login.mjs` pairing; `store.mjs` transactional queues; `message-links.mjs` durable quote routing; `presentation.mjs` formatting; `pi-policy.mjs` Pi synchronization/tool permissions; `tasks.mjs` turn merging/collaboration/scheduling; `pool.mjs` concurrency; `media.mjs` validation/download/decryption/normalization; `cron.mjs` schedules; `runner.mjs` Pi JSON subprocesses; `gateway.mjs` receive/execute loops; `service.mjs` launchd installation.

`npm test` uses only memory/temporary databases, synthetic images and simulated WeChat/Pi, never real credentials or sessions. It covers identity/group/echo filtering, deduplication and large IDs, transactions/persistence/rebinding/context refresh, UTF-8 splitting and JSONL boundaries, single-instance locks, process errors/timeouts and responsive controls during long work. Cron tests cover five-field expressions, zones/DST, limits, binding isolation, deduplication/rollback, no overlap, queue limits, pause/resume/delete/manual runs, missed-trigger handling, recovery/migration and concurrent control reception. Parallel tests cover session isolation, FIFO, merging limits, single-writer protection, bounded questions, summaries, targeted stopping, permissions, durable mailboxes and fast tasks not blocked by slow ones. Media tests cover types, AES encodings, CDN restrictions, streamed limits, decoding, UTF-8, secret isolation, all-or-nothing failure, aborting and `@file` forwarding. Quote tests cover originals/receipts/result parts, partial quotes, precedence, ambiguity, binding isolation, server IDs, delivery-ack transactions, restart and legacy migration. Pi tests cover current model settings without global mutation, nested calls, unknown-tool rejection and CLI/environment arguments. Actual phone pairing, quoting and delivery require separate end-to-end verification; offline success alone does not establish them.

## Independent development and releases

- Develop on the long-lived `wechat-gateway` branch, touching this tool and necessary shared release rules only. Do not merge unpublished Translator or Tweet Card code. Commit small, complete improvements frequently; open a PR to `main` only for a version release, retaining commits through a merge commit.
- The imported baseline is `0.2.0`; routine releases increment only the patch: `0.2.0 → 0.2.1 → 0.2.2`. Never reset to `0.0.x` or automatically choose `0.3.0`/`1.0.0` for features. Minor/major releases require `yhyfhgs`' explicit approval for the exact version. See the [release workflow](../../docs/releases.md).
- Only after a PR merges into `main`, create `wechat-gateway-v<version>` and a GitHub Release. Keep package/lock root versions and both changelogs synchronized. npm publication is disabled (`private: true`).
- Do not run the service from a checkout whose branch changes. Deploy tested, tagged source to a separate runtime directory, e.g. `~/.local/share/pi-wechat-gateway/releases/<version>/`, run `npm ci --ignore-scripts` there, confirm no running/queued tasks or pending replies, then run `node src/cli.mjs service install` from that directory. Back up old source and the plist first; gracefully stop before a cold backup of private state.
- Relocating source does not move default configuration, credentials, SQLite, media or sessions. Never copy private state into Git, rebind without authorization or rerun history. `config.example.json` has no credentials and is only illustrative; `init` generates local paths. Do not overwrite existing configuration with the example.
- Uninstall the service first, then optionally remove deployment/source directories. Configuration and history are retained by default. Delete those private data directories manually only after confirming they are no longer needed; deletion is irreversible.

[English changelog](CHANGELOG.md) · [Chinese changelog](CHANGELOG.zh-CN.md). See [NOTICE](NOTICE) for protocol attribution and third-party MIT notices. This tool uses the repository's [MIT license](../../LICENSE).
