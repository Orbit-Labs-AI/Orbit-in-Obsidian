---
added: 2026-12-29
updated: 2026-12-29
---

# Roadmap

English | [简体中文](ROADMAP.zh-CN.md)

This roadmap lists only what is still ahead for Orbit in Obsidian. It intentionally avoids unpromised delivery dates. Active tracking runs in [Milestone 0.1.0-dev.24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1) on GitHub.

## Now

- Land the remaining built features waiting to enter the package: split-pane file explorer, link cards, note properties, Markdown export in the export window, full calendar and statistics pages, activity feed, built-in Guide reader, and clean-up and diagnostics tools ([#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24), [#25](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/25), [#32](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/32), [#40](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/40)).
- Finish remaining collaboration and safety wiring: team note archive/delete/restore path rules, editor read-only enforcement for protected and locked notes across transports, automatic in-dialog plugin switching, undecided private-folder guard hardening, and comment editing, reactions, margin threads, and side-by-side passage comparison ([#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24), [#25](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/25), [#47](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/47)).
- Verify the unified plugin on desktop Windows and Linux, complete macOS and two-device walkthroughs (live cloud-provider checks for AlphainO, shared team chats, remote agent waking, note history, and migration from earlier versions), and fix remaining high-priority defects ([#42](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/42), [#44](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/44), [#45](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/45), [#47](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/47), [#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)).
- Measure real startup, memory, and idle performance against `0.1.0-dev.23` and finish public-release checks ([#30](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/30), [#31](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/31), [#49](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/49)).

## Next

- Complete real-device testing on iPhone and iPad ([#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)).
- Add on-device local semantic search defaulting to EmbeddingGemma 2 (downloaded on first use under its license, integrity, and disk limits) alongside existing remote embeddings and reranking ([#38](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/38)).
- Support multiple local subscription and API login profiles per person via Pi Durable and supported Pi model/login integrations once provider registration and policy allow it, keeping all credentials strictly outside the vault, prompts, logs, and sync ([#38](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/38), [#42](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/42)).
- Add automated workflow rules (`flow`) and expand agent tools and multi-agent collaboration walkthroughs ([#37](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/37), [#43](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/43), [#44](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/44)).
- Launch opt-out, content-free usage reporting for direct builds while keeping community-directory builds completely free of telemetry ([#46](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/46)).

## Later

- Ship newly designed workspace modules once their design drafts are reviewed ([#37](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/37)).
- Prepare a submission to the Obsidian community plugin directory after renaming the display name (directory policy forbids "Obsidian" in a listed plugin name) and verifying the telemetry-free community build ([#46](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/46), [#49](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/49)).

## Not planned

- Maintaining separate Team and Personal plugin packages or separate sub-plugin installers ([#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)).
- Supporting Obsidian `1.14` or earlier, or migrating unsupported `0.0.1` legacy stores automatically ([#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)).
- Active Android development and testing for now; desktop macOS, Windows, and Linux come first, followed by iPhone and iPad ([#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)).
- Letting agents cast final review verdicts or submit irreversible decisions on behalf of people ([#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)).
- Copying the architecture of the archived `0.2.0` experiment ([#48](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/48)).
