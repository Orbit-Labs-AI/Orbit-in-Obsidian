---
added: 2026-11-15
updated: 2026-11-22
origin: agent
status: review
---

# Orbit Tools Product Documentation

English | [简体中文](../zh-CN/README.md)

> [!CAUTION]
> This index was drafted by an agent from the verified Orbit Collab 0.1.0-dev.9 source code, updated for 0.1.0-dev.12, and is open for team review.

Welcome to the English product documentation for **Orbit Tools**. These guides are written for team members, workspace maintainers, and plugin users who want to understand how the suite works in daily collaboration.

Looking for Simplified Chinese? Switch to the [简体中文产品文档](../zh-CN/README.md). Looking for technical contracts or CLI schemas? Visit [Agent & Engineering Specifications](../../agent/README.md).

## Orbit in Obsidian Team Suite (`0.1.0-dev.12`)

**Orbit in Obsidian Team** turns a Git-backed Obsidian vault into a local-first team workspace where people and AI agents write, review, plan, and decide together without surrendering plain-text ownership.

| Guide | What You Will Learn |
| --- | --- |
| [Suite Overview & Quickstart](orbit-collab/index.md) | Suite positioning, first-run setup, capabilities matrix across all 10 plugins, and reading paths by role. |
| [Architecture & Trust Model](orbit-collab/architecture.md) | Three-layer architecture, standalone plugin resilience, local-first Git event logs and CRDT state, and fail-closed security boundaries. |
| [Identity & Sync Guide](orbit-collab/identity-and-sync.md) | Automatic GitHub identity resolution, folder ownership rules, three-way word/YAML/JSON merging, live editor patching, how quickly changes travel, and private note isolation. |
| [Navigation & Rich Content](orbit-collab/navigation-and-content.md) | Three-pane Human/Agent file explorer, review and log filters, Mermaid and Pele diagrams, vault heatmaps, and smart link cards. |
| [Collaboration Workflows](orbit-collab/collaboration-workflows.md) | Multi-view task boards, margin-anchored comments and Git change rails, decentralized voting, unified inbox, and calibrated activity analytics. |
| [Projects & GitHub Guide](orbit-collab/projects-and-github.md) | Connecting vault folders to GitHub repositories, zero-config multi-member identity binding, issue and pull request triage with one-step actions, and sanitized note-to-PR publishing. |

## Related Entry Points

- [Documentation Library Root](../../README.md)
- [Repository Overview](../../../README.md)
- [Release Policy and Workflow](../../releases.md)
