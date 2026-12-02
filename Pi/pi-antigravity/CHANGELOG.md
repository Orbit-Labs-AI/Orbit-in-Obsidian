# Changelog

English | [简体中文](./CHANGELOG.zh-CN.md)

## 0.0.2 — 2026-12-02

### Added

- `npm run link-host-types` runs the existing host-type linker, so an editor or language server resolves the Pi SDK through `tsconfig.json`.

### Fixed

- Move three argument helpers of the ACP activity renderer (`callIdArg`, `acpFileArg`, `acpQueryArg`) out of the middle of its `switch` to module level. They had been declared after a `return` inside the `tool_start` case; behavior is unchanged, and the `tool_start` case now ends where it returns.

### Changed

- Clear the remaining lint findings without changing behavior: loops that cancel or settle entries walk a named snapshot of the collection, an unused generation counter and an unused file flag are removed, a redundant empty-list check is dropped, and the shadow tool's parameters are typed `unknown`.

## 0.0.1 — 2026-12-02

Initial Orbit Labs release of `@orbit-labs-ai/pi-antigravity`, forked from `@estebanforge/pi-antigravity-bridge@1.17.2` (commit `28b0a52`; see [docs/upstream.md](docs/upstream.md)).

### Added

- Real-time mid-turn steering delivery: injects Pi steering prompts (text and attached images) directly into resolving MCP bridge tool results while a parked `agy` turn is live, so the model pivots immediately and produces one unified final response.
- Pending mid-turn steering channel for escalated tool polls (`bridge_poll_result`) and bridge-local tool responses (`bridge_tool_info`, `activate_skill`, `escalated-ack`), with lossless post-outcome fallback for approval-only parks.
- Race-free, non-destructive one-shot migration (atomic temp copy + hard-link create) and read-only fallback from legacy `~/.pi/agent/antigravity-bridge/` to `~/.pi/agent/pi-antigravity/`, plus legacy backup discovery in `/agy patch-cleanup`.
- Orbit Labs package identity (`@orbit-labs-ai/pi-antigravity`), dynamic manifest version reporting in MCP server metadata and `/agy doctor`, updated Pi Antigravity UI titles, scoped log directory (`extensions-data/orbit-labs-ai/pi-antigravity`), portable `tsconfig.json`, bilingual documentation, upstream tracking record, strict `scripts/typecheck.mjs`, and 15 offline steering/runtime/package tests.

### Fixed

- Deduplicated dead-turn continuations that carry both stranded escalated results and trailing steered user messages.
- Cleared `steerCursors` on session compaction and dropped stale cursors after transcript shrinks (`/tree`, `/fork`, `/compact`).
- Hardened `writeJsonAtomic` with per-write random temp suffixes to prevent concurrent same-PID temp collisions, and unified `writeModelsCache` onto `writeJsonAtomic`.
- Fixed `scripts/typecheck.mjs` host resolution for packages whose `exports` omit `./package.json` (such as `typebox`).
- Resolved all strict TypeScript and `pi-lens` errors and warnings across `src/`, `extensions/`, tests, and documentation (including safe TypeBox schema cloning, atomic staged MCP config writes, typed realm branding without `Reflect.get`, dead-code cleanup, and eliminating unsafe non-null assertions, empty catch blocks, and bare `console.*` calls).
