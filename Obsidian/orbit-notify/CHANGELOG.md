# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased

### Changed

- The notification inbox is redesigned. A fixed header shows **Notifications** with the unread count, the icon buttons **Mark all as read**, **Refresh** and **Notification settings**, an **Activity** / **To-do** switch with counts and one status line for banners and Git; banners appear only when something needs attention. The list scrolls on its own.
- Activity rows are grouped by day (**Today**, **Yesterday**, **Earlier**) and show the sender's avatar, a headline with the sender in bold, the text rendered as Markdown and LaTeX (clamped, with **Show more**) and one meta line with the page or topic, the time and folded updates. Clicking a row opens it and marks it read; a hover button marks it read or unread. A folded update makes its row unread again and moves it to the top.
- To-do rows show a category chip, the reason and the due date. **Remind me later** (in 1 hour or tomorrow) and **Remove from To-do** replace the row buttons **Remind in 1 hour**, **Remind tomorrow** and **Acknowledge**; clicking the row replaces **Open item**.
- Settings are grouped under System banners, Notify me about, Grouping and Git activity. **Show titles in banners** becomes **Show previews in banners** and adds a plain-text start of the text (at most 120 characters) to the title (at most 80).
- When a comment's thread cannot be shown, a task or decision comment opens its task or decision instead.

### Added

- Banner test: **Send test banner** (inbox, Settings and a new command), then **I saw it** or **I did not**. After **I did not**, the inbox shows the exact steps for macOS or Windows, a note on Focus and Do Not Disturb, **Open System Settings** and **Test again**. Obsidian can report the permission as granted while macOS still blocks it, so allow Obsidian once per device in System Settings → Notifications → Obsidian. The answer is stored on this device only, in Obsidian's local storage.
- Rows of deleted comments and decisions show **Content deleted** instead of text; failed banners show **Banner not delivered**.
- `notifications.js` exports `plainText` and `plainTitle`, and `NotificationDelivery` adds `markUnread`, `setRead` and a `preview` option; `activity.js` exports `lineKey`.

### Removed

- The text buttons on each row (**Open item**, **Mark read**, **Acknowledge**) and the identity line in the inbox header.

### Earlier unreleased changes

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
