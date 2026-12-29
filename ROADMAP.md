---
added: 2026-12-29
updated: 2026-12-29
---

# Roadmap

English | [简体中文](ROADMAP.zh-CN.md)

This roadmap lists planned outcomes for people using Orbit in Obsidian. It intentionally avoids unpromised delivery dates. Active tracking runs in [Milestone 0.1.0-dev.24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1) on GitHub.

Status snapshot from the module coverage report on 2026-12-29 (`aba504d3e`): of 65 modules, 33 have been walked in Obsidian, 10 more are in the package, 17 are built on branches, 1 is designed, and 4 have not started. Of 1,270 earlier functions, 645 are declared in the package, 577 are named by tests, 261 were tried in a walk, 35 are proposed for removal, and 590 remain open.

## Now

- Use one plugin for solo and team vaults with full migration of earlier tasks, comments, and settings ([#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)).
- Keep vaults in step through Obsidian Sync, optional Git sync, or both together with automatic live Git backup ([#25](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/25)).
- Run every feature as a pluggable module on one shared kernel, with a complete feature and term registry ([#26](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/26), [#27](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/27), [#28](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/28), [#29](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/29)).
- Finish the unified settings pages, shared component library, rich text editors, board views, dependency graph, and multi-size layout checks ([#33](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/33), [#34](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/34), [#35](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/35), [#36](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/36), [#40](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/40), [#41](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/41)).
- Verify AlphainO against real provider APIs, close the known privacy defect before the next preview package, and fix open high-priority bugs ([#42](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/42), [#47](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/47)).
- Complete public-facing documentation, contributor rules, CI checks, and release readiness ([#39](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/39), [#49](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/49)).

## Next

- Verify the unified plugin on desktop Windows first, followed by real iPhone and iPad testing ([#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)).
- Add Markdown export alongside PDF and Word export, plus split-pane file explorer, link cards, and note history ([#25](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/25), [#32](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/32)).
- Bring the AlphainO chat page, full-vault retrieval, interactive note blocks, and agent-callable module tools into the package ([#38](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/38), [#39](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/39), [#42](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/42), [#43](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/43)).
- Finish message-board and Git agent waking between two devices, multi-dimensional memory, and separate logs and state management ([#44](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/44), [#45](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/45)).
- Launch the opt-out, content-free usage reporting server for direct builds while keeping community-directory builds free of telemetry ([#46](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/46)).
- Expand composable impact-based tests and measure real startup, memory, and idle performance against the earlier release ([#30](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/30), [#31](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/31)).

## Later

- Ship newly designed workspace modules once their design drafts are reviewed ([#37](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/37)).
- Prepare a submission to the Obsidian community plugin directory after renaming the display name to meet directory policy and verifying the telemetry-free community build ([#46](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/46), [#49](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/49)).
- Support citation helpers, note templates, and richer embedded blocks once core module migration settles ([#36](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/36), [#38](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/38)).

## Not planned

- Maintaining separate Team and Personal plugin packages or separate sub-plugin installers ([#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)).
- Supporting Obsidian `1.14` or earlier, or migrating unsupported `0.0.1` legacy stores automatically ([#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)).
- Active Android development and testing for now; desktop macOS and Windows come first, followed by iPhone and iPad ([#116](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/116)).
- Letting agents cast final review verdicts or submit irreversible decisions on behalf of people ([#24](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/24)).
- Copying the architecture of the archived `0.2.0` experiment ([#48](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/48)).
