# Pi WeChat Gateway

English | [简体中文](README.zh-CN.md)

A local service: **official WeChat ClawBot / Tencent iLink ↔ durable task queues ↔ Pi CLI**. Receive and send text, images, video, audio and files without an OpenClaw service, public port or tunnel. This independently maintained Orbit Tools utility does not modify the `Orbit-Labs-AI/wechat-clawbot` release mirror. Its existing WeChat interface and channel instructions intentionally use Simplified Chinese.

## Changes in 0.2.10

An internal cleanup: database migrations, owner checks, refusals, privacy word lists and pagination each live in one place, several quoted limits come from the constants that enforce them, and leftovers of the tool modes removed in 0.2.2 are gone. Commands, replies, schedules, memory and stored data behave as in 0.2.9, and `/task mode` and `/task new --write` are still accepted. Two fixes: `status.json` written while offline names the model source instead of `undefined/undefined`, and attachments refuse Pi transcripts wherever the gateway keeps them, including a state directory moved with `PI_WECHAT_STATE_DIR` or reached through a symbolic link. No new dependency or database change. Install Translator 0.6.8 or later before safely updating; publication does not deploy, restart or modify private settings.

## Features

- **Use Pi's complete configured tool set by default.** Every turn reloads the current model, thinking, extensions, MCP, skills and authentication, without a gateway allowlist, shell/file exclusion or mode switch. Pi's own configuration, project trust and extension constraints still apply.
- **Gateway tasks do not depend on Translator.** Pi child processes opt out of input and answer translation, including follow-ups, collaboration and unattended schedules; normal desktop Pi translation settings stay unchanged. Requires Translator 0.6.8 or later, as described below.
- **Unified cross-task memory** separates preferences, goals, internal task summaries and daily rollups. Scheduled reminders receive fresh, bounded context without extra summary messages, history mining, an embeddings service or a separate background model call.
- **Opt-in hourly feedback memory:** immediately save explicitly marked activity reports with receipt timestamps, independently of model success. Authorized hourly/daily reviews receive only the saved time window, not other conversations. Memory pause/off still applies.
- **Manage reminders and memory in ordinary conversation.** Ask for recurring or one-time reminders, inspect/change/pause/delete them, or ask what the assistant remembers. Commands remain optional fallbacks.
- **Wait for the result instead of sending a task-start receipt.** Accepted tasks, follow-ups and collaboration requests stay quiet while queued/running; results retain the task number and body, **without divider lines**, recurring capability explanations or command footers. Errors, explicit management confirmations and durable feedback-save receipts remain visible. Replies are considerate without forced intimacy or guesses about feelings.
- Receive native video, raw audio and arbitrary files; send native images, video, voice messages and file attachments.
- A separate durable media-delivery queue prevents slow uploads from blocking other tasks' text/control messages. Completed uploads are reused when message delivery retries.
- Quotes resolve through message IDs first, or hashed saved CDN references when only media metadata is supplied; ambiguous references are rejected.

## Installation and pairing

Requirements: Node.js 24+, a configured/authenticated Pi CLI 1.1.0+, and WeChat ClawBot on your phone. Audio/video processing requires **FFmpeg/FFprobe** (`brew install ffmpeg` on macOS). Background service management uses launchd.

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools/Gateways/wechat-gateway
npm ci --ignore-scripts
node src/cli.mjs init
node src/cli.mjs doctor
node src/cli.mjs smoke-test  # Calls a model; charges may apply.
node src/cli.mjs service install
npm run login
```

The browser opens a temporary pairing page bound only to `127.0.0.1`, with a random path. Scan with your own WeChat account and confirm. Enter any requested pairing number on that local page; it goes only to Tencent, not to a model. The page closes after ten idle minutes.

Credentials reload automatically after pairing, without restarting. Do not forward the QR code or page URL: whoever scans becomes the owner. No work is accepted until the bound identity is returned. Only the owner's private messages are supported, not groups.

## Everyday use

Examples:

- Search today's AI news with summaries and sources.
- Run tests in a specified project and fix a problem.
- Send a picture with a question, or a video asking what happened in the clip.
- Ask for a chart of your data and have it returned as an image.
- Ask for a short generated video (generation depends on Pi's available tools/models).
- Ask for a CSV export delivered as a file.

No separate “task started” or follow-up acknowledgement is sent. Wait for the generated result, which includes its task number:

```text
T12

Here is the reply body.
```

For attachments, Pi calls `wechat_send_media` to prepare files; after a successful turn the gateway sends the body and native attachments. A path mentioned in ordinary text is not automatically uploaded, and unrelated tool images are not automatically sent.

**Quote your original message, result, task details or attachment, then add new text to continue that task.** Originals remain quotable even before a result arrives; old task receipts still work. Without a quote or selected task, each ordinary message starts an independent task. Use `/task list`, `/task show T1` or `/status` when you want progress. WeChat sessions remain separate from desktop Pi history.

| Command | Purpose |
|---|---|
| `/task list` | Recent task numbers, titles and status |
| `/task show T1` | Progress, turns and result excerpt |
| `/task result T1` | Resend result and attachments without changing focus |
| `/task new Name \| request` | Create a task |
| `/task say T1 \| text` | Add a follow-up to one task |
| `/task use T1` / `/task use none` | Continue that task / restore independent messages |
| `/task stop T1` / `/task resume T1` | Pause / accept new follow-ups, without rerunning old turns |
| `/task ask T1 T2 \| question` | One task answers; source integrates the reply once |
| `/task share T1 T2` | Share the source's currently selected turn with the target |
| `/task merge T1 T2 \| goal` | Wait for selected turns, then create a summary task |
| `/status` or `状态` | Running and queued work |
| `/stop` or `停止` | Stop current/queued tasks and collaboration replies; not rollback |
| `/last` | Resend selected/latest task result and attachments |
| `/new` or `新会话` | Start a new session when idle, retaining history |
| `/memory`, `/memory help` | Inspect memory / optional management commands |
| `/help`, `/task help`, `/cron help` | On-demand command help |

Old UUIDs/unique prefixes remain compatible. Legacy `--write` and `/task mode` commands are accepted but no longer change tool selection.

## Reply layout

- Text replies share one formatter: `/status`, task/plan/memory lists and help, normal results, resends and separate attachment captions. Prose lines become **blank-separated paragraphs**, rather than depending on each client treating a single newline as a hard break. No HTML line-break tags, trailing-space tricks, invisible characters or divider bars are inserted.
- `/status` puts current work and queue counts before model settings, shows the actual connection phase, and keeps the working directory on its own line. Lists do not use space-aligned columns; Markdown tables become numbered vertical records with one field per paragraph, including escaped pipes and inline-code cells.
- Fenced code, commands, configuration and logs retain indentation and internal blank lines. Code fences are kept and closed/reopened when a block spans messages; plain-text views may show the fence markers. Inline code and URLs are protected from prose-markup conversion. Use fenced blocks for multiline literals, not ordinary prose lines.
- Each message defaults to **at most 2800 UTF-8 bytes**, including task identity, part count and repeated fences. Whole paragraphs, code lines, URLs and inline-code spans stay together when they fit. If a single code line, URL, standalone path/slash command or inline-code span cannot fit, fragments carry a copy warning: use the original file/attachment rather than blindly pasting them together. Pathological oversized fence metadata gets an explicit notice instead of unsafe output. Large code is best delivered as a file.
- Display uses at most the first 48000 source characters, with an omission notice outside any code block; the saved result/session is not rewritten. New replies and `/last` or `/task result T1` resends use the new layout. Historical sent messages and already-persisted delivery retries are not reformatted, preserving their quote identities.

The transport carries ordinary text; Tencent does not specify identical rendering for every desktop/mobile client. Offline tests cover plain-text and a simulated soft-break reader, not the real WeChat UI. After deployment, check `/status`, `/task list`, `/cron list` and `/memory` on both devices; also check a multiline code reply, a multipart reply, copying and quoted follow-ups. If display still differs, provide the client version and a redacted screenshot rather than credentials or private history.

## Sessions, quotes and concurrency

- Default: **three concurrent tasks**, including media preparation, model requests and tool execution. Every task can use the full Pi configuration; the gateway no longer imposes a global single-writer gate. A session remains strictly sequential. Shared files have no snapshots or cross-task locks: coordinate edits to the same project.
- Adjacent unstarted follow-ups can merge: default window 600 ms, at most 20 messages, 32000 characters and four input attachments, with a two-second maximum window. Follow-ups to active work queue for the next turn in the same session, never injected mid-turn.
- Follow-ups receive the Task's two latest reply excerpts, up to 1200 Unicode characters each, with delivery state. This is same-conversation context, not cross-task memory or fresh authorization; pending replies are not proof the owner has seen them. Pi is instructed to address the whole batch and only add new answers/corrections, without repeating saved plans, conclusions or good-night closings. Explicit requests for repetition/full output/fixed wording take precedence.
- A conservative parent-side check quietly absorbs pure repeated thanks/farewells only when the latest successful reply in that Task already acknowledges them, is sent or pending, and finished within 15 minutes. This works for messages queued during the preceding turn too. No additional Pi call, reply or work summary is created; the input/quote identity remains saved and the last substantive result/summary is retained. Ambiguous “OK/yes”, questions, requests, explicit repetition, attachments, feedback, failed outcomes and scheduled/collaboration executions are never discarded this way. Unrecognized wording and detected translation/echo exercises still go to Pi; the latter check only the opening and two recent turns, including merged inputs. These are conservative heuristics, not general semantic deduplication. Same-task continuity remains available with cross-task memory off.
- Quotes override `/task use` for that message only. Originals/follow-ups, receipts/details, resends, result parts and media messages are durably associated with tasks.
- Large message IDs remain lossless strings. Without a usable ID, hashed media CDN parameters can identify the task. Text quotes must exactly identify one task in the current binding; explicitly marked partial quotes require at least 16 characters and a unique match. No guessing from titles, semantics or recency.
- Unknown, cross-binding, ambiguous or multi-task references fail with a request to specify the task. Forwarding the same media can create ambiguity; explicit message IDs take priority over fingerprints. A caption such as “[image]” alone is not enough.
- Quotes do not reexecute old content. Quoting a cron result continues only that execution, not the schedule. Paused tasks must be explicitly resumed.
- Collaboration is user-triggered and bounded, not endless agent-to-agent chat. Sharing/merging uses at most eight sources and only the selected turns; it does not copy attachments or follow unlimited future results. Peer output is not new authorization.
- Dependencies, answer mailboxes and enqueue operations are transactional. Full queues wait for space; failures do not replay external effects.

## Multimodal input

- **Images:** JPG/JPEG, PNG, WebP and GIF. Actually decoded, metadata-stripped and orientation-corrected, longest edge 2000 pixels; animated previews use only the first frame. Delivered through Pi's native `@file` input, requiring a vision-capable model.
- **Video:** native videos or files such as MP4/MOV/WebM/MKV. Preserve the original and use FFmpeg to extract up to six timestamped sample frames and a WAV audio track when present. Sampling is not frame-by-frame viewing; Pi can further process the original as requested.
- **Voice/audio:** prefer WeChat's transcript; otherwise download the audio. SILK decodes to WAV in a time-limited child process; FFmpeg recognizes formats such as MP3/WAV/M4A. Preserve audio for Pi tools, without claiming to have heard untranscribed content.
- **Files:** small UTF-8 text goes directly through native text-attachment input. Larger text, PDF, Office, archives and other files are saved privately and exposed by local path for Pi tools/skills. Accepting a file does not mean every format has been interpreted.
- A local transcription adapter is optional. Without one, raw-audio understanding depends on Pi having an available recognition tool. No speech-recognition model is bundled or automatically downloaded.

Input limits: four attachments per message/combined turn; images 10 MiB and 24 million pixels; other files 64 MiB; total downloads 128 MiB; normalized images/text entering the model 20 MiB. Text over 128 KiB becomes a local file instead of being silently truncated. Audio/video is limited to ten minutes; video input to 24 million pixels. Media preparation has a four-minute total limit.

Downloads use only the designated Tencent CDN HTTPS host, without redirects, arbitrary domains or bot tokens. AES-128-ECB and common key encodings are supported. CDN parameters/keys are not handed to the model as attachment descriptions or printed in logs. Remote filenames never choose local output paths. Any attachment failure rejects the entire turn rather than executing text after silently dropping media.

`/stop` and `/task stop` can abort downloads/processing. Administrative commands must be separate plain text; attachments, transcripts and quotes cannot impersonate them. Complete `/task new ... | ...` and `/task say ... | ...` commands may carry attachments.

## Multimodal output

The Pi extension tool `wechat_send_media` takes a local absolute path and optional `kind/name/caption`:

| kind | WeChat delivery |
|---|---|
| `auto` | Native images/video; other types as files |
| `image` | Native image, normalized to a metadata-free JPEG with longest edge 1920 |
| `video` | Native H.264/AAC MP4, at most 1280×720 |
| `voice` | Native SILK voice message, at most 60 seconds; use file mode for longer audio |
| `file` | Native file preserving original bytes, e.g. CSV, PDF or long audio |

At most eight output attachments per turn; source files at most 64 MiB, output images at most 2 MiB and output videos at most 32 MiB. Generation, speech synthesis and recognition use existing Pi tools; this gateway does not conjure uninstalled generation models.

Files are first copied to private snapshots independent of their original paths, with size and SHA-256 recorded. Only successful turns commit text/attachments transactionally to SQLite. Stopped/failed turns do not send prepared attachments. Tool success means **prepared**, not Tencent delivery confirmation.

Delivery: Tencent upload grant → AES-encrypted CDN upload → persist download reference → native message. Bot tokens are never sent to the CDN; arbitrary upload destinations in grants are rejected. Retries reuse stable client IDs and completed uploads. Text/attachment ordering is preserved within one reply, while slow attachments do not block unrelated tasks' text.

Invalid or repeatedly failing attachments produce a failure notice rather than silently disappearing; context/authentication expiry is retained for retry separately. `/last` and `/task result T1` resend saved attachments. Common credential files, private sessions and key paths are rejected as attachments, but this is not general DLP or a filesystem sandbox.

Input is stored under `media/`, output under `media-out/` (directories 0700, files 0600). Successful caches and sessions have no automatic cleanup and may contain private data. Content needed for requests goes to the model provider; reply media is uploaded to Tencent CDN. Do not publicly share these directories.

## Cross-task memory

Memory is enabled by default for the current bot/owner binding. New installations and upgrades start with **no imported memories**; old jobs, other Pi sessions, documents and desktop history are not scanned. Independent task sessions remain isolated: only a small relevant memory layer is shared by **all tasks for that binding**. Preferences/profile, projects and goals use M records; task summaries use S records linked to T tasks; daily rollups reference those records. Separately opted-in activity feedback still uses F records. New owner text can contribute lasting information, while eligible completed task rounds automatically contribute a brief internal work report—not a new preference for every turn.

Try ordinary conversation: “Remember that I prefer the conclusion first”, “What do you remember about me?”, “Forget that reply-style preference”, or “Pause learning new memories”. The model uses `wechat_manage` for explicit requests; you need not type commands. If a deletion target is ambiguous, it should inspect memories and ask. Clearing everything requires an explicit confirmation such as `确认清空全部记忆` or `confirm clear all memories`.

| Optional command | Behavior |
|---|---|
| `/memory` or `/memory list 2` | Mode, count and paginated list, ten per page |
| `/memory show M1` | Content, origin, source task when available, update and expiry |
| `/memory preferences 2` / `/memory goals` | Paginated preference/profile or goal records |
| `/memory set preference.style \| Conclusion first, then details` | Add/replace an explicitly specified memory |
| `/memory set goal.thesis \| Finish the thesis draft this month` | Add/replace an explicit goal, not evidence of completion |
| `/memory tasks list` / `show S1` / `forget S1` | List, inspect or delete a task summary; repeat the `/memory tasks` prefix |
| `/memory daily list` / `show YYYY-MM-DD` / `forget YYYY-MM-DD` | Daily rollups; repeat the `/memory daily` prefix; deletion requires a date |
| `/memory forget M1` | Delete and block automatic relearning of that key/content |
| `/memory pause` | Stop learning; continue relevant recall |
| `/memory off` | Stop both learning and recall; retain stored records |
| `/memory on` | Resume learning and recall |
| `/memory clear confirm` | Clear preferences/goals, task/daily summaries and feedback, disable feedback capture and turn memory off |
| `/memory feedback help` | Optional controls for timestamped activity memory |

Stable-memory keys use `profile.`, `preference.`, `project.` or `goal.` plus a lowercase ASCII topic (letters, digits, `_`, `-`, up to 40 characters). Reuse the same key to correct a topic instead of creating a record per task. Prefer `profile.name` for the form of address, `preference.language` for language and `preference.style` for communication style. Explicit records are not overwritten by automatic learning; change them by conversation or `set`. Limit: 200 records per binding and 280 characters of single-line text each. Invalid inputs do not partially modify records.

Automatic learning is conservative and model-assisted **within the existing task**, not a separate background extraction request. `wechat_remember` proposes at most three whole original user sentences per successful turn. Parent-process validation requires newly typed owner text and exact evidence, including the owner's separate new words beside a quote or attachment. Quote titles/bodies, attachment content/filenames, ASR, peer/scheduled output and historical messages are never learning evidence. The complete typed input is checked for opt-outs and quoted/forwarded/example material; obvious secrets, sensitive statements and temporary emotions are excluded. Conservative Chinese/English declaration patterns include ordinary names, negative preferences, habitual wording, future reply-style requests and explicitly stated goals/plans, including near-term ones. Goal candidates must use `goal.<topic>`; completion/pause/abandonment updates need a matching existing goal topic and reuse its key. Questions, hypotheticals, one-off requests and assistant suggestions are not goal evidence. Task success never proves real-world goal completion. It does not infer personality or copy task transcripts into M records. Unknown wording may be missed; explicit conversational `set` is the reliable fallback. These checks are heuristics, not general DLP or a guarantee against semantic mistakes.

Preference/goal candidates commit atomically with successful results. Failed, cancelled, interrupted or length-truncated turns do not teach these facts; task summaries separately retain their actual work outcome. Changed memories receive a brief notice. Newer input wins over older parallel completions; manual edits, forgetting and mode changes invalidate pending automatic candidates. Deleted key/content fingerprints (not the deleted text) prevent automatic resurrection; an explicit `set` can restore a topic. Learned project context and goals expire after 90 days, other learned M records after 180 days without renewed evidence; explicit records persist until changed/deleted. Expired records are removed on memory access; nothing is automatically evicted to make room.

Recall uses local English-word/Chinese-bigram matching, not embeddings. Up to three places are reserved for foundational preferences: one name/form-of-address, one language and one communication-style record, when available; up to two further places preserve goals, with the remaining places using relevance ranking. Unrelated project records are omitted. The total still fits eight records / 3200 JSON characters. Up to six eligible source sentences are separately exposed for learning, newest message first and then round-robin across coalesced messages so a long earlier message cannot crowd out a correction. The injection is request-local through Pi's context event, not a saved transcript message. Current requests outrank remembered preferences; memories never authorize actions. Apply known preferences naturally rather than reciting memories or announcing personalization. The instructions discourage invented familiarity, repeated nicknames or turning one difficult day into a lasting label.

### Task summaries, daily memory and contextual reminders

While memory is on, each eligible finished round saves one internal S record with its T identity, completion time, kind, outcome and provenance, in the same transaction as the result/outbox. `wechat_summarize_task` may propose a 320-character work summary and an optional 160-character suggested next step after doing the work. The parent validates it; missing/invalid proposals or unsuccessful turns use a bounded result excerpt or privacy-safe status instead. Requests are excerpted to 160 characters. Suggestions remain **not executed**, and reports describe assistant work—not proof that the owner ate, exercised or achieved a goal. No extra summary message or separate summarization job is sent; the tool runs within the existing Pi turn.

Daily rollups update after each saved round and finalize after midnight in **Asia/Shanghai** during minute-level gateway maintenance. They count every round, expand only the latest report for each T (at most 20 tasks), show omissions and reference preference/goal/project updates by M ID rather than copying them permanently. This is deterministic structured consolidation, **not an additional LLM-written daily essay or automatic rewriting of goals**. Restart/offline reconciliation reads only saved summaries, never old chats or Pi transcripts. Summaries/rollups have a 180-day retention window and a 5,000-summary cap; pruning continues while paused/off and never removes original task history or stable M records.

Every scheduled execution reads a fresh memory snapshot when it starts: current preferences/goals, relevant or recent owner-task reports (up to four distinct T tasks / 3,600 JSON characters), and the latest bounded daily brief (1,600 characters). Unrelated recent-task fallback covers seven days. Ordinary tasks receive relevant reports; scheduled/collaboration output is not automatically recycled as user progress. Reminders can naturally connect to a known goal and optionally ask one lightweight progress question, but must preserve the plan's purpose, fixed-wording requests and authorization, avoid repeated questioning, and never claim to know an unreported activity. Relative dates in goals refer to the record's update time, not each new reminder. No reminder is automatically created or rescheduled.

Pause stops recording/consolidation but keeps recall; off also disables recall. Eligibility is captured at receipt/enqueue, and mode changes invalidate pending writes: old-schema jobs and input received while disabled are not backfilled. An explicit do-not-save request creates no summary for that round. Secret/sensitive text, scoped hourly-feedback contexts and explicit memory-inspection turns retain only status metadata; related continuations and collaboration cannot spread that content into general memory or create untracked copies of inspected records. These are conservative heuristics, not general DLP. Feedback still needs its separate opt-in and read scope.

Deleting an M or S record removes known dependent summaries and rebuilds affected rollups. Deleting a dated rollup also deletes its source summaries and derivatives; new independent tasks that day can still be recorded. Source-job tombstones prevent replay-based rebuilding. Sessions containing deleted summaries remain content-restricted because their original chat history still exists; start an independent task for new full summaries. `wechat_manage` provides `preferences`, `goals`, `task_list/show/forget` and `daily_list/show/forget` actions for natural-language management. Explicit inspection still works while memory is off; automatic saving and daily maintenance remain silent.

**Privacy:** memory/settings/tombstones live in the existing private `gateway.sqlite` (0600), scoped by bot and owner. Temporary turn snapshots are 0600 under the private output-turn directory and removed when the Pi process closes normally; abnormal termination can leave files. Recall and tool content are sent to the current model provider; `/memory` output/confirmations are sent through WeChat. No new external memory service or runtime dependency is used. Pausing/deleting affects subsequent turns, not information already received by an active model. Deleting memory does **not** erase original chats, jobs, tool traces, SQLite free pages/WAL, backups or provider retention; it is not secure erasure. Existing history/cache cleanup remains manual. `/new` retains memory; rebinding isolates it.

## Hourly feedback memory

Activity reports are a separate, **off-by-default** memory category. Upgrading does not enable it, change the memory mode, import old conversations, or create/replace any reminders. Ask explicitly to enable hourly feedback recording; conversational management uses `kind: "memory", action: "feedback_on"`. It refuses to override paused/disabled memory. Disabling capture uses `feedback_off`, which retains existing reports for authorized recall.

After the saved enablement receipt, start each report with **`小时反馈：`**, `本小时反馈：` or `hourly feedback:`. For example:

```text
小时反馈：完成了提纲。正文还没开始，下一小时先写第一段。
```

This explicit label avoids treating every message, question or plan as an activity report. Only the newly typed text is eligible, including the typed comment on a quoted message and `/task new`/`say` input; the quote itself is never saved as feedback. ASR, mixed media, attachments, forwarded/examples, obvious sensitive content/secrets, opt-outs and unsafe instructions are rejected conservatively. These heuristics are not general DLP. Reports support line breaks, at most 2000 characters, not code blocks/control characters. Receipt time is the gateway's UTC timestamp, not an inferred time of activity; the original report is retained without inferring completed work or extracting a personality trait.

The parent gateway records eligible feedback during inbox dispatch, **before model execution**, together with its durable receipt and routing decision. A model failure, full model queue or later cancellation does not erase an already confirmed record. Retried delivery/replayed input does not create another record. Memory-mode/consent changes between receipt and dispatch invalidate eligibility, even if re-enabled later; unrecorded input is never backfilled. If enabling and sending feedback in the same unprocessed batch, wait for enablement confirmation and resend any explicitly rejected report. All failures are reported without claiming a save.

Each report has an `F1`-style ID and persists until deleted; it does not consume the 200 preference/profile/project/goal slots or expire automatically. Maximum 10000 reports per binding, with a visible refusal rather than silent eviction when full. Settings, reports and their source-message association stay in the existing private SQLite store. No external service, model extraction call, transcript crawler or separate plaintext journal is added. Existing inbox/session retention is unchanged: deleting a feedback record is not secure erasure of chat, prior model context, SQLite/WAL, tool traces or backups.

Ordinary conversation can inspect a date or delete a named report using `feedback_list` (`date`, optional `timezone`, `page`), `feedback_show` or `feedback_forget` (`id`). Dates use `YYYY-MM-DD`; default date/timezone is today in `Asia/Shanghai`, ten reports per page. Ambiguous deletion still requires clarification. Fallback commands:

```text
/memory feedback on
/memory feedback list 2026-10-09 1
/memory feedback show F1
/memory feedback forget F1
/memory feedback off
```

`/memory pause` stops new reports but permits recall, `/memory off` also stops automatic recall, and `/memory on` resumes the existing opt-in setting without enabling it for an unconsented owner. `clear confirm` deletes stable memories, task/daily summaries **and** feedback and resets feedback opt-in; restoring memory afterward does not re-enable capture. Explicit owner list/show commands remain available while recall is off. Binding isolation and `/new` behavior match stable memory. Already active models may have received a prior snapshot.

### Feedback-based reviews

When the owner explicitly requests a review, `wechat_manage` schedule add/update accepts `feedback: "hour"`, `"day"` or `"none"`:

- `hour`: the hour before the scheduled trigger, including midnight crossings.
- `day`: the schedule timezone's calendar day, from local midnight until the trigger, not until the delayed model start. A 22:00 review does not include later feedback. IANA offsets and DST are respected.
- `none`: no feedback access, the default for new plans. An update that omits the field preserves the existing scope and paused state; an explicit `none` removes it for future executions.

The read grant and timezone are copied to each queued execution. The gateway injects a request-local data block from stored feedback, never a scan of other tasks; ordinary unrelated tasks receive no automatic activity recall. At most 100 records / 16000 JSON characters are selected, prioritizing recent reports and displaying them chronologically, with total/omitted counts. Empty/disabled/truncated context must be stated honestly; no report is not evidence of inactivity. Summaries distinguish reported completion from plans and give suggestions without writing those suggestions back as facts. Scheduled/peer turns still cannot manage memory or teach preferences/goals. Their parent-recorded task outcomes never promote scoped feedback into general memory.

Optional plan examples (these create new plans; inspect existing reminders before adding duplicates):

```text
/cron add --feedback hour 0 * * * * | Summarize the provided hourly feedback; state gaps rather than inventing work.
/cron add --tz Asia/Shanghai --feedback day 0 22 * * * | Review completed and unfinished work in the saved feedback, then suggest 2–3 priorities for tomorrow.
```

No schedule is automatically installed or changed by enabling capture. An existing hourly reminder can invite the explicit feedback label, while a review plan separately opts into reading. Usual online/queue/context-expiry limits still apply; enabling this feature is not a promise of timely delivery while the computer sleeps. After a safe deployment, verify one non-sensitive report's real saved receipt, date lookup, a scoped review, pause/off, and deletion; local fixtures are not phone acceptance.

## Scheduled tasks

The scheduler runs inside the gateway, not system crontab, and does not change desktop Pi configuration. **Ordinary conversation is the primary interface:** “Every morning at nine, remind me to plan my day”, “Remind me in ten minutes”, “Move the water reminder to ten”, “What reminders do I have?”, or “Pause all reminders”. Pi translates an explicit request into `wechat_manage`; vague times, ambiguous targets, examples or questions about setup are not permission to guess or create work.

The tool communicates over a private inherited process pipe (no listening port), checks the currently running owner task, and commits the schedule, operation journal and confirmation together. A success receipt means **saved**, not WeChat delivery confirmed. Repeated create calls with identical parameters in the same turn deduplicate. Scheduled and peer turns cannot administer plans or memory. Mutations already confirmed remain if Pi later fails or you stop the turn; stopping is not rollback. This is model-based intent interpretation, not a semantic authorization sandbox.

Relative times use each message's gateway receipt timestamp, not a later queue-start time; the current time is also supplied. Default timezone: `Asia/Shanghai`. Single reminders use an explicit future ISO timestamp with timezone, within eight years; invalid/past dates are rejected rather than silently becoming tomorrow. Changing a plan preserves its P-number and paused state, cancels unstarted old executions, and leaves running work alone.

Commands remain available as fallbacks:

```text
/cron add 0 9 * * * | Remind me in three sentences to organize today's tasks.
/cron add --tz UTC 30 1 * * 1-5 | Review what needs attention today.
/cron at 2026-12-01T09:00:00+08:00 | Remind me to prepare for the meeting.
/cron update P1 0 10 * * * | Review today's plan at ten.
/cron update P2 at 2026-12-02T09:00:00+08:00 | Rescheduled meeting reminder.
```

Fields are **minute hour day month weekday**, timezone `Asia/Shanghai` by default. Supports numbers, stars, commas, ranges and steps, IANA timezones and DST. Restricted day/weekday use cron OR semantics. Seconds, named months/weekdays and `@daily/H/L` extensions are unsupported. Minimum interval: one minute; at most 50 schedules per binding, including paused ones; request at most 4000 characters. Text after `|` is a Pi request, not a direct shell command.

- `/cron list`, `/cron show P1`: schedules, recent results and skip reasons.
- `/cron pause P1` / `/cron pause all`: pause future triggers and cancel unstarted work, without killing running tasks.
- `/cron resume P1`: resume from the next future trigger, without catch-up.
- `/cron run P1`: run once now without changing schedule time or paused state.
- `/cron delete P1`: delete schedule and cancel queued runs, retaining history.

Due schedules are checked every second. Overlapping queued/running executions or a full queue cause the new trigger to be skipped. Recurring triggers at least 60 seconds late advance into the future, without offline catch-up. **One-time plans disable after the one due attempt**, whether queued or skipped; a skipped attempt gets a durable explanation and is never caught up later. A past single reminder cannot be resumed without setting a new future time. Completed/paused plans still count toward the 50-plan limit until deleted. Enqueue/cursor advancement share a transaction and a unique index prevents duplicate scheduling, but external effects are not guaranteed exactly once.

Each trigger uses a fresh Pi session and current configuration and can return media. Results use ordinary task numbers; quoting continues that run only. `/stop` does not pause future plans: first send `/cron pause all`, then `/stop` to stop everything. Rebinding pauses old schedules, which do not resume automatically.

## Configuration and local administration

```sh
npm run status
node src/cli.mjs service stop
node src/cli.mjs service start
node src/cli.mjs service install
node src/cli.mjs service uninstall
npm test
```

`service stop` unloads the current launchd job but retains its plist, so it starts at next login. Use `uninstall` for permanent disablement. Sleep, shutdown and network failure prevent timely execution; the gateway does not wake the computer.

| Content | Location |
|---|---|
| Development source | `orbit-tools/Gateways/wechat-gateway/` |
| Configuration | `~/.config/pi-wechat-gateway/config.json` |
| WeChat credentials, database, logs, media | `~/.local/state/pi-wechat-gateway/` |
| WeChat Pi sessions | `sessions/` under the state directory |
| Pi authentication/configuration | Reuses `~/.pi/agent/`, without copying credentials |
| launchd | `~/Library/LaunchAgents/local.pi-wechat-gateway.plist` |

Configuration:

- `piExecutable`, `cwd`: absolute paths.
- `modelSource: "pi"` (default): use Pi's merged default model/thinking on every turn, including resumed sessions. Old gateway `provider/model/thinking` do not override it.
- `modelSource: "gateway"`: use gateway `provider/model/thinking`; tools still follow Pi.
- `piAgentDir`: optional absolute path, otherwise `PI_CODING_AGENT_DIR` or `~/.pi/agent`.
- `taskTimeoutMs`: default 5400000 (90 minutes); `maxQueue`: default 20; `maxConcurrentTasks`: 1–8, default 3; `mergeWindowMs`: 0–2000, default 600.
- `ffmpegExecutable`, `ffprobeExecutable`: optional absolute paths, otherwise search Homebrew, `/usr/local/bin`, `/usr/bin` and PATH.
- `transcribeCommand`: optional argv array. First entry is an absolute executable path; include a separate `{input}` argument, replaced by the local audio path. stdout must be UTF-8 transcript text, at most 128 KiB, within 120 seconds. No shell expansion; the administrator is responsible for the adapter's network access.
- Legacy `readOnlyTools` is no longer used.

For **Astra Light** as this Gateway installation's default, merge these four fields into the existing Gateway configuration (do not replace the file):

```json
{
  "modelSource": "gateway",
  "provider": "openai",
  "model": "gpt-6-astra",
  "thinking": "low"
}
```

Pi 1.1.0 maps Astra's **Light reasoning** to `low`, not a `light` CLI value. This pins Gateway owner/follow-up/peer/scheduled turns while leaving desktop Pi's model and thinking untouched, even if desktop defaults or older sessions use `max`. It requires Astra access through Pi's existing OpenAI authentication; no key is copied here. Less reasoning is intended to favor responsiveness, not a measured latency guarantee. To resume following desktop defaults, set `modelSource` back to `pi`. `init` and the generic example continue following Pi for compatibility; neither a release nor this example silently selects a paid model for other installations.

Pi settings/extensions update naturally on the next turn. Gateway model selection, timeout, concurrency and media settings load at startup and require a safe idle restart; active turns are not hot-switched. launchd does not read `.zshrc`; configure environment-based authentication in the service environment or use Pi's secure credential mechanisms.

Pi configuration environment variables are retained while inherited session/model identity is removed. Interactive TUI tools may not work in JSON mode; the gateway never auto-approves dialogs and is not Pi TUI command forwarding. Asynchronous MCP tools may be absent from the startup snapshot; successful actual invocation is stronger evidence of availability.

**Translator compatibility:** each `PiRunner` child receives `TRANSLATOR_PI_BYPASS=1`, including ordinary owner tasks, resumed/follow-up turns, peer replies and cron executions. With a supporting Translator installed, its entire Pi extension skips registration before reading config or saved branch switches. Gateway prompts and answers are not translated or given a translation language suffix; no translation call, repair or journal can block or delay the task. This is not a fallback after a failed translation. The parent environment and shared Pi/Translator settings are not modified, and other extensions, tools, MCP, authentication and project trust remain enabled. Child subprocesses inherit this process-local environment normally.

Update **both** components: install Translator 0.6.8 or later before deploying Gateway 0.2.7 or later. Released Translator 0.6.7 and earlier ignore `TRANSLATOR_PI_BYPASS`. Updating only Translator does not make an older gateway send the marker. No user setting or global shell export is needed; `TRANSLATOR_DISABLE=1` alone is not equivalent because it only disables input translation. Do not turn off all Pi extensions to work around this conflict. Already running tasks are unchanged, and previously failed tasks are never automatically replayed.

`PI_WECHAT_CONFIG` and `PI_WECHAT_STATE_DIR` override locations. Treat all state/history as sensitive. Logs do not print bodies, tool arguments, media references or raw transport error text. History and successful caches have no automatic retention cleanup.

## Upgrades, reliability and safety

Before upgrading, confirm idle work, back up source/configuration/private state, install locked dependencies and restart. Incremental migrations retain history, task numbers, sessions and results. Existing task configuration migrates to full tools, but **completed/interrupted jobs are not rerun**. Desktop Pi settings remain unchanged.

Inbox/cursor commits are transactional and message IDs are durably deduplicated. Receiving, control, model execution, text and media delivery are independent. Queued jobs can resume after restart; started unfinished jobs are marked interrupted and reported, never automatically redone. Stale process cleanup verifies session identity before signaling a PID.

Results persist before delivery. Repeated terminal completion callbacks do not overwrite outcomes or enqueue another result/attachment set; explicit resends are separate operations. Uncertain network outcomes do not guarantee exactly-once WeChat delivery. New owner messages refresh `context_token`; expired context leaves replies pending. Invalid login (-14) waits for rescanning instead of endless relogin. Rebinding isolates old tasks/replies from the new owner.

**This is not a sandbox or a per-tool approval system.** The owner can use Pi with the macOS account's permissions; `cwd` is not confinement, and extensions/MCP are trusted code. Unauthorized high-risk operations require confirmation, but prompts cannot prevent every mistake or injection. Use a separate account/container/VM for stronger isolation. Stopping is not rollback and cannot guarantee cancellation of submitted external work or detached services.

## Tests

`npm test` uses temporary databases, synthetic images/audio/video and simulated Pi/WeChat, without model requests, real credentials or real messages. Multimedia tests require FFmpeg/FFprobe.

Coverage includes identity/binding isolation, durable queues/migrations, concurrency/FIFO/cancellation, quote ambiguity and media fingerprints, bounded collaboration, cron boundaries, Pi configuration/full-tool inheritance, UTF-8 splitting and JSONL, plus image/video/SILK conversion, upload grants/types/AES, secret/path protections, media retries/restart recovery, text delivery during slow uploads and attachment resends. Memory/control tests cover provenance, expiry/caps, bounded bilingual recall, opt-outs, forgotten-data suppression, parallel update ordering, rollback, ephemeral context, private-pipe management, idempotency, owner/background boundaries, one-time dates/restart/missed runs, updates and divider-free replies. Journal regressions add goal evidence, summary fallbacks, transactional durability, daily midnight/restart reconciliation, fresh reminder recall, privacy/feedback scope propagation, receipt epochs, dependency-aware deletion, retention and bounded context.

Coherence regressions cover same-Task bursts, courtesy-only no-model paths, explicit resends, non-suppression of meaningful/ambiguous input and media, a 15-minute window, cancellation/rebinding, transaction rollback/restart/quotes, Unicode-bounded recent replies and idempotent completion. CLI fixtures verify the Astra/`low` arguments for owner, resumed, peer and scheduled jobs.

Feedback regressions cover opt-in and consent epochs, raw-input boundaries, before-model durability, queue saturation, replay/rollback, persistent owner isolation, capacity and deletion, bounded scoped recall, timezone/DST/cutoff handling, schedule-scope updates and owner-only conversational controls. A separate short-timeout regression remains in place; semantic runner fixtures allow five seconds of startup headroom under parallel media-test load.

Layout regressions additionally cover physical newline normalization, literal backslash escapes, all control-list/help entry points, narrow table records, protected inline/fenced code, balanced multipart fences, UTF-8 byte limits, copy warnings and truncation. Synthetic SQLite/restart/retry/iLink JSON tests assert that the sent text and durable quote index agree; no real WeChat message is sent.

With Pi installed, run `npm run test:host` (`PI_EXECUTABLE` can specify the binary). It loads all three extensions and then executes the real conversation tools against a **localhost-only deterministic provider fixture**, verifying Gateway-local Light reasoning on fresh/resumed turns despite desktop `max` (without changing those settings), same-task reply context, silent repeated courtesy, durable scheduling, learned memory from quoted continuations, goals, real summary-tool proposals, durable daily records, fresh personalized-reminder context, recall into independent task sessions, memory-off behavior, request-local recall and normal process shutdown. The same fixture also exercises schedule feedback scopes, verifies scoped feedback and shared preferences coexist without leaking activity reports to unrelated tasks or saved Pi transcripts, and rejects background memory writes. Both checks use temporary agent/session directories and offline discovery; no external model, WeChat request or personal configuration is used. Missing Pi fails explicitly; ordinary offline tests do not require Pi. There is no active CI: GitHub Actions is disabled. Local release checks require FFmpeg/FFprobe; the retained checks-only workflow prepares them if Actions is re-enabled.

To check the two components together, point the host checks at a Translator build that supports the process-local bypass:

```sh
TRANSLATOR_EXTENSION=/absolute/path/to/translator/pi/index.ts npm run test:host
```

This first checks real Pi loading, then runs the conversation/schedule/memory fixture with input, output and language instruction enabled in a temporary Translator config. It asserts the existing main-request counts and absence of translation journals/cache; it never changes your installed registrations or configuration. Without `TRANSLATOR_EXTENSION`, `test:host` tests the gateway alone. Offline runner regressions verify the marker for owner/follow-up/peer/cron jobs, unchanged prompts and parent environment, including when the parent supplies `0`.

General real-model tool execution/session continuation and natural-language interpretation quality still need separate local acceptance checks. Actual desktop/mobile text layout, media display, playback, quote menus and delivery still require owner acceptance; `connected` alone proves none of these. The imported session has earlier local tool/continuation evidence, which this release does not misrepresent as a new phone test.

## Independent development, deployment and versions

- Iterate only on the long-lived `wechat-gateway` branch, committing focused improvements and updating both changelogs. Version-release PRs alone enter `main`; retain merge commits and the branch. Never bundle unpublished Translator/Tweet Card work.
- The latest released patch is **0.2.10**, following 0.2.9. It simplifies the code without a new runtime dependency or database change; publication is separate from deployment. Install Translator 0.6.8 or later first. Deployments still on 0.2.4 can upgrade directly: additive migrations preserve old data, keep feedback recording off unless previously enabled, and do not backfill task summaries from old jobs. Existing memory pause/off and receipt-time consent remain effective. The old provisional local 0.3.0 label was normalized in 0.2.2 and is not an authorized milestone. Routine next releases are patches such as 0.2.11; minor/major requires explicit user approval for the exact tool/version. Preserve database identifiers such as `full_tools_v3`: they identify durable migrations, not releases.
- Synchronize package/lock root versions, protocol metadata and bilingual changelogs. After a main merge, the publishing agent manually creates `wechat-gateway-v<version>` on the merge commit and writes the GitHub Release title and bilingual notes. Record local verification in the PR; no active CI or automatic publication, and no npm publication. See the [release rules](../../docs/releases.md).
- Do not run launchd from a branch-switching checkout. Extract tested, tagged tool source to a separate deployment directory, e.g. `~/.local/share/pi-wechat-gateway/releases/<version>/`, and run `npm ci --ignore-scripts`. Back up old source/plist, confirm no active/queued tasks or pending replies, gracefully stop, cold-back up private state, then run `node src/cli.mjs service install` from the deployment directory.
- Relocation never moves/resets configuration, owner binding, SQLite, media or sessions, nor changes global Pi settings. `config.example.json` contains placeholders; `init` generates local settings. Never overwrite existing configuration. Keep `media-out/`, history and deployment reports out of Git.
- Uninstall the service first, then optionally remove source/deployment directories. Configuration, credentials and history remain by default. Delete private data only when confirmed unnecessary; deletion is irreversible.

[English changelog](CHANGELOG.md) · [Chinese changelog](CHANGELOG.zh-CN.md). See [NOTICE](NOTICE) for protocol attribution/third-party notices and the root [MIT license](../../LICENSE). Implementation lives in `src/`, including `pi-media-extension.ts`, `outbound-media.mjs`, `media-process.mjs`, `media-types.mjs` and `silk-worker.mjs`.
