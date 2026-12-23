---
added: 2026-11-15
updated: 2026-12-23
---

# Documents of Orbit in Obsidian

English | [简体中文](README.zh-CN.md)

Every page on the Team edition, grouped by who reads it, with the question it answers. Each page exists in English and in Simplified Chinese; the link below its title leads to the other language. What Orbit is and which edition suits you stands in the [README](../README.md) of the repository. The Personal edition has its pages on the branch `orbit-personal`: its [guide](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.md) and its [design](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/docs/design.md).

## For members

| Page | What it tells you |
| --- | --- |
| [Start with Orbit in Obsidian](human/en-US/orbit-collab/index.md) | How to install Orbit, what you see on the first day, what each plugin is for |
| [Your name and your pages](human/en-US/orbit-collab/pages.md) | How Orbit knows you, who wrote a page, who is in charge, who may edit it |
| [Files and folders](human/en-US/orbit-collab/files.md) | How to find, move, archive, delete and bring back files |
| [Sync](human/en-US/orbit-collab/sync.md) | How your changes reach the others, and what to do about conflicts and files that do not sync |
| [When a new version arrives](human/en-US/orbit-collab/updates.md) | What you do when Orbit is updated, what you see meanwhile, and how you know that it worked |
| [Tasks and the Board](human/en-US/orbit-collab/tasks.md) | How to make, find and change tasks |
| [Comments and edit history](human/en-US/orbit-collab/comments.md) | How to discuss a page beside its text, and who changed it |
| [Decisions and page reviews](human/en-US/orbit-collab/decisions.md) | How to vote, and how a page is approved |
| [Notifications](human/en-US/orbit-collab/notifications.md) | What waits for you, what is new, and when a banner appears |
| [Team activity and statistics](human/en-US/orbit-collab/activity.md) | What the team did, and what the numbers mean |
| [Projects and GitHub](human/en-US/orbit-collab/projects.md) | How to read, answer and review on GitHub, and how to publish a page |
| [Cards and diagrams](human/en-US/orbit-collab/cards-and-diagrams.md) | How to show links as cards, and how to draw diagrams, heatmaps and folder maps |

## For maintainers of a team's vault

| Page | What it tells you |
| --- | --- |
| [For maintainers](human/en-US/orbit-collab/maintainers.md) | How to set up a team vault, share settings, protect files, release a plugin and sign |
| [Team files](agent/orbit-collab/contract/team-files.md) | The exact rules behind it: whose version of a team file counts, and what happens to the others |

## For agents

| Page | What it tells you |
| --- | --- |
| [Bridge reference](agent/orbit-collab/agent-bridge-reference.md) | Every request that `agent.mjs` takes, with its parameters, its answer and its refusals |
| [AGENTS.md](../AGENTS.md) | The rules for coding agents that work in this repository |

## For developers

| Page | What it tells you |
| --- | --- |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | How to report a problem and propose a change, and which page changes with what |
| [Architecture](agent/orbit-collab/architecture.md) | The packages, how the plugins reach each other, start, changes, bundles, and why it is so |
| [Development](../Obsidian/orbit-collab-core/docs/development.md) | The way from a report to a change: compatibility, structure of the code, rules and budgets, build |
| [Testing](../Obsidian/orbit-collab-core/docs/testing.md) | How to choose, write and read tests, offline and in isolated Obsidian instances |
| [Test kit](../Obsidian/orbit-testkit/README.md) | The stand-ins for Obsidian, disks, clocks, Git and GitHub, with examples |
| [UI kit](agent/orbit-collab/ui-kit.md) | The parts of the interface, and what the code that uses them has to do |
| [Platform notes](agent/orbit-collab/platform-notes.md) | How Obsidian, Electron, Git and GitHub behave, where the code relies on it |
| [Releases](releases.md) | Version numbers, changelogs, release checks, publishing, and the day on which a team gets a build |
| [Changelog](../Obsidian/orbit-collab-core/CHANGELOG.md) | What each version changed. The changelogs of the single plugins list their own version numbers |

### The contract

A contract page says what must stay true between devices, plugins and versions: the records, the rules, the errors and what a plugin offers the others. Change the page together with the code.

| Page | What it settles |
| --- | --- |
| [Store](agent/orbit-collab/contract/store.md) | Every place where Orbit keeps something, who writes it, and when it goes |
| [Journal](agent/orbit-collab/contract/journal.md) | How a change of a shared record is written, which changes count, how old ones are packed |
| [People and pages](agent/orbit-collab/contract/people-and-pages.md) | Who a member is, the properties of a page, and what the team records about a page |
| [Rights](agent/orbit-collab/contract/rights.md) | Who may do what in every plugin, and what an undo takes back |
| [Document lifecycle](agent/orbit-collab/contract/lifecycle.md) | What renaming, archiving, deleting and restoring do to a page and to what belongs to it |
| [Tasks and mentions](agent/orbit-collab/contract/tasks.md) | What counts as a task or a mention, and how a task page is written |
| [Decisions and votes](agent/orbit-collab/contract/decisions.md) | Which votes count, when a vote ends, and who breaks a tie |
| [Page reviews](agent/orbit-collab/contract/reviews.md) | The states and steps of a review, and to which page it belongs |
| [Comments](agent/orbit-collab/contract/comments.md) | How a comment follows its text, unsent drafts, and the edit history |
| [Notifications](agent/orbit-collab/contract/notifications.md) | What reaches the inbox, what raises a banner, reminders, notices and releases |
| [Team activity and statistics](agent/orbit-collab/contract/activity.md) | What is read from the Git history, and how it is counted |
| [Sync](agent/orbit-collab/contract/sync.md) | When sync commits, pulls and pushes, how it merges, and whose turn it is |
| [Team files](agent/orbit-collab/contract/team-files.md) | Trust in the maintainers, shared settings, protected files, held changes |
| [Split View](agent/orbit-collab/contract/split-view.md) | How a file gets its section, what a move does, and what Undo takes back |
| [Projects](agent/orbit-collab/contract/projects.md) | Bindings, accounts, requests to GitHub, and publishing |
| [Cards and diagrams](agent/orbit-collab/contract/cards-and-diagrams.md) | What a card asks the network, what stays on the device, heatmaps and folder maps |

What none of these pages covers yet stands in the [old contract](../Obsidian/orbit-collab-core/CONTRACT.md), in English only. Parts of it are out of date, so check them against the code.

### Packages

The README of a package says what the package does, where its code is, and how to build and test it.

- The plugins: [Orbit Identity](../Obsidian/orbit-identity/README.md), [Orbit Sync](../Obsidian/orbit-sync/README.md), [Orbit Split View](../Obsidian/split-explorer/README.md), [Orbit Board](../Obsidian/orbit-board/README.md), [Orbit Comments](../Obsidian/orbit-comments/README.md), [Orbit Decisions](../Obsidian/orbit-decisions/README.md), [Orbit Notify](../Obsidian/orbit-notify/README.md), [Orbit Projects](../Obsidian/orbit-projects/README.md), [Orbit Cards](../Obsidian/tweet-card/README.md), [Diagrams](../Obsidian/diagrams/README.md).
- Shared code: [Orbit Core](../Obsidian/orbit-core/README.md) for both editions, [Orbit Collab Core](../Obsidian/orbit-collab-core/README.md) for the Team edition.

## Pages that no longer hold

`docs/archive/` keeps them. Its README says until when each one counted and what replaced it.
