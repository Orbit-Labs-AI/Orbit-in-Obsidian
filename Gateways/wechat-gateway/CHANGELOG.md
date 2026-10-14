# WeChat Gateway changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## 0.2.10 — 2026-10-14

### Changed

- Simplified the gateway's internals without changing its commands, replies, schedules, memory or stored data. One helper adds missing database columns, so a fresh database gets exactly the same schema as before; every owner-facing refusal shares one error base class; the bound owner is read through one helper; and the lock check reuses the existing process probe. The memory, summary and feedback rules build their privacy word lists from one shared vocabulary (the lists themselves are unchanged), owner listings share one pagination helper, and several limits quoted in tool descriptions, help texts and messages now come from the constants that enforce them. Removed leftovers of the tool modes dropped in 0.2.2: two Pi flags the gateway stopped passing, a `taskTools()` stub, an alias of the task-number label and mode parameters that were always `full`. `/task mode` and `/task new --write` are still accepted as before.

### Fixed

- `status.json` written while the gateway is offline or stopped now says `跟随 Pi 当前配置` when Pi chooses the model, as the running status does, instead of `undefined/undefined`.
- Attachments refuse Pi session transcripts wherever the gateway keeps them. The deny list only named the default `sessions` folder, so transcripts in a state directory moved with `PI_WECHAT_STATE_DIR` could be attached. The Pi child now also receives the sessions folder the gateway actually uses, and that folder, the configured one, the default one and `~/.ssh` are checked both as given and with symbolic links resolved.

### Notes

- Routine patch release with no new runtime dependency and no database change: a fresh database gets the same schema as before, and existing databases need no migration. Install Translator 0.6.8 or later first, as for 0.2.9. Publication does not deploy, restart or modify private settings.

## 0.2.9 — 2026-10-12

### Changed

- Continue each Task as one conversation: supply its two latest reply excerpts (at most 1,200 Unicode characters each), including pending/sent state, and ask Pi to address new information rather than repeat conclusions, saved plans or closings. Queued message batches remain ordered; other Tasks and desktop sessions are not scanned.
- Document the Gateway-only Astra Light preset: `modelSource: "gateway"`, `provider: "openai"`, `model: "gpt-6-astra"`, `thinking: "low"`. This avoids inheriting desktop `max` reasoning while retaining Pi tools, extensions, MCP, trust and authentication. Existing installations and `init` still follow Pi unless explicitly configured; publication never rewrites personal settings.

### Fixed

- Quietly absorb narrowly recognized, text-only repeated thanks/farewells when the same Task's latest successful reply already acknowledges them and is sent or pending within 15 minutes. Keep the original input and quote identity, but make no extra Pi call, reply or work summary. Substantive requests, ambiguous consent, explicit repetition, questions, media, feedback, scheduled/collaboration work and failures are not suppressed. The last real result/summary remains available for recall, sharing and explicit resends.
- Make terminal completion idempotent: a repeated callback cannot replace a saved outcome, repeat memory learning or add duplicate result/attachment delivery rows. Explicit `/last` and `/task result` resends still work; uncertain network delivery is not an exactly-once guarantee.

### Notes

- Add the nullable `jobs.reply_suppressed` marker and a job-scoped outbox lookup index without changing old rows, session identities, binding, memory consent or schedules. No history import, new runtime dependency, global Pi setting change or automatic reminder creation.
- Add offline coherence, persistence, rollback, binding, bounded-context and non-suppression regressions. Real Pi localhost checks verify Light reasoning on fresh and resumed sessions despite desktop `max`, same-task reply context and existing memory/control behavior. No paid model calls or WeChat test messages; semantic reply quality, real-client presentation and latency remain owner acceptance checks.

### Upgrading from 0.2.8

- Use a tested tagged snapshot outside Git after idle checks and a private backup; retain Translator 0.6.8 or later. To use the Astra preset, change only the four Gateway model fields in the existing configuration and restart safely. Do not replace the whole configuration or edit desktop Pi defaults. No npm registry publication.

## 0.2.8 — 2026-10-11

### Added

- Unify owner-scoped preferences/projects, explicit goals, per-round task summaries and daily rollups. Add `goal.<topic>` evidence checks and reserved recall; internal `wechat_summarize_task` proposals commit with the real result, with bounded excerpt/status fallback and no extra WeChat summary message or separate summary job.
- Consolidate saved rounds by Asia/Shanghai day, retaining the latest report per T, actual outcomes and references to preference/goal updates. Minute-level maintenance finalizes past days and reconciles restarts from saved summaries only. Every scheduled run reads fresh goals/preferences, bounded relevant/recent owner-task reports and a daily brief for natural reminders without changing plans, inventing progress or ignoring fixed wording.
- Add natural-language and command inspection/deletion for preferences, goals, S-numbered task summaries and dated daily records. Bound journal retention, capacity and recall; forgetting removes known dependent summaries, including same-session derivatives, without deleting original tasks/chats.

### Changed

- Keep accepted tasks, follow-ups and collaboration requests quiet until a generated result or failure is available, then reply with the task number. Remove task-start and routine queue/merge acknowledgements without suppressing errors, explicit management confirmations or durable feedback-save receipts. Original messages remain quotable before completion, and historical receipts keep their quote identities; no stored messages are deleted or replayed.

### Notes

- Additive SQLite migrations preserve existing task/session identity and memory. Receipt-time epochs exclude old-schema jobs, disabled-period input and stale in-flight writes; pause/off and owner isolation remain effective. Scoped feedback stays separately authorized and cannot spread through task summaries, continuations or collaboration. Opt-outs skip saving; conservative secret/sensitive checks use metadata only. No history mining, new dependency, live-state change or automatic reminder creation.
- Add offline summary/goal/daily/privacy/deletion/transaction regressions and extend the real-Pi localhost fixture to execute the summary tool, save goals/daily records and verify personalized reminder context. No external model calls, WeChat test messages or claim of live phone acceptance.

### Upgrading from 0.2.7

- Deploy a tested tagged snapshot outside the branch-switching checkout, only after idle checks and a private-state backup. Publication does not restart the service or change settings, bindings, feedback consent or reminders. Translator 0.6.8 or later remains required; no npm registry publication.
- New summaries begin with eligible post-upgrade work while memory is on; old-schema jobs are not backfilled. Pause/off continues to control recording and recall. Align both root overviews and tool guides with the quiet-result and unified-memory behavior. Real client rendering and model interpretation remain separate acceptance checks.

## 0.2.7 — 2026-10-11

### Fixed

- Isolate every gateway Pi subprocess from Translator with the child-only `TRANSLATOR_PI_BYPASS=1` marker. Owner tasks, follow-ups, peer replies and scheduled work keep their original prompts and answers instead of depending on input/output translation. Other Pi extensions, tools, trust and authentication remain unchanged; desktop translation defaults and shared settings are not edited.

### Notes

- Requires Translator 0.6.8 or later, which supports `TRANSLATOR_PI_BYPASS`; released Translator 0.6.7 and earlier ignore it. Update Translator before safely deploying Gateway 0.2.7. Existing tasks are not interrupted or replayed. Add runner environment regressions and an optional real-Pi combined check via `TRANSLATOR_EXTENSION=/absolute/path/to/translator/pi/index.ts npm run test:host`, using temporary configuration and localhost fixtures only.

## 0.2.6 — 2026-10-09

### Changed

- Let all owner task conversations contribute to the same binding-scoped memory: new typed words in quoted follow-ups and attachment captions now qualify, while quote bodies, media, filenames, ASR and other tasks' output remain ineligible. Recognize more ordinary Chinese/English lasting preferences, preserve negation and reject questions/hypotheticals; no history import or separate background model request.
- Reserve bounded recall space for known name, language and communication style alongside relevant project context. Fairly expose learning sentences across coalesced messages, starting with the newest; encourage same-topic keys and natural use of preferences instead of repeated memory recitals. Keep owner controls, success-only persistence, expiry, task isolation and all Pi tools unchanged.

### Notes

- Integrate shared preferences with 0.2.5 hourly feedback without conflating their consent, persistence or recall scopes. Feedback still requires separate activation and explicitly labeled text-only reports; stored reports survive model failure, while automatic preference candidates commit only on successful completion. Upgrade alone neither enables feedback nor changes reminders.
- Add cross-task, quoted-input, caption, candidate-ordering and bounded-recall regressions. The combined real-Pi localhost fixture verifies quoted learning, independent-session recall, memory off, scoped feedback and background-write denial without external models or WeChat messages. Actual personalization quality still requires owner acceptance. No schema or runtime dependency change from 0.2.5.

## 0.2.5 — 2026-10-09

### Added

- Add separately opted-in, timestamped hourly feedback memory. The gateway saves explicitly labeled, newly typed owner reports and durable receipts before model execution, without scanning old conversations or replacing stable preferences. Reports survive model failure, persist until deletion, and support owner-only date pagination, inspection and deletion.
- Add explicit `hour`/`day` feedback read scopes to scheduled reviews, copied with the timezone into each execution. Inject only the authorized saved time window as bounded, request-local data, including missing/truncated-context counts; do not share activity logs with unrelated tasks or write generated suggestions back as facts.

### Notes

- Preserve memory pause/off/clear, binding isolation and background-write denial. Default feedback recording and new-plan recall scopes remain off; no existing reminder or live setting changes automatically. Receipt-time consent epochs prevent delayed inputs from being recorded after settings change. Replays and failures are transactional; capacity is bounded without silent eviction.
- Distinguish lack of automatic preference-learning evidence from an owner's explicit management request. Preserve all conservative preference-candidate rules; quoted reply feedback saves only the new, explicitly labeled typed comment, never the quote, ASR or attachments.
- Add offline feedback/privacy/timezone regressions and extend the real-Pi localhost fixture with scoped feedback recall and background-write rejection. Allow semantic runner fixtures more startup headroom under parallel multimedia load while retaining the dedicated short-timeout test. No new runtime dependency, external model call or real WeChat acceptance claim.

## 0.2.4 — 2026-10-09

### Changed

- Use explicit blank-separated paragraphs across status, task/plan/memory lists, help, normal replies and captions, reducing reliance on client-specific single-newline rendering. Show work/queue status first, actual connection phase and a standalone working directory; turn Markdown tables into narrow vertical records.
- Preserve fenced code indentation/blank lines and inline literals; close/reopen code fences across bounded UTF-8 messages. Keep fitting links/inline code together, warn when oversized literals must split, and put truncation notices outside code. Fix a tiny-budget Unicode split that could cut an emoji surrogate pair. Multiline copyable content should use fenced blocks; large code should use attachments.
### Notes

- Keep exact formatted text stable through persistence, retries, resends and quote lookup without rewriting old sent messages, sessions or credentials. Add offline formatting/wire regressions and bilingual client-acceptance guidance; desktop/mobile UI rendering still requires owner verification. No new dependency, model request or automatic WeChat test message.
- Update the guides for the repository's local-verification/manual-tag release process; GitHub Actions is disabled. Upgrade from a tested tag outside Git, with an idle check and private backup before restart.

## 0.2.3 — 2026-10-09

- Add owner-scoped cross-task memory with conservative, evidence-backed learning inside successful turns, relevant bounded recall, provenance, expiry, manual corrections and deletion/pause/off controls. No old-history import, external memory service or background extraction call. Forgetting blocks automatic resurrection; current requests and explicit authorization remain authoritative.
- Add natural-language schedule and memory management through a private Pi-to-gateway pipe, with parent validation, transactional confirmations and idempotent creation. Support future one-time reminders and in-place schedule updates; vague times/targets require clarification. Commands remain optional fallbacks; background/peer turns cannot manage state.
- Replace divider-heavy replies with a simple task-start receipt and lightweight numbered results. Encourage considerate, natural replies without forced intimacy or inferred emotional labels.
- Extend offline regression tests and the real-Pi host check: a localhost-only deterministic provider exercises scheduling, memory tools and ephemeral recall without external model requests or user configuration changes. Preserve bindings, existing sessions, task/plan numbers and full Pi tools; phone acceptance and real-model intent quality remain separate checks.

## 0.2.2 — 2026-10-09

- Refresh both tool/root guides for the completed feature set, add an offline real-Pi extension-loading check and prepare FFmpeg/FFprobe in CI. Preserve repository metadata and manifest-derived protocol versions; normalize the unapproved local 0.3.0 label to the next repository patch, 0.2.2, without publishing a milestone.
- Bring the completed local upgrade into the gateway branch: ordinary messages, follow-ups, collaboration and schedules use Pi's current full tool configuration. The gateway no longer imposes read/write tool filters or a global single-writer limit; Pi trust settings and explicit user authorization still apply. Legacy mode commands remain accepted but do not restrict tools. Coordinate concurrent edits to shared projects.
- Simplify normal replies to the task number, divider and body; retain titles and progress in on-demand task details.
- Receive native video, raw audio and arbitrary files. Preserve originals; extract video sample frames/audio, decode SILK/PCM and optionally transcribe through an administrator-configured argv adapter. Add the pinned silk-wasm 3.7.1 dependency; FFmpeg/FFprobe are separately installed requirements.
- Add the gateway-local `wechat_send_media` tool for native image, video, voice and file replies, with bounded private snapshots, hashes, durable ordered media delivery, upload reuse, retries and explicit failure notices. Result resends include attachments; media quotes use message IDs first and hashed CDN references only as an unambiguous fallback.
- Preserve the incremental database migration identifiers, existing sessions, job results and private-state paths. Do not replay completed/interrupted tasks. No independent speech-recognition model is bundled, and real phone media display/playback/quote acceptance still needs owner verification.

## 0.2.1 — 2026-10-09

- Enforce isolated release PRs, synchronized versions and patch-only agent releases through offline policy tests and CI; exact maintainer approval is required for minor/major milestones. Publish tool-prefixed tags and bilingual GitHub Releases only from verified merge commits on main.
- Derive iLink client version metadata from the package version; test metadata, lock consistency and the safe example configuration.
- Import the existing 0.2.0 local gateway into Orbit Tools, with source, locked dependencies, offline tests and retained third-party notices. Credentials, runtime state and machine-specific deployment reports are excluded.
- Add complete bilingual guides, safe example configuration and independent `wechat-gateway` branch maintenance. Preserve existing Chinese WeChat behavior and external state locations.

## 0.2.0 — Imported baseline

Previously deployed locally, without a repository release tag. Includes durable parallel tasks, media input, bounded collaboration, cron schedules, readable task labels, quoted follow-ups and per-turn Pi configuration synchronization. Historical deployment reports remain private; this entry does not claim new phone end-to-end verification.
