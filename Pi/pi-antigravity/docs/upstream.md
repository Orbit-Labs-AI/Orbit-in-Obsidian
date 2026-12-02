# Upstream Provenance and Selective Tracking

`@orbit-labs-ai/pi-antigravity` is an independent Orbit Labs fork maintained in `Orbit-Tools/Pi/pi-antigravity`. It is no longer updated wholesale from upstream, while still tracking upstream changes selectively for bug fixes and protocol compatibility.

## Fork Baseline

| Field | Value |
| --- | --- |
| Upstream package | `@estebanforge/pi-antigravity-bridge` |
| Upstream repository | `https://github.com/EstebanForge/pi-extensions` (`packages/pi-antigravity-bridge`) |
| Upstream license | MIT (attribution preserved in [../LICENSE](../LICENSE)) |
| Forked version | `1.17.2` |
| Forked commit | `28b0a52` (2026-11-30) |

## Intentional Divergences (0.0.1)

1. **Real-time mid-turn steering delivery** (`src/provider.ts`, `extensions/index.ts`):
   - Injects Pi mid-turn steering messages (text and user-attached image blocks) directly into the resolving MCP `CallToolResult` while a parked `agy` turn is still active, rather than letting the previous turn finish and splitting the reply across a post-turn redelivery.
   - Arms pending mid-turn steering for escalated tool polls (`bridge_poll_result`) and bridge-local responses (`bridge_tool_info`, `activate_skill`, `escalated-ack`), falling back losslessly to post-outcome delivery only when no mid-turn channel fires.
   - Deduplicates dead-turn `late + steer` dispatches and guards against stale `steerCursors` after `/tree`, `/fork`, or `/compact`.
2. **Orbit Labs identity and isolated state layout**:
   - Package renamed to `@orbit-labs-ai/pi-antigravity` with Orbit Labs runtime symbols, MCP server identity (`pi-antigravity`), and scoped log storage (`<configRoot>/extensions-data/orbit-labs-ai/pi-antigravity`).
   - State directory moved to `<agentDir>/pi-antigravity` with one-shot non-destructive migration and read-only fallback from legacy `<agentDir>/antigravity-bridge`.
   - Keeps provider ID `antigravity`, API `agy-bridge`, slash command `/agy`, and tool `AskAntigravity` for seamless compatibility with Pi configs and `@orbit-labs-ai/pi-metrics`.
3. **Strict quality gate and test harness**:
   - Zero `tsc --strict` errors and zero `pi-lens` errors or warnings across all source and documentation files.
   - Self-contained offline test suite (`test/steering.test.mjs`, `test/runtime.test.mjs`, `test/package.test.mjs`) and host-aware typecheck runner (`scripts/typecheck.mjs`).

## Tracking Upstream Selectively

Do **not** replace `Pi/pi-antigravity` wholesale with a newer npm release of `@estebanforge/pi-antigravity-bridge`. Instead, inspect upstream commits periodically and port only relevant changes:

```sh
# Inspect upstream commits since the fork baseline (28b0a52)
gh api "repos/EstebanForge/pi-extensions/commits?path=packages/pi-antigravity-bridge&per_page=20" \
  --jq '.[] | "\(.sha[0:7]) \(.commit.author.date[0:10]) \(.commit.message | split("\n")[0])"'
```

When porting a fix from upstream:

1. Review the upstream diff for protocol or `agy` CLI changes (ACP frames, model catalog format, compaction hooks).
2. Re-apply only the targeted fix onto `Pi/pi-antigravity`, preserving mid-turn steering delivery, Orbit Labs state paths, and `pi-lens` / strict TypeScript compliance.
3. Update the table below with the reviewed commit SHA and date, add bilingual changelog entries, and run `npm run typecheck` and `npm test`.

## Upstream Review Log

| Date | Upstream Commit | Upstream Version | Disposition |
| --- | --- | --- | --- |
| 2026-12-02 | `28b0a52` | `1.17.2` | Fork baseline for `@orbit-labs-ai/pi-antigravity@0.0.1` |
