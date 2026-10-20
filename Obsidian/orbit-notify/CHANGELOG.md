# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased

- Notifications now also come from Git history: when other members mention you (including `@all`), comment on text you wrote or on your pages, tasks or decisions, reply to you, edit your text or pages, assign a page to you, or close a decision with an outcome, you get a banner that names the sender. Git is only read (`rev-parse`, `cat-file`, `merge-base`, `log`, `diff`, `blame`), never written; when Git is unavailable, reminders raise banners as before.
- Bursts fold into one inbox row and one banner: 30 minutes for page updates by one person (adjustable from 5 to 240), 5 minutes for comment threads. When one person changes more than 20 pages in one batch, their edits fold into one row; mentions and assignments stay separate.
- The inbox has two sections, Activity and To do, with unread markers, **Mark read** and **Mark all read** (also a command), and it shows the permission and Git status.
- Banners and the inbox follow Identity's language (Simplified Chinese by default). A banner names the sender and the action, for example "@bob mentioned you"; titles stay off unless you turn them on.
- New settings: one switch per kind of update (mentions and assignments, comments, edits, decision results, agent pages waiting for review, agent notices) and the fold window.
- Agent sessions can ask their operator to review finished work (`notify.review`; `notify.list` reads the inbox), and agent pages that name you in `orbit_reviewers` appear in To do. A new agent page waits 2 minutes for the agent's request, so you get one banner.
- While Git activity works, mention and comment-mention reminders no longer raise a second banner. For 2 minutes after the first start for an identity, or after rewritten history, they still do, so a change in that window can raise two banners.
- "Retry pending banners" is now **Retry failed banners**, and "Open reminder inbox" is now **Open notification inbox**. The data file moves to schema 2; existing receipts are kept and the upgrade sends no banners.

- Add the Obsidian desktop adapter for pi-notify's shared native banner implementation, without centered popup or shell fallbacks.
- Deliver recipient-specific Identity reminders after local journal/Markdown refresh, including synced mentions, comments, tasks and decision actions.
- Add a right-sidebar inbox, native permission/test controls, one-hour/24-hour snooze, privacy-default banners, durable device-local deduplication and explicit failed-delivery retry.
- Keep initial backlog quiet, retain pending work across restarts, and fail closed on malformed local state, collaboration diagnostics and receipt capacity.
- Clear the previous identity's inbox immediately before asynchronous refresh; reject unexpected persisted fields and malformed reminder attribution.
- Add offline two-journal transport, persistence, permission, privacy, reminder and navigation regressions. macOS/Windows visual delivery and live two-device Git sync remain unverified.
