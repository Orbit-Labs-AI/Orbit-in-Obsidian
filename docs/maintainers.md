# Orbit in Obsidian for maintainers

English | [简体中文](maintainers.zh-CN.md)

Guides for maintainers who set up, protect, and look after a shared vault, plus links to developer and governance documentation. What Orbit is and the other entry pages stand in the [README](../README.md) of the repository.

<!-- guide:start -->
## Start here

| Page | Question |
| --- | --- |
| [Set up a team space](guide/lead-start.md) | How do I make a vault for a team and get everybody in? |
| [Say who may change what](guide/lead-rules.md) | How do I protect folders and files, and what can't be prevented? |
| [Keep the team space healthy](guide/lead-care.md) | How do I update everybody, and repair what broke? |

## For maintainers

| Page | Question |
| --- | --- |
| [Set up a team space](guide/lead-start.md) | How do I make a vault for a team and get everybody in? |
| [Say who may change what](guide/lead-rules.md) | How do I protect folders and files, and what can't be prevented? |
| [Set something for everybody](guide/lead-settings.md) | How do I share settings, looks and plugins with the team, or lock them? |
| [Keep the team space healthy](guide/lead-care.md) | How do I update everybody, and repair what broke? |

## Team guide pages

### In a team space

| Page | Question |
| --- | --- |
| [Share tasks](guide/share-tasks.md) | How do I give somebody a task, and who says that it is done? |
| [Talk with the others](guide/talk.md) | How do I reach somebody, and where do I read the answer? |
| [Join a team](guide/join.md) | How do I get in, and what do the others see of me? |
| [Write in one vault](guide/together.md) | What happens when two of us change the same note, and why may I not edit this one? |
| [Decide together](guide/vote.md) | How does the team vote, and when does a vote count? |
| [Have a note approved](guide/review.md) | How does a note get its approval, and what ends it? |
| [Ask somebody else's agent](guide/others-agents.md) | How do I give work to an agent on another person's computer? |
| [See what the team did](guide/team-done.md) | What happened while I was away? |
<!-- guide:end -->

## Governance and project rules

| Page | What it tells you |
| --- | --- |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Ten-minute setup, change standards, agent attribution, and review flow |
| [Architecture](architecture.md) | Source layers, module isolation diagram, and build |
| [Checks, hooks, and CI](contributing-checks.md) | Verification commands, local hooks, CI jobs, labels, and documentation policy |
| [GOVERNANCE.md](../GOVERNANCE.md) | Roles, decision making, protected areas, becoming a maintainer, and pre-public gates |
| [MAINTAINERS.md](../MAINTAINERS.md) | Active maintainers, repository zones, and contact channels |
| [SUPPORT.md](../SUPPORT.md) | Help channels, bug reports, and platform status |
| [Releases](releases.md) | Version numbering, changelogs, release checks, and publishing |
| [AGENTS.md](../AGENTS.md) | Rules for coding agents working in this repository |
| [Module authoring guide](../Obsidian/orbit/src/kernel/README.md) | Declaring records, operations, guards, and followers on the kernel |

## Legacy multi-plugin reference

Reference pages for the legacy multi-plugin line (`orbit-collab`), retained while those folders remain in the repository.

| Page | What it tells you |
| --- | --- |
| [For maintainers](human/en-US/orbit-collab/maintainers.md) | Setting up a legacy shared vault, shared settings, protected files, releases, and signatures |
| [Team files](agent/orbit-collab/contract/team-files.md) | Whose version of a team file counts and how conflicting versions are handled |
| [Bridge reference](agent/orbit-collab/agent-bridge-reference.md) | Requests accepted by `agent.mjs`, with parameters, responses, and refusals |
| [Legacy architecture](agent/orbit-collab/architecture.md) | Multi-plugin package layout, startup, and bundling |
| [Development](../Obsidian/orbit-collab-core/docs/development.md) | Compatibility rules, budgets, and build workflow of the legacy plugins |
| [Testing](../Obsidian/orbit-collab-core/docs/testing.md) | Offline and isolated Obsidian tests for the legacy plugins |
| [Test kit](../Obsidian/orbit-testkit/README.md) | Stand-ins for Obsidian, disks, clocks, Git, and GitHub |
| [UI kit](agent/orbit-collab/ui-kit.md) | Legacy UI components and usage requirements |
| [Platform notes](agent/orbit-collab/platform-notes.md) | Observed Obsidian, Electron, Git, and GitHub behaviors |
| [Legacy changelog](../Obsidian/orbit-collab-core/CHANGELOG.md) | Version history of the legacy multi-plugin suite |

### Legacy contract pages

These pages describe the record formats and rules of the legacy multi-plugin line.

| Page | What it settles |
| --- | --- |
| [Store](agent/orbit-collab/contract/store.md) | Every storage location, writer, and retention rule |
| [Journal](agent/orbit-collab/contract/journal.md) | Record format, conflict precedence, and compaction |
| [People and pages](agent/orbit-collab/contract/people-and-pages.md) | Member identity, note properties, and recorded metadata |
| [Rights](agent/orbit-collab/contract/rights.md) | Permissions and undo boundaries |
| [Document lifecycle](agent/orbit-collab/contract/lifecycle.md) | Rename, archive, delete, and restore semantics |
| [Tasks and mentions](agent/orbit-collab/contract/tasks.md) | Task and mention formats and parsing |
| [Decisions and votes](agent/orbit-collab/contract/decisions.md) | Vote counting, closing rules, and tie-breaking |
| [Page reviews](agent/orbit-collab/contract/reviews.md) | Review states, steps, and note binding |
| [Comments](agent/orbit-collab/contract/comments.md) | Anchoring, unsent drafts, and edit history |
| [Notifications](agent/orbit-collab/contract/notifications.md) | Inbox entries, banners, reminders, notices, and releases |
| [Team activity and statistics](agent/orbit-collab/contract/activity.md) | Git history reading and activity counts |
| [Sync](agent/orbit-collab/contract/sync.md) | Commit, pull, push, merge, and turn rules |
| [Team files](agent/orbit-collab/contract/team-files.md) | Maintainer trust, shared settings, protected files, and held changes |
| [Split View](agent/orbit-collab/contract/split-view.md) | File sections, moves, and undo |
| [Projects](agent/orbit-collab/contract/projects.md) | Bindings, accounts, GitHub requests, and publishing |
| [Cards and diagrams](agent/orbit-collab/contract/cards-and-diagrams.md) | Network calls, local storage, heatmaps, and folder maps |

### Legacy plugin packages

- Plugins: [Orbit Identity](../Obsidian/orbit-identity/README.md), [Orbit Sync](../Obsidian/orbit-sync/README.md), [Orbit Split View](../Obsidian/split-explorer/README.md), [Orbit Board](../Obsidian/orbit-board/README.md), [Orbit Comments](../Obsidian/orbit-comments/README.md), [Orbit Decisions](../Obsidian/orbit-decisions/README.md), [Orbit Notify](../Obsidian/orbit-notify/README.md), [Orbit Projects](../Obsidian/orbit-projects/README.md), [Orbit Cards](../Obsidian/tweet-card/README.md), [Diagrams](../Obsidian/diagrams/README.md).
- Shared packages: [Orbit Core](../Obsidian/orbit-core/README.md) and [Orbit Collab Core](../Obsidian/orbit-collab-core/README.md).
