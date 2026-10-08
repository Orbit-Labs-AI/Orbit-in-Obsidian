# WeChat Gateway changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## 0.2.1 — 2026-10-09

- Enforce isolated release PRs, synchronized versions and patch-only agent releases through offline policy tests and CI; exact maintainer approval is required for minor/major milestones. Publish tool-prefixed tags and bilingual GitHub Releases only from verified merge commits on main.
- Derive iLink client version metadata from the package version; test metadata, lock consistency and the safe example configuration.
- Import the existing 0.2.0 local gateway into Orbit Tools, with source, locked dependencies, offline tests and retained third-party notices. Credentials, runtime state and machine-specific deployment reports are excluded.
- Add complete bilingual guides, safe example configuration and independent `wechat-gateway` branch maintenance. Preserve existing Chinese WeChat behavior and external state locations.

## 0.2.0 — Imported baseline

Previously deployed locally, without a repository release tag. Includes durable parallel tasks, media input, bounded collaboration, cron schedules, readable task labels, quoted follow-ups and per-turn Pi configuration synchronization. Historical deployment reports remain private; this entry does not claim new phone end-to-end verification.
