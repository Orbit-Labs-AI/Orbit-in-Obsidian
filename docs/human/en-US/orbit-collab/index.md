---
added: 2026-11-15
updated: 2026-12-23
origin: agent
status: review
---

# Orbit in Obsidian Team Overview & Quickstart

English | [简体中文](../../zh-CN/orbit-collab/index.md) · [Agent specifications](../../../agent/orbit-collab/README.md)

> [!CAUTION]
> This guide was drafted by an agent from the verified Orbit in Obsidian Team 0.1.0-dev.20 source code and is open for team review.

**Orbit in Obsidian Team** (the 0.1.0 development builds) is a suite of ten Obsidian desktop plugins built for teams where people and AI agents share a Git-backed knowledge vault. Every note stays a plain Markdown file on your disk, every collaboration record lives in transparent Git history, and every team workflow—from inline margin comments to GitHub pull request handoffs—runs natively inside Obsidian without external SaaS lock-in. Its source, releases and installers live in the `Orbit-Labs-AI/Orbit-in-Obsidian` repository; until 2026-12-04 they were part of `Orbit-Labs-AI/Orbit-Tools`, where the releases published before then stay.

## Why Orbit in Obsidian Team Exists

Cloud wikis make real-time commenting and task tracking convenient, yet they trap your writing behind proprietary databases, lag on large repositories, and treat AI coding agents as second-class API scrapers. Plain Git + Obsidian gives you local speed and durable files, yet raw Git alone fails as soon as two teammates edit a note simultaneously, rename folders, or need structured review queues.

Orbit in Obsidian Team closes that gap without adding a central server:

- **Local-first speed with automatic Git convergence**: Notes open instantaneously from disk while **Orbit Sync** merges prose word-by-word, reconciles YAML frontmatter and JSON records structurally, and patches open editor tabs without breaking your undo stack.
- **Clear boundaries between human prose and agent state**: **Orbit Split View** separates human workspace areas from English agent documentation and memory folders, while **Orbit Identity** tracks authorship, review rounds, and path permissions.
- **Structured team workflows without database lock-in**: Tasks, comments, reviews, decisions, and per-member notification watermarks live as deterministic files under the vault's collaboration store so offline work, branch audits, and recovery snapshots work out of the box.
- **Built-in bridge from draft notes to engineering repos**: **Orbit Projects** links vault folders to GitHub repositories so teams can inspect issues and pull requests alongside design notes and publish vetted Markdown directly into clean branches.

## Quickstart in Four Steps

### 1. Verify Local Prerequisites

Orbit in Obsidian Team targets **Obsidian Desktop** (`1.5.0+`; **Diagrams** and **Orbit Split View** need `1.14.0+`) on macOS, Linux, or Windows with **Git** installed locally. Clone your team vault repository and switch to the shared collaboration branch (named `collab` in standard Orbit vaults).

### 2. Configure Your Git Identity

Before launching Obsidian, verify that your vault repository sets your GitHub username or GitHub noreply email (`<id>+<login>@users.noreply.github.com`) in `git config user.email`. **Orbit Identity** reads this local Git configuration on startup to recognize your member profile, attribute edits, and filter your personal inbox.

### 3. Enable the Suite Plugins

The one-step installer puts the ten plugins into a vault. On the release page of Orbit in Obsidian Team, download `orbit-installer-macos-linux.zip` (macOS and Linux) or `orbit-installer-windows.zip` (Windows), unpack it, and double-click **Install-Orbit.command** (macOS) or **Install-Orbit.cmd** (Windows), or run `./install.sh` (Linux). The installer lists the vaults that Obsidian knows and asks which one to use, checks every download against the release's checksums before it writes anything, keeps the plugins' settings, needs no administrator rights, and leaves the vault as it was when a step fails. On Windows, if a drive cannot resolve a vault's final path, the list shows its full folder path instead. You can still select another vault. Close Obsidian first, or let the installer wait until you do. A vault that Orbit Sync shares with a team gets its plugins through Orbit Sync, so the installer refuses it and changes nothing; only a maintainer who means to replace the team's builds there passes `--team-vault` (on Windows `-TeamVault`), and it never uninstalls from a team vault. Command-line options: `--vault`, `--version`, `--pre`, `--dry-run`, `--offline`, `--uninstall`, `--yes` and `--downgrade` (on Windows `-Vault`, `-Version`, `-Pre`, `-DryRun`, `-Offline`, `-Uninstall`, `-Yes`, `-Downgrade`); a private repository needs a GitHub token (`GITHUB_TOKEN` or `GH_TOKEN`) or a signed-in GitHub CLI. The installer adds the plugins to the vault's enabled community plugins; if community plugins are still off in this vault, turn them on in **Settings → Community plugins**.

When the ten suite plugins are installed under `.obsidian/plugins/` and enabled in Obsidian's Community Plugins panel, the workspace organizes itself automatically:

- **Left sidebar**: **Orbit Split View** arranges your top-level folders into upper reference panes, middle domain panes, and a dedicated Agent section at the bottom.
- **Status bar & right sidebar**: **Orbit Sync** displays live branch sync status, while **Orbit Notify** provides your unified To-do and Activity inbox.
- **Right sidebar and ribbon** (0.1.0-dev.19): the right sidebar holds **Orbit Notify** and **Orbit Comments** by default, added once per device, and the ribbon on the left has a bell for Notify and a speech bubble for Comments, each of which opens and focuses its tab. Obsidian's Backlinks, Outgoing links and Outline no longer come back at every start; one that you open and click once stays, and a default tab that you close stays closed. **Apply team layout** brings the defaults back.
- **Editor margin**: **Orbit Comments** adds the sticky-note discussion rail and Git change indicator alongside open Markdown pages.

On the first start, **Getting started** introduces the suite and offers a tour of these controls (see [First Start: the Getting Started Guide and the Tour](identity-and-sync.md#first-start-the-getting-started-guide-and-the-tour)).

### 4. Connect Optional GitHub Access

If your team binds vault folders to GitHub repositories with **Orbit Projects**, no token copy-pasting is required when you already sign in via the GitHub CLI (`gh auth login`) or Git credential helpers. In auto mode, **Orbit Projects** matches your active vault Git identity to the right local GitHub credential automatically.

## Suite Capabilities Matrix

All ten plugins share a unified design system and capability bus while remaining modular—disabling any optional plugin never crashes its peers.

| Plugin | Sidebar / Surface | Core Team Capability | Standalone Behavior |
| --- | --- | --- | --- |
| **Orbit Identity** | Settings, commands, background service | Resolves your GitHub login from Git config, manages team roster and folder ownership rules, the people properties (`Author`, `Owner`, `Reviewer`) and the getting started guide with its tour, archives, deletes and restores documents with what belongs to them, stores collaboration events, and serves the local agent bridge. | Core provider for team identity and shared collaboration records. |
| **Orbit Sync** | Status bar, sync popover, recovery modals | Runs background Git pull/merge/push cycles, performs 3-way word and structured merges, guards mass deletions and protected paths, and keeps `私有/` local-only. | Syncs any Git-backed Obsidian vault cleanly even without roster features. |
| **Orbit Split View** | Left three-pane file explorer | Separates fixed reference folders, scrollable 26 px domain folder icons, and Agent folders; provides review/log filters and right-click pane options. | Works in any vault with customizable pane classification rules. |
| **Orbit Board** | Dedicated board tab & sidebar views | Projects shared tasks into List, Table, Kanban Board, and Canvas Whiteboard layouts with dependencies, reminders, and personal board views; **Related to me** lists what waits for you, and the **Message board** holds the team's notices. | Degrades gracefully to an informational empty state when Identity is off. |
| **Orbit Comments** | Page buttons, editor margin, Comments sidebar & edit history | Anchors discussion threads to passages and whole structures (Mod+Shift+K), across paragraphs and rich content; lists them in the Comments sidebar; marks the version each comment was written on in the edit history; shows agents' comments with their tags. | Renders existing local state or pauses write actions when Identity is off. |
| **Orbit Decisions** | Decision center view & embedded `/投票` cards | Runs single-choice and multiple-choice team votes (with Format 2 in-place editing, decision links, and tie-breaks), quorum rules, deadlines, and audit trajectories. | Reads decision records cleanly and enforces verified voter identity on ballots. |
| **Orbit Notify** | Right sidebar inbox & full-tab analytics | Unifies mentions, assignments, reviews, and votes into an actionable To-do queue that matches the Board's panels, shows comments as cards and notices from the message board, deduplicates Git activity, and computes calibrated 6-dimension team stats. | Displays local Git statistics and notices available on disk. |
| **Orbit Projects** | Project workspace view & folder context menu | Binds vault folders to GitHub repositories, shows issues and pull requests from this device's saved lists at once and updates them in the background, offers one-step actions and review requests in **Orbit Notify**, and exports sanitized vault notes as pull requests. | Browses bound repositories with local GitHub credentials; fail-closed on shared writes. |
| **Diagrams** | Reading view & Live Preview code blocks | Themes and sizes the diagrams that Obsidian draws with Mermaid (up to 1.14) or Pele (from 1.15), adds a full view with zoom and pan, loads the renderer only when a note needs it, and renders vault-native heatmaps and folder trees. | Works standalone in any Obsidian vault with zero network access. |
| **Orbit Cards** | Reading view & Live Preview embeds | Turns X (Twitter), GitHub issue/PR/repo links, and general URLs into clean, drag-resizable preview cards cached locally. | Works standalone in any Obsidian vault. |

## Choose Your Next Guide

Depending on what you want to accomplish today, jump straight to the matching deep dive:

- **Browse every capability across Team and Personal editions in plain language**: Read [Complete Feature Catalog](features.md).
- **Understand how the pieces fit together and how your data stays safe**: Read [Architecture & Trust Model](architecture.md).
- **Set up member permissions, troubleshoot sync holds, or recover a previous version**: Read [Identity & Sync Guide](identity-and-sync.md).
- **Navigate Human vs. Agent folders, write portable diagrams, or embed rich link cards**: Read [Navigation & Rich Content](navigation-and-content.md).
- **Track tasks on boards, comment in page margins, run a team vote, or read activity stats**: Read [Collaboration Workflows](collaboration-workflows.md).
- **Bind a vault folder to GitHub, review pull requests, or publish a spec note to a repo**: Read [Projects & GitHub Guide](projects-and-github.md).
- **Automate workflows or extend plugin source code**: Switch to the [Orbit in Obsidian Team Agent Specifications](../../../agent/orbit-collab/README.md).
