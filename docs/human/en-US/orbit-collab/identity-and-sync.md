---
added: 2026-11-15
origin: agent
status: review
---

# Identity & Sync Guide

English | [简体中文](../../zh-CN/orbit-collab/identity-and-sync.md) · [Architecture & contracts](../../../agent/orbit-collab/architecture-and-contracts.md) · [Agent bridge reference](../../../agent/orbit-collab/agent-bridge-reference.md)

> [!CAUTION]
> This guide was drafted by an agent from the verified Orbit Collab 0.1.0-dev.9 source code and is open for team review.

**Orbit Identity** and **Orbit Sync** form the foundation of an Orbit Collab vault. Together they answer two questions every team faces on day one: *who is making this change, and how do everyone's edits converge safely in Git without interrupting active writing?*

## How Orbit Identity Recognizes Team Members

### Zero-Login Detection Through Git Config

Orbit Identity requires no separate account server, password prompt, or browser OAuth redirect to recognize you inside the vault. On startup, it inspects the vault repository's Git identity (`git config user.email` and `user.name`):

- **GitHub noreply recognition**: Standard GitHub noreply addresses (`<id>+<login>@users.noreply.github.com` or `<login>@users.noreply.github.com`) resolve immediately to your exact GitHub handle.
- **Roster matching**: Email addresses or usernames registered in `Collaboration/team.json` map cleanly to your member profile even on custom corporate email domains.
- **Consistent attribution across humans and agents**: Local AI agents query the same active identity before working on your behalf and record `Assisted-by` commit trailers so human writing and agent assistance stay clearly distinguished in team statistics and audit logs.

### Team Roster, Roles, and Authorship Attribution

Maintainers manage the active roster through **Orbit Identity** settings or the command palette:

- **Maintainers** can update workspace governance rules, folder access policies, team roster entries, and repository bindings.
- **Members** have full read/write access across shared domain folders, personal memory files, tasks, comments, reviews, and votes.
- **Guests** or inactive accounts retain historical attribution on past notes, comments, and ballots without holding write permissions on restricted paths.

For every Markdown note, **Orbit Identity** tracks both the original creator and subsequent contributors, normalizing YAML metadata cleanly when asked while distinguishing human-authored pages from agent-drafted pages (`origin: agent`).

## Folder Ownership and Access Rules

### Path-Prefix Ownership Policies

Large team vaults stay orderly when critical folders have clear stewards. Through `Collaboration/access.json`, maintainers and folder owners can assign path-prefix rules:

- **Built-in governance protection**: Workspace entry guides, shared templates, tooling scripts, plugin configuration, and another member's personal memory file are automatically protected from non-maintainer edits.
- **Delegated folder owners**: A product or design lead can be designated owner of a specific folder subtree, allowing them to manage sub-rules and review edits inside their area without needing full vault maintainer privileges.

### Commit-Time Access Holds Instead of Data Loss

What happens if you accidentally edit a read-only guide in Obsidian—or an external script modifies a protected file on disk? Orbit Collab never silently deletes your local work, nor does it let an unauthorized commit break the shared remote push.

Instead, **Orbit Sync** places a **commit-time access hold** on the affected path:

1. Permitted edits in your vault continue syncing to teammates normally without being blocked by the held file.
2. A clear banner appears in the sync popover listing the held file and explaining which ownership rule paused it.
3. From the hold banner, you can inspect the diff, **discard** the accidental edit to restore the clean vault version, **keep** a local copy in your private folder, or—once a maintainer grants access—**merge** it back into the next sync cycle.

## How Orbit Sync Merges Work Without Friction

### Three-Way Word, Frontmatter, and JSON Merging

Raw Git merges line-by-line, turning two harmless typo fixes in the same paragraph or two YAML tag updates into conflict markers. **Orbit Sync** replaces raw line conflicts with domain-aware three-way merging between the common Git ancestor, your local file, and incoming remote commits:

- **Word-level prose merge**: Concurrent edits to different phrases on the same Markdown line merge cleanly without inserting `<<<<<<<` conflict markers.
- **Structured YAML frontmatter merge**: Independent property updates (such as one teammate updating `status` while another adds a tag) reconcile key-by-key while preserving valid frontmatter formatting.
- **Deterministic JSON & JSONL merge**: Collaboration records and monotonic member state files merge structurally so background status updates never collide.

When two people rewrite the exact same words in incompatible ways, **Orbit Sync** records pre-merge snapshots in the recovery journal first and presents a clear conflict resolution flow rather than corrupting the note.

### Undo-Safe Live Editor Patching

Traditional Git sync plugins reload the entire file on disk when remote changes arrive—jumping your cursor, resetting scroll position, and wiping out your `Cmd+Z` / `Ctrl+Z` undo history.

When a note you currently have open receives remote updates during a background pull, **Orbit Sync** computes a minimal CodeMirror 6 transaction patch and applies it directly into the live editor buffer. Your cursor stays anchored to the sentence you are typing, your scroll viewport remains steady, and pressing Undo still reverses only *your* own typing.

## Safety Guards, Recovery Journal, and Private Files

### Cryptographic Commit and Plugin Verification

- **Commit signature verification**: When repository policy requires signed commits, **Orbit Sync** verifies GPG, SSH, and GitHub web-flow signatures during fetch cycles and flags unverified commits in diagnostics and status views.
- **Safe plugin hot-reload**: When shared plugin files update on pull, **Orbit Sync** validates bundle SHA-256 hashes before reloading plugins in place, keeping your workspace current without requiring an Obsidian restart.

### Mass-Deletion Holds and the Recovery Journal

Accidental folder drags or misfired external scripts can delete dozens of files in a split second. **Orbit Sync** protects the team with two independent safety nets:

- **Mass-deletion guard**: If a sync cycle detects bulk file deletions crossing the safety threshold, **Orbit Sync** pauses those deletions automatically and prompts you to **confirm** intentional cleanup or **restore** the missing notes in one click.
- **Bounded recovery journal**: Before applying merges, normalizations, or overwrites, **Orbit Identity** and **Orbit Sync** record content-addressed recovery receipts under `Collaboration/journal/` (automatically compacting older snapshots into cold archives so vault size stays lean). Any receipt can be inspected and restored cleanly.

### Automatic Private Folder Isolation

Every member can keep personal scratch notes, rough drafts, and private references inside the top-level `私有/` folder right inside the same vault:

- **Orbit Sync** automatically excludes `私有/` from Git staging and commits so private files stay strictly on your local machine.
- **Orbit Identity**, **Orbit Notify**, and the agent bridge refuse automated reads, searches, and link indexing inside `私有/`, ensuring personal notes never leak into shared summaries or team statistics.

## Everyday Controls and Pause Workflows

Most days you never need to touch **Orbit Sync**—the status bar indicator quietly shows when your vault is up to date, syncing, offline, or holding a file for review. When you need manual control:

- **Sync Now**: Click the status bar indicator or run **Orbit Sync: Sync now** from the command palette to pull and push immediately.
- **Pause Before Manual Git Work**: Whenever you or a local coding agent plan to run manual `git commit`, `git merge`, or branch operations in a terminal, pause automatic background sync first (via the status bar menu or `sync.pause` on the CLI bridge, defaulting to 60 minutes, up to 7 days) and resume (`sync.resume`) once your terminal work finishes.
