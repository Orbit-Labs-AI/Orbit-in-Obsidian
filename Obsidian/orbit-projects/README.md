# Orbit Projects

English | [简体中文](README.zh-CN.md) · [Feature catalog](../../docs/human/en-US/orbit-collab/features.md) · [Projects & GitHub guide](../../docs/human/en-US/orbit-collab/projects-and-github.md) · [Protocol](../orbit-collab-core/CONTRACT.md) · [Changelog](CHANGELOG.md)

GitHub project workspace and sanitized Note-to-PR publisher for **Orbit in Obsidian Team** (`0.1.0-dev.20`), powered by the edition-neutral [`Obsidian/orbit-core/projects/`](../orbit-core/README.md) engine.

## Key capabilities

- **Zero-config per-actor GitHub auth**: Automatically reuses your local GitHub CLI (`gh auth login`) or Git credential helper matched to your vault GitHub login, with Device Flow, PAT, and GitHub Enterprise Server (GHES) support stored strictly in OS SecretStorage and device-local storage.
- **Smart 4-tier folder-to-repo binding**: Binds vault folders to GitHub repositories in `Tools/obsidian/projects.json` with longest-prefix nested matching (`OC-94`), one-click local workspace suggestions, and O(1) incremental vault reverse-link indexing.
- **Upgraded PR & Issue workspace (`0.1.0-dev.20`)**: Features a compact 40 px header, airy two-tier scannable rows with progressive-disclosure micro-widgets (health dot, diff micro-bar, CI status reveal), sticky PR/Issue detail view (`Conversation`, `Files Changed`, `Checks`, `Commits`), XSS-hardened GFM rendering, inline diff review threads, reactions, labels/reviewers/merge actions, and full keyboard navigation (`j`/`k`/`1`–`3`/`/`/`r`/`Esc`).
- **Sanitized Note-to-PR publishing (`OC-36 B`)**: Strips internal frontmatter, review banners, comments, and private links before opening a clean branch and PR; stores publication records in the unified `Collaboration/records/publications/` store without adding any extra Human page property. If publishing stops, the dialog shows the step and branch; technical errors go to Orbit diagnostics.

## Build and install

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-projects/install.sh "/path/to/your vault"
```

Full documentation: [Projects & GitHub Guide](../../docs/human/en-US/orbit-collab/projects-and-github.md) and [CONTRACT.md](../orbit-collab-core/CONTRACT.md).
