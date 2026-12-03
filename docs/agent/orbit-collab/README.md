---
added: 2026-11-15
updated: 2026-11-22
---

# Orbit in Obsidian Team Agent Specifications

Domain: Orbit in Obsidian Team. Type: Index.

## 1. Purpose

This folder defines the architecture boundaries, runtime contracts, local CLI bridge operations, and documentation synchronization rules for the **Orbit in Obsidian Team** Obsidian suite (`0.1.0-dev.12`) on the `orbit-collab` branch.

## 2. Specification Map

| Document | Type | Read When |
| --- | --- | --- |
| [architecture-and-contracts.md](architecture-and-contracts.md) | Contract | Modifying `Obsidian/orbit-core/`, `Obsidian/orbit-collab-core/`, any of the 10 suite plugins, CSS layer bundling, storage paths, security checks, or caching logic. |
| [agent-bridge-reference.md](agent-bridge-reference.md) | Reference | Calling `Obsidian/orbit-collab-core/agent.mjs`, adding or modifying an `api.request` / `agentRequest` operation, or diagnosing bridge transport errors. |
| [platform-notes.md](platform-notes.md) | Reference | Relying on a behavior of Obsidian, Electron, Chromium, Git or GitHub that no offline test can hold (Pele loading, the layout read, ribbon ids, secret ids, the file index lag, timers during sleep, hidden windows, the macOS Git shim, transfer limits, GitHub's conditional requests). |
| [documentation-maintenance.md](documentation-maintenance.md) | Procedure | Changing any feature, command, setting, UI surface, plugin API, or bridge operation (mandatory same-round update rule). |

## 3. Related Repository Contracts

- [Obsidian/orbit-collab-core/CONTRACT.md](../../../Obsidian/orbit-collab-core/CONTRACT.md): Detailed wire-format schemas, merge state machines, journal compaction rules, and historical compatibility clauses (`0.0.1` through `0.1.0-dev.12`).
- [Obsidian/orbit-collab-core/docs/development.md](../../../Obsidian/orbit-collab-core/docs/development.md): Bundler build workflow, headless test suites, and isolated end-to-end Obsidian scenarios.
- [docs/releases.md](../../releases.md): Tagging, `suite.json` version lockstep, and release policy checks.
