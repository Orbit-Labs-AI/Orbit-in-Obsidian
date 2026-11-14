---
added: 2026-11-15
origin: agent
status: review
---

# Projects & GitHub Guide

English | [简体中文](../../zh-CN/orbit-collab/projects-and-github.md) · [Agent bridge reference](../../../agent/orbit-collab/agent-bridge-reference.md) · [Architecture & contracts](../../../agent/orbit-collab/architecture-and-contracts.md)

> [!CAUTION]
> This guide was drafted by an agent from the verified Orbit Collab 0.1.0-dev.9 source code and is open for team review.

Teams draft product specs, RFCs, and release plans inside their Obsidian vault, while engineering execution happens in GitHub issues and pull requests. **Orbit Projects** (`0.1.0-dev.9`) connects those two worlds directly inside Obsidian—without turning your vault into a noisy clone of GitHub or leaking internal vault metadata into public repositories.

## Where Orbit Projects Fits in Team Work

### Bridging Vault Drafts and Engineering Repositories

Without a dedicated bridge, teams copy-paste Markdown back and forth between Obsidian notes and GitHub pull request descriptions, losing track of which draft matches which branch. **Orbit Projects** gives each product or engineering folder in your vault a live window into its corresponding GitHub repository:

- **Draft and align locally first**: Write, comment in margins, and run team votes inside the vault while ideas are still fluid.
- **Inspect engineering reality side-by-side**: Browse open issues, pull requests, review statuses, and discussion threads for the bound repository right beside your project notes.
- **Publish clean specs when ready**: Export a vetted vault note directly to a target folder and new pull request in the bound GitHub repository with automatic sanitization.

### Clear Human vs. Agent Boundaries

External GitHub repositories carry public and production consequences, so **Orbit Projects** enforces a crisp boundary between read inspection and external publishing:

- **Agents**: Can inspect repository bindings (`projects.list`), check connection and cache health (`projects.status`), and—when operated by a vault maintainer—update binding definitions (`projects.set`).
- **Human members**: Exclusively control external GitHub mutations—opening note-to-PR exports, posting GitHub issue/PR comments, and submitting pull request reviews inside the Obsidian UI.

## Binding Vault Folders to GitHub Repositories

### Right-Click Folder Menus and Binding Modal

You can open or configure a project workspace straight from the file explorer—including inside **Orbit Split View** folder rows and its 26 px horizontal folder switcher:

- **Open project workspace**: Right-click any bound folder (or any child folder inside it) and choose **Open project workspace** to jump straight into that repository's issues, pull requests, and published notes.
- **Bind GitHub repository…**: Maintainers can right-click any vault folder and choose **Bind GitHub repository…** (or **Edit repository binding…** on an already-bound folder) to configure the project ID, display name, target `owner/repo`, and optional repository docs folder (`docs`; when omitted, published pages default to `docs/human/zh-CN/` or `docs/human/en-US/` based on the note's language).

### Shared Binding Configuration in the Vault

Folder bindings live in `Tools/obsidian/projects.json` (`schema: 1`, keyed by project ID so two maintainers' edits merge key-by-key) on the shared collaboration branch:

```json
{
  "schema": 1,
  "projects": {
    "acme-app": {
      "name": "Acme App",
      "folder": "Projects/Acme App",
      "repo": "acme-org/acme-app"
    }
  }
}
```

## Zero-Config Multi-Member GitHub Connection

### Automatic Git-Identity Credential Matching

In a shared vault where `.obsidian/` settings sync across teammates, storing a single GitHub token or shared username in plugin settings would break immediately for everyone else. In `0.1.0-dev.9`, **Orbit Projects** defaults to **Auto** connection mode, resolving credentials dynamically for whichever member **Orbit Identity** detects on the current machine:

1. **OS Secret Storage**: Checks Obsidian's OS keychain entry scoped to your active member login.
2. **GitHub CLI (`gh`)**: Queries `gh auth token` specifically for your active GitHub handle (`--user <login>`), picking the exact matching account even when multiple accounts are logged into `gh`.
3. **Git Credential Helper**: Falls back to `git credential fill` using your system Git configuration within a strict 3-second timeout so credential prompts never hang Obsidian.

For most teammates who already push code with `gh` or Git on their laptop, **Orbit Projects** connects out of the box with zero manual setup.

### Per-Actor Local Isolation and Multi-Account Support

What if you share a workstation, switch Git identities, or intentionally access a client GitHub repository using a secondary work GitHub account that differs from your vault handle?

- **Per-actor local preferences**: Connection source overrides and account preferences save inside device-local storage keyed to your active member login—never polluting shared `data.json` files synced to teammates.
- **Explicit multi-account mismatch guard**: By default, if your local GitHub token authenticates as `@alice-work` while your vault Git identity is `@alice`, **Orbit Projects** pauses before sending requests so you never post under the wrong account by accident. Enabling **Allow different GitHub account** for that profile displays a clear dual badge (`TeamHub @alice · GitHub @alice-work`) in the workspace header.

### GitHub Enterprise Host Confirmation and Clear Error Diagnostics

- **Device-local API endpoint with host confirmation**: Custom GitHub Enterprise API URLs stay strictly in device-local storage (never synced via vault config) and require an explicit confirmation dialog before any token is sent to a non-default host.
- **Actionable 403 & network diagnostics**: Every GitHub REST call sends a compliant `User-Agent` header and distinguishes SAML SSO authorization requirements, fine-grained token scope gaps, secondary rate limits, and repository permission errors—without locking you into a 60-minute cooldown after a brief Wi-Fi drop.

## Triaging Issues and Reviewing Pull Requests

### Fast Filtering, Conditional ETag Caching, and Safe Rendering

Opening the **Orbit Projects** view gives you a responsive workspace built for large active repositories:

- **Conditional HTTP `ETag` caching**: Repeat refreshes send `If-None-Match` headers so unchanged issue and PR lists validate instantaneously without burning your GitHub API rate limit.
- **Pre-indexed instant search**: Filtering by title, number, label, author, or participant runs against precomputed search keys with zero typing lag.
- **Sanitized untrusted HTML**: External issue descriptions and pull request comments pass through a strict DOM allowlist that preserves code blocks, tables, and task lists while stripping scripts, inline event handlers, and unsafe URL schemes.

### Commenting and Submitting Pull Request Reviews

Inside any issue or pull request detail pane, human members can participate without leaving Obsidian:

- Post formatted Markdown replies directly to the thread.
- Inspect changed metadata, review states, and linked vault notes.
- Submit pull request review verdicts (**Comment**, **Approve**, or **Request changes**) using your verified GitHub account.

## Publishing Vault Notes as Pull Requests

### Automatic Sanitization and Provenance Tracking

When a specification or public guide inside a bound vault folder is ready to land in the code repository, open the note and run **Publish note to GitHub pull request**:

1. **Permission check**: **Orbit Projects** verifies through **Orbit Identity** that you have write permission on the source note (`editRefusal` fail-closed check).
2. **Markdown sanitization**: Vault-only YAML properties (such as internal review rounds), private folder references, and unresolved internal wikilinks are stripped or converted into clean portable Markdown automatically, and target repository paths are validated against path traversal.
3. **Branch & PR creation**: **Orbit Projects** creates or updates a dedicated branch on the bound GitHub repository, commits the sanitized file, opens the pull request, and records a content SHA-256 provenance link so you can see immediately whether the vault note has changed since its last publication.
