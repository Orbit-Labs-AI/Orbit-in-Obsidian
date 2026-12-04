# Orbit Tools Documentation / Orbit Tools 文档库

This directory holds the product guides and engineering specifications for **Orbit Tools**, with complete bilingual coverage for **Orbit in Obsidian Team** (`0.1.0-dev.12`).
本目录存放 **Orbit Tools** 的产品指南与工程规范，完整覆盖 **Orbit in Obsidian Team**（`0.1.0-dev.12`）的中英双语产品文档与 Agent 规范。

## Product Documentation (For People) / 产品文档（面向用户与团队）

Product guides explain concepts, workflows, interface controls, and everyday collaboration without internal code noise. English and Simplified Chinese editions maintain full section-by-section parity.
产品指南面向日常使用与团队管理，按工作流讲解设计定位、界面操作与协作机制，中英文版本保持完整章节对应。

| Topic / 主题 | English (`en-US`) | 简体中文 (`zh-CN`) |
| --- | --- | --- |
| **Library Index / 文档总目录** | [English Product Docs](human/en-US/README.md) | [中文产品文档](human/zh-CN/README.md) |
| **Suite Overview & Quickstart / 套件总览与快速上手** | [Orbit in Obsidian Team Overview](human/en-US/orbit-collab/index.md) | [Orbit in Obsidian Team 套件总览](human/zh-CN/orbit-collab/index.md) |
| **Architecture & Security / 架构设计与安全模型** | [Architecture & Trust Model](human/en-US/orbit-collab/architecture.md) | [分层架构与安全信任模型](human/zh-CN/orbit-collab/architecture.md) |
| **Identity & Git Sync / 身份识别与同步引擎** | [Identity & Sync Guide](human/en-US/orbit-collab/identity-and-sync.md) | [身份归属与自动同步指南](human/zh-CN/orbit-collab/identity-and-sync.md) |
| **Navigation, Diagrams & Cards / 分栏导航、图表与卡片** | [Navigation & Rich Content](human/en-US/orbit-collab/navigation-and-content.md) | [三栏导航、图表与智能卡片](human/zh-CN/orbit-collab/navigation-and-content.md) |
| **Tasks, Comments, Votes & Activity / 看板、批注、投票与动态** | [Collaboration Workflows](human/en-US/orbit-collab/collaboration-workflows.md) | [任务看板、页边批注、决策与通知](human/zh-CN/orbit-collab/collaboration-workflows.md) |
| **Projects & GitHub Integration / 项目空间与 GitHub 联动** | [Projects & GitHub Guide](human/en-US/orbit-collab/projects-and-github.md) | [项目工作区与 GitHub 协作指南](human/zh-CN/orbit-collab/projects-and-github.md) |

## Agent & Engineering Specifications / Agent 与工程规范

Agent specifications use controlled technical English with numbered sections, stable anchors, and explicit invariants (`MUST`, `MUST NOT`, `MAY`).
Agent 与工程规范采用受控技术英文编写，提供编号章节、稳定锚点与严格的契约不变量。

- **[Agent Specifications Index](agent/README.md)**: Entry point for all repository-level engineering specs.
- **[Orbit in Obsidian Team Agent Index](agent/orbit-collab/README.md)**: Index of Orbit in Obsidian Team architecture, bridge operations, and maintenance rules:
	- [Architecture and Contracts](agent/orbit-collab/architecture-and-contracts.md): Layered module boundaries (`orbit-core` vs `orbit-collab-core`), `app.orbit` capability registry, the kit stylesheet, startup, rendering and change propagation, storage tiers, security invariants, performance guarantees and design rationale.
	- [Agent Bridge Reference](agent/orbit-collab/agent-bridge-reference.md): Complete CLI transport and JSON operation reference for `agent.mjs` (`identity.*`, `document.*`, `workspace.*`, `task.*`, `comment.*`, `review.*`, `decision.*`, `notify.*`, `sync.*`, `projects.*`, `cards.*`, `journal.*`, `maintenance.*`, `diagnostics.*`).
	- [Platform Notes](agent/orbit-collab/platform-notes.md): Facts about Obsidian, Electron, Chromium, Git and GitHub that the code depends on and no offline test can hold.
	- [Documentation Maintenance](agent/orbit-collab/documentation-maintenance.md): Mandatory synchronization rule and verification checklist requiring every code or UI change to update repository docs and member guides in the same round.

## Release & Design Records / 发布规范与历史设计记录

- [Release Policy and Workflow](releases.md): Multi-product branch topology, tag prefixes, the structure of the changelogs, release notes and the local release checks (GitHub Actions is disabled).
- [Orbit Notifications Design](orbit-notifications-design.md): Notification deduplication, Git activity classification, and system banner design record.
- [Orbit Suite Roadmap](orbit-suite-roadmap.md): Suite milestones and historical evolution notes.
- [Orbit Upgrade Verification](orbit-upgrade-verification.md): Host verification records across Obsidian desktop builds.

## Package Entry Points / 组件目录入口

- Repository overview: [English README](../README.md) · [中文 README](../README.zh-CN.md) · [AGENTS.md](../AGENTS.md)
- Shared runtime & collaboration core: [Orbit Core](../Obsidian/orbit-core/README.md) ([中文](../Obsidian/orbit-core/README.zh-CN.md)) · [Orbit Collab Core](../Obsidian/orbit-collab-core/README.md) ([中文](../Obsidian/orbit-collab-core/README.zh-CN.md)) · [CONTRACT.md](../Obsidian/orbit-collab-core/CONTRACT.md)
- Suite plugins: [Orbit Identity](../Obsidian/orbit-identity/README.md) · [Orbit Sync](../Obsidian/orbit-sync/README.md) · [Orbit Split View](../Obsidian/split-explorer/README.md) · [Orbit Board](../Obsidian/orbit-board/README.md) · [Orbit Comments](../Obsidian/orbit-comments/README.md) · [Orbit Decisions](../Obsidian/orbit-decisions/README.md) · [Orbit Notify](../Obsidian/orbit-notify/README.md) · [Orbit Projects](../Obsidian/orbit-projects/README.md) · [Diagrams](../Obsidian/diagrams/README.md) · [Orbit Cards](../Obsidian/tweet-card/README.md)
