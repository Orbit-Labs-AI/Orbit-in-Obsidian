---
added: 2026-11-15
updated: 2026-11-15
---

# Orbit Tools Agent Documentation

Domain: Documentation. Type: Index.

## 1. Scope

This directory holds machine-actionable engineering specifications for agents and contributors working in **Orbit Tools**. Documents in `docs/agent/` use English only, numbered sections, stable heading anchors, and explicit requirement keywords (`MUST`, `MUST NOT`, `MAY`).

Human product guides live separately in [`../human/en-US/README.md`](../human/en-US/README.md) and [`../human/zh-CN/README.md`](../human/zh-CN/README.md). Agents MUST NOT copy text directly between `docs/agent/` and `docs/human/`.

## 2. Specifications by Product

| Product | Index | Scope |
| --- | --- | --- |
| **Orbit in Obsidian Team** | [orbit-collab/README.md](orbit-collab/README.md) | Layered architecture (`orbit-core` and `orbit-collab-core`), versioned plugin contracts, `agent.mjs` JSON bridge operations, and mandatory documentation maintenance rules. |
| **Release Infrastructure** | [../releases.md](../releases.md) | Branch isolation (`main`, `orbit-collab`, `orbit-personal`, `research-workflow`), tag validation, and `scripts/release-policy.mjs` checks. |
| **Repository Entry** | [../../AGENTS.md](../../AGENTS.md) | Workspace orientation, build and test commands, safety boundaries, and mandatory same-round documentation updates. |
