# Pi Antigravity

English | [简体中文](./README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Pi](https://img.shields.io/badge/host-Pi%201.5%2B-8A2BE2)](#requirements)

**Orbit Labs Antigravity provider for Pi with real-time mid-turn steering delivery, codemode/MCP tool bridging, and full `/model` picker support.**

Pi Antigravity (`@orbit-labs-ai/pi-antigravity`) registers Antigravity (`agy`) models under the `antigravity/*` provider in Pi over the official Antigravity ACP server (`agy acp`, default) or the `stream-json` CLI engine. It bridges Pi tools (including `codemode`, extension tools, and builtin MCP tools) into `agy` over an authenticated loopback MCP server and delivers Pi steering messages **mid-turn** rather than waiting for the previous prompt to finish.

> **Upstream provenance**: Forked from `@estebanforge/pi-antigravity-bridge@1.17.2` (MIT) and maintained independently in Orbit Tools. Upstream updates are tracked selectively without wholesale replacement; see [docs/upstream.md](docs/upstream.md).

## Key Improvements Over Upstream 1.17.2

- **Real-time mid-turn steering delivery**: When Pi drains a steering prompt right after a bridged tool call finishes, Pi Antigravity injects the steering text (appended at the tail so middle-truncation of large tool output preserves it) and any user-attached image blocks directly into the resolving MCP `CallToolResult`. `agy` acts on the steering instruction on its very next step and integrates everything into **one complete final answer**, instead of finishing the pre-steering response first and splitting the reply across a post-turn rerun.
- **Escalated tool & bridge-local steering**: Long-running calls that escalate past ~20s deliver pending mid-turn steers as soon as `bridge_poll_result`, `bridge_tool_info`, `activate_skill`, or an escalation ack returns. Approval-only parks that end without another bridge call fall back losslessly to post-outcome delivery.
- **Boundary & cursor hygiene**: Deduplicates dead-turn `late + steer` dispatches, clears steering cursors on compaction, and drops stale cursors after transcript shrinks (`/tree`, `/fork`, `/compact`).
- **Orbit Labs isolated state & non-destructive migration**: Stores configuration and session bindings under `~/.pi/agent/pi-antigravity/` and logs under `~/.pi/extensions-data/orbit-labs-ai/pi-antigravity/logs/`. On first load, automatically copies `config.json`, `models-cache.json`, and `sessions.json` from legacy `~/.pi/agent/antigravity-bridge/` without overwriting or deleting legacy files.
- **Strict TypeScript and `pi-lens` hardening**: Zero strict `tsc` errors and zero `pi-lens` errors or warnings across all source files and documentation.

## Requirements

- **Node.js**: `>= 22.19.0`
- **Pi**: `@earendil-works/pi-coding-agent` `>= 1.5.1` (verified on Pi `1.7.0`)
- **Antigravity CLI**: `agy` installed and authenticated (`agy --version`, verified on `1.5.21`)

## Installation

Keep the live installation outside a branch-switching git checkout (for example under `~/.local/share/orbit-tools/pi-antigravity-0.0.2`).

### Option 1: Local Versioned Snapshot (Recommended for Orbit Tools)

```sh
mkdir -p ~/.local/share/orbit-tools/pi-antigravity-0.0.2
# Copy Pi/pi-antigravity from the Orbit Tools 0.0.2 release or checkout, then:
cd ~/.local/share/orbit-tools/pi-antigravity-0.0.2
npm ci --omit=dev --ignore-scripts --legacy-peer-deps
```

Add the path to `~/.pi/agent/settings.json` under `packages` (and remove any previous `npm:@estebanforge/pi-antigravity-bridge` entry so two Antigravity providers never load simultaneously):

```json
{
  "packages": [
    "/Users/<you>/.local/share/orbit-tools/pi-antigravity-0.0.2"
  ]
}
```

### Option 2: npm Package

```sh
pi install npm:@orbit-labs-ai/pi-antigravity@0.0.2
```

Restart Pi or run `/reload`, then pick an `antigravity/*` model via `/model` or inspect health with `/agy doctor`.

## Quick Start and Commands

| Command | Purpose |
| --- | --- |
| `/agy` | Open interactive settings picker |
| `/agy doctor` | Show engine, binary version, config path, bridge stats, and warnings |
| `/agy engine acp\|stream-json` | Select backend engine (takes effect on next Pi start) |
| `/agy bridge all\|mcp\|codemode\|none` | Control which Pi tools are exposed to `agy` over loopback MCP |
| `/agy mode accept-edits\|plan` | Switch Antigravity execution mode |
| `/agy thinking low\|medium\|high\|xhigh` | Set default thinking tier for `AskAntigravity` |
| `/agy digest on\|off` | Toggle cross-provider / compaction context digest handoff |
| `/agy system-prompt on\|off` | Toggle sending Pi system prompt and `AGENTS.md` on new conversations |
| `/agy clear` | Clear stored Pi-to-Antigravity conversation bindings |

## Configuration

Runtime configuration lives at `<agentDir>/pi-antigravity/config.json` (default `~/.pi/agent/pi-antigravity/config.json`). Example:

```json
{
  "engine": "acp",
  "mode": "accept-edits",
  "handoff": "digest",
  "readOnly": false,
  "skipPermissions": true,
  "defaultModel": "gemini-4-neon",
  "defaultThinking": "xhigh",
  "askTool": true,
  "webTools": false,
  "bridgeTools": "codemode",
  "digest": true,
  "systemPrompt": true,
  "inactivityTimeoutMin": 5,
  "approvals": {
    "gateMode": "auto",
    "mode": "ask"
  },
  "acp": {
    "usageEstimate": "estimate",
    "sessionTimeoutMs": 20000,
    "sessionRetryOnTimeout": false
  }
}
```

Key environment overrides: `AGY_ENGINE`, `AGY_MODE`, `AGY_BRIDGE_TOOLS`, `AGY_HANDOFF`, `AGY_SKIP_PERMISSIONS`, `AGY_READONLY`, `AGY_DEFAULT_MODEL`, `AGY_DEFAULT_THINKING`, `AGY_DEBUG=1`, `PI_CODING_AGENT_DIR`.

## Data Locations, Network Access, and Privacy

- **State & cache**: `~/.pi/agent/pi-antigravity/{config.json,sessions.json,models-cache.json}` (mode `0600`, atomic writes).
- **Isolated ACP homes**: `~/.pi/agent/pi-antigravity/acp-homes/` (ephemeral per-session staged directories, cleaned on teardown).
- **Daily logs**: `~/.pi/extensions-data/orbit-labs-ai/pi-antigravity/logs/<YYYY-MM-DD>.ndjson` (error-only by default; secret keys and tokens are redacted; pruned after 14 days).
- **Network & model access**: Model inference runs through your locally authenticated `agy` CLI. The MCP tool bridge binds exclusively to `127.0.0.1` with a per-process random `x-bridge-token` header.
- **Failure behavior**: Fail-closed on unauthorized MCP requests, hidden/inactive Pi tools, and unapproved gated native tool calls.

## Development, Testing, and Verification

From `Pi/pi-antigravity`:

```sh
npm ci --ignore-scripts --legacy-peer-deps
npm run typecheck
npm test
npm audit --omit=dev
```

- `npm run typecheck` resolves the installed Pi SDK (via `PI_SDK_PATH` or `~/.pi/agent/install/current-version`) and runs strict TypeScript checks across `src/` and `extensions/`.
- `npm run link-host-types` links that Pi SDK and the type packages it ships into `node_modules/`, so an editor or language server resolves the host imports through `tsconfig.json`. The links are local and ignored by Git; `npm ci` removes them, so run it again afterwards.
- `npm test` runs offline unit tests covering mid-turn steering delivery (`test/steering.test.mjs`), runtime/schema/migration behavior (`test/runtime.test.mjs`), and dry-run packaging/documentation checks (`test/package.test.mjs`). No paid API calls are made by `npm test`.
- **Known limitations**: When `agy` completes a turn using only internal thinking or native tools without calling any bridged Pi tool, Pi itself keeps steering messages queued until turn end (matching standard Pi behavior for all providers). Mid-turn injection applies whenever Pi drains steering after a bridged tool round-trip.

## Uninstall and Cleanup

1. Remove the package path (or `npm:@orbit-labs-ai/pi-antigravity`) from `~/.pi/agent/settings.json` and restart Pi or run `/reload`.
2. Delete the local install directory `~/.local/share/orbit-tools/pi-antigravity-0.0.2`.
3. Optionally remove state and logs: `~/.pi/agent/pi-antigravity/` and `~/.pi/extensions-data/orbit-labs-ai/pi-antigravity/`.

## License

MIT — see [LICENSE](../../LICENSE) and [package LICENSE](LICENSE).
