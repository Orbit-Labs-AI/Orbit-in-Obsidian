# Orbit in Obsidian Documentation / Orbit in Obsidian 文档库

This directory holds the product guides and the engineering specifications of **Orbit in Obsidian**: the guides for people in English and Simplified Chinese, and the specifications for agents and developers in English.
本目录存放 **Orbit in Obsidian** 的产品指南与工程规范：面向人的中英文指南，以及面向 Agent 与开发者的英文规范。

## Product Documentation (For People) / 产品文档（面向用户与团队）

Product guides explain concepts, workflows, interface controls and everyday collaboration. English and Simplified Chinese editions keep the same sections.
产品指南讲解设计定位、工作流程、界面操作与日常协作，中英文版本章节一一对应。

| Topic / 主题 | English (`en-US`) | 简体中文 (`zh-CN`) |
| --- | --- | --- |
| **Library Index / 文档总目录** | [English Product Docs](human/en-US/README.md) | [中文产品文档](human/zh-CN/README.md) |
| **Team Edition Overview & Quickstart / 团队协作版总览与快速上手** | [Overview](human/en-US/orbit-collab/index.md) | [总览](human/zh-CN/orbit-collab/index.md) |
| **Architecture & Security / 架构设计与安全模型** | [Architecture & Trust Model](human/en-US/orbit-collab/architecture.md) | [分层架构与安全信任模型](human/zh-CN/orbit-collab/architecture.md) |
| **Identity & Git Sync / 身份识别与同步引擎** | [Identity & Sync Guide](human/en-US/orbit-collab/identity-and-sync.md) | [身份归属与自动同步指南](human/zh-CN/orbit-collab/identity-and-sync.md) |
| **Navigation, Diagrams & Cards / 分栏导航、图表与卡片** | [Navigation & Rich Content](human/en-US/orbit-collab/navigation-and-content.md) | [三栏导航、图表与智能卡片](human/zh-CN/orbit-collab/navigation-and-content.md) |
| **Tasks, Comments, Votes & Activity / 看板、批注、投票与动态** | [Collaboration Workflows](human/en-US/orbit-collab/collaboration-workflows.md) | [任务看板、页边批注、决策与通知](human/zh-CN/orbit-collab/collaboration-workflows.md) |
| **Projects & GitHub Integration / 项目空间与 GitHub 联动** | [Projects & GitHub Guide](human/en-US/orbit-collab/projects-and-github.md) | [项目工作区与 GitHub 协作指南](human/zh-CN/orbit-collab/projects-and-github.md) |
| **Personal Edition / 个人效率版** | [Personal Guide](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.md) (branch `orbit-personal`) | [个人效率版指南](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.zh-CN.md)（`orbit-personal` 分支） |

## Agent & Engineering Specifications / Agent 与工程规范

Agent specifications use controlled technical English with numbered sections, stable anchors and explicit invariants (`MUST`, `MUST NOT`, `MAY`).
Agent 与工程规范采用受控技术英文编写，提供编号章节、稳定锚点与严格的契约不变量。

- **[Agent Specifications Index](agent/README.md)**: the entry point for the engineering specifications.
- **[Team Edition Agent Index](agent/orbit-collab/README.md)**: architecture, bridge operations and maintenance rules of the Team edition:
	- [Architecture and Contracts](agent/orbit-collab/architecture-and-contracts.md): module boundaries (`orbit-core` and `orbit-collab-core`), the `app.orbit` capability registry, the kit stylesheet, startup, change propagation, storage tiers, security invariants and performance guarantees.
	- [Agent Bridge Reference](agent/orbit-collab/agent-bridge-reference.md): the CLI transport and the JSON operations of `agent.mjs`.
	- [Platform Notes](agent/orbit-collab/platform-notes.md): facts about Obsidian, Electron, Chromium, Git and GitHub that the code depends on.
	- [Documentation Maintenance](agent/orbit-collab/documentation-maintenance.md): the same-round documentation rule and its checklist.
- **[Protocol](../Obsidian/orbit-collab-core/CONTRACT.md)**: records, formats, retention and the agent interface of the Team edition.

## Release & Design Records / 发布规范与设计记录

- [Release Policy and Workflow](releases.md): branches, versions, the structure of the changelogs, release notes and the local release checks (GitHub Actions is disabled).
- [Repository History](repository-history.md): where the history comes from and why its hashes and tags are unchanged.
- [Orbit Notifications Design](orbit-notifications-design.md): notification deduplication, Git activity classification and system banners.
- [Orbit Suite Roadmap](orbit-suite-roadmap.md): milestones and historical evolution notes.
- [Orbit Upgrade Verification](orbit-upgrade-verification.md): host verification records across Obsidian desktop builds.

## Package Entry Points / 组件目录入口

- Repository overview: [English README](../README.md) · [中文 README](../README.zh-CN.md) · [AGENTS.md](../AGENTS.md) · [CONTRIBUTING.md](../CONTRIBUTING.md)
- Shared foundation and Team core: [Orbit Core](../Obsidian/orbit-core/README.md) ([中文](../Obsidian/orbit-core/README.zh-CN.md)) · [Orbit Collab Core](../Obsidian/orbit-collab-core/README.md) ([中文](../Obsidian/orbit-collab-core/README.zh-CN.md))
- Team plugins: [Orbit Identity](../Obsidian/orbit-identity/README.md) · [Orbit Sync](../Obsidian/orbit-sync/README.md) · [Orbit Split View](../Obsidian/split-explorer/README.md) · [Orbit Board](../Obsidian/orbit-board/README.md) · [Orbit Comments](../Obsidian/orbit-comments/README.md) · [Orbit Decisions](../Obsidian/orbit-decisions/README.md) · [Orbit Notify](../Obsidian/orbit-notify/README.md) · [Orbit Projects](../Obsidian/orbit-projects/README.md) · [Diagrams](../Obsidian/diagrams/README.md) · [Orbit Cards](../Obsidian/tweet-card/README.md)
- Personal edition, on the `orbit-personal` branch: [Orbit in Obsidian Personal](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.md) ([中文](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.zh-CN.md))
