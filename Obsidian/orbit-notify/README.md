# Orbit Notify

English | [简体中文](README.zh-CN.md)

Native macOS/Windows notification banners and a right-sidebar notification inbox for the Orbit collaboration suite. Orbit Notify reads the vault's Git history to tell you what other members did that concerns you, and it delivers Identity's reminders and agent review requests in the same inbox. **0.0.1, Unreleased.** This is the Obsidian adapter for [pi-notify](../../Pi/pi-notify/README.md), using its shared native notification implementation, not a second Python installation or shell bridge. The [notifications design](../../docs/orbit-notifications-design.md) explains the rules, and [CONTRACT.md](../orbit-collab-core/CONTRACT.md#notifications-and-git-activity) specifies them.

## Behavior and requirements

- **Obsidian desktop 1.5.0+**, macOS or Windows, with a public Web Notification API and OS notification permission. Mobile is unsupported. Other desktop platforms are not verified.
- The vault must be the root of a Git repository with at least one commit, which Identity already requires, and Git must be available to Obsidian. When Obsidian Git's configured Git binary is `git` or `git.exe`, as a bare name or an absolute path outside the vault, Notify uses it; otherwise it runs `git`.
- Enable a matching [Orbit Identity](../orbit-identity/README.md) build first. Its API v1 supplies the current GitHub noreply recipient, the member roster and the **reminder inbox**. Update Identity, Board, Decisions and Comments together when using the new protocol. Board, Decisions and Comments open tasks, decisions and comments from the inbox.
- **Activity from Git.** When Git brings other members' commits, for example through Obsidian Git, Notify reads the new commits once and announces what concerns you, each with its sender:
  - a mention of you, or of `@all`, `@所有人` or `@everyone`, in a line someone else wrote; a decision request (`#decision` or a similar tag on that line); a page assigned to you through `orbit_assignees`;
  - a comment that mentions you, replies to you, or comments on text you wrote, on a page you author or own (`Author` or `orbit_owner`), on your task or on your decision, and a reply in a thread you joined;
  - an edit that replaces or deletes text you wrote, or that changes a page you author or own. When one person changes more than 20 pages in one batch, their edits fold into one "changed N pages, including yours" row; mentions and assignments stay separate rows;
  - a decision result, when the owner closes a decision you could vote on with an outcome.

  Your own commits never notify you. Typo fixes in a line that already mentioned you, moves, cut and paste, renames, marker-only changes and pages moved into an archive produce nothing.
- **Reminders.** Identity's reminders (assignments, missing deadlines, due soon and overdue work, document reviews, votes, drafts, expired decisions and comment mentions) appear under **To do**. While Git activity works, mention and comment-mention reminders get no banner of their own, because an activity row already announced the same event with its sender. Due and overdue reminders renew daily; completing or canceling a task removes them. No task is completed and no decision is concluded automatically.
- **Agent review requests.** An agent session can ask you to review its finished work ([Agent review requests](#agent-review-requests)), and a page that an agent writes with `origin: agent`, `status: review` and `orbit_reviewers` naming you waits under **To do** until a person removes `status: review`.
- **Banners.** Each refresh raises at most one **system banner**, titled "Orbit". It names the sender and the action, for example "Bob replied to you"; several updates read "2 new updates · Bob replied to you". Further updates from the same person on the same page within the fold window (30 minutes, adjustable) join the earlier inbox row instead of raising a new banner; comment threads fold for 5 minutes. Clicking a single-item banner opens the item; a grouped banner opens the inbox. Current identity, provider and item availability are rechecked first. macOS normally displays banners in the upper right; Windows uses its native toast area. The operating system controls placement, visibility, sound, Focus/Do Not Disturb and notification history. There is **no centered dialog fallback** and no claim of guaranteed delivery.
- **First use and catch-up.** The first activation for **each local identity** quietly records the current Git commit and existing reminders, so history never floods you; existing reminders stay visible in the inbox. Afterwards, work that arrived while Obsidian was closed is announced in one grouped banner after you reopen it. For 2 minutes after that first activation, or after the history was rewritten, mention reminders still raise banners, so a change that arrives in that window can produce two banners. Obsidian must be running; this is not a background push server.
- **Senders.** A sender is shown by alias, else by login. A commit email that is not a GitHub noreply address shows as **Someone**, and a page with `origin: agent` shows its sender as "<alias> (Agent)". The scanning device's own user is never shown as the sender of another member's change.

Git is only read, never written. Notify runs the read-only Git commands `rev-parse`, `cat-file`, `merge-base`, `log`, `diff` and `blame` in the vault repository, and never fetches, pulls, commits, checks out or writes inside `.git`. If Git is missing or fails, the inbox shows "Git activity unavailable" with the reason, the feed retries with backoff, and reminders still raise banners, mentions included. No model calls, AI inference, telemetry, online notification service, live presence or authenticated identities are introduced. Git identity remains editable attribution, not authentication. File transport is your separately configured Git/sync tool.

## Build and install

Development needs Node.js 22.19+ and this repository, including the canonical pi-notify shared source. No runtime/build packages need downloading. From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-notify/install.sh /absolute/path/to/test-vault
```

Use an authorized disposable vault for acceptance first. Disable plugins or close Obsidian before replacing files. The installer requires an existing vault and `.obsidian` folder, refuses symlinked sources/destinations and copies only **main.js, manifest.json, styles.css**. It preserves other files, does not enable plugins, modify sync settings or change notes. Replacement is a three-file copy, not an atomic transaction; retain a reviewed backup. An optional second argument selects an existing configuration folder:

```sh
bash Obsidian/orbit-notify/install.sh /absolute/path/to/test-vault .custom-obsidian
```

Manual installation uses the same three files at `<vault>/<config>/plugins/orbit-notify/`. Use stable copies, not a link into a branch-switching checkout. Enable matching Identity, then Orbit Notify in Community plugins. Run **Orbit Notify: Enable system notifications** as an explicit user action; adjust Obsidian's OS notification settings if denied. The settings page offers an explicit **Send a test banner** action. Neither installation nor a constructor success proves an actual visible banner.

The builder generates `orbit-collab-core/native-notification.js` byte-for-byte from `Pi/pi-notify/shared/notification.js` and embeds it in the plugin, together with the Git reader (`git-history.js`) and the activity classifier (`activity.js`). Do not hand-edit that mirror. The installed plugin needs neither Python nor the repository.

## Controls and defaults

The interface follows Identity's Language setting (Simplified Chinese by default); the labels below are the English ones.

| Control | Behavior |
| --- | --- |
| Bell ribbon / **Open notification inbox** | Right-sidebar inbox, not a centered popup. Its header shows your identity, whether system notifications are allowed (with **Enable system notifications** when they are not), the Git activity status, **Refresh** and, when banners failed, **Retry failed banners**. |
| **Activity** | What other members did that concerns you, newest first; 200 shown, 500 kept per identity. Each row has an unread dot, the sender, the action, the live page or record title, the time and ×count when updates folded together; an agent request adds its summary. **Open item** goes to the page line, comment, decision or task and marks the row read. **Mark read** and **Mark all read** clear the dots. |
| **To do** | Unacknowledged reminders and agent pages waiting for your review, 200 shown; acknowledge reviewed entries to see more. **Open item** / **Acknowledge** navigate to the current item / acknowledge it in Identity on this device; opening does not acknowledge. **Remind in 1 hour** / **Remind tomorrow** snooze locally for one hour / 24 hours: the entry stays visible and fires once on expiry while Obsidian runs, unless acknowledged or no longer current. |
| **Enable system notifications** | Explicit public permission request; then retries previously failed submissions. Cannot bypass an OS denial. |
| **Retry failed banners** | Retries failed submissions only; does not replay already submitted or baselined entries. |
| **Mark all activity read** | Command that clears every unread dot under Activity. |

Settings (**Settings → Orbit Notify**):

| Setting | Default | Behavior |
| --- | --- | --- |
| **System notification banners** | On | Turning banners off keeps the inbox and receipts; new items wait until banners are on again. |
| **Show titles in banners** | Off | Adds the page or record title to the banner. Titles may contain team-only information and can appear on the lock screen. With titles off, a banner shows only the sender and the action. |
| **Notify me about**: **Mentions and assignments**, **Comments**, **Edits**, **Decision results**, **Agent pages waiting for review**, **Agent notices** | All on | A kind that is switched off still reaches the inbox, without a banner. Other reminders (assignments, deadlines, document reviews, votes, drafts) have no switch. |
| **Fold window (minutes)** | 30 | 5–240. Further updates from the same person on the same page within this window join the earlier notification. Comment threads always fold for five minutes. |
| **Request system notification permission**, **Send a test banner** | — | Explicit actions. A successful test proves submission, not visible delivery. |
| Git activity status | — | Last run, the short cursor commit, and the reason when the feed is unavailable. |

Notify refreshes when the repository's HEAD changes (checked every 2 seconds), on collaboration and comment events (1-second debounce), on window focus, when the front matter of a page with `orbit_reviewers` changes, and every 60 seconds. **Refresh** also retries Git at once. These timers are not Git synchronization. Existing explicitly configured watched folders and all private/archive/hidden/symlink and local exclusions remain effective: the feed reads only pages that Identity's scope allows, and the plugin never broadens scope. New suite scopes watch safe vault Markdown by default. For a particular shared vault, all members must receive matching built plugins and shared collaboration data through their authorized transport, then enable their own plugins and Git identity locally. Never distribute another member's activation list, identity cache or notification receipts.

## Agent review requests

An agent session can ask its operator to review finished work through the local Agent bridge ([`agent.mjs`](../orbit-collab-core/README.md#local-agent-cli)), which routes every `notify.*` operation to Orbit Notify:

```json
{"operation":"notify.review","summary":"Drafted the Q4 plan; please review","paths":["Projects/Q4 plan.md"],"key":"session-63:q4-plan"}
```

`summary` (1–200 characters) is required. `paths` (existing Markdown pages inside Identity's scope), `decisions` and `tasks` (existing IDs), at most 20 each, and `key` (up to 128 characters from `A–Z`, `a–z`, `0–9`, `.`, `_`, `:` and `-`) are optional; unknown fields fail. Notify records one Activity row for the current identity, raises its banner at once and returns `{id, status}`: `submitted`, `folded` (agent notices switched off), `duplicate` (the same `key`, or the same content without a key), `disabled` (banners off), `failed` or `pending` (recorded; the next refresh delivers it). `notify.list` returns the current identity's Activity and To do rows and the feed status, without titles or summaries. Without a current Orbit identity, both fail. The exact fields are in [CONTRACT.md](../orbit-collab-core/CONTRACT.md#agent-querywrite-interface).

A page that an agent writes for a person's review carries `origin: agent`, `status: review` and `orbit_reviewers: [<login>]` in its front matter. It appears under that person's **To do** until someone removes `status: review`. When Notify first sees such a page, it waits 2 minutes: a `notify.review` for the page within that time carries the one banner, and the page reminder joins it. Without a request, the page reminder raises its banner when the 2 minutes end. A request sent later raises a second banner, because a finished task is a separate event.

## API and storage

Reacquire `app.plugins.plugins["orbit-notify"]?.api` for each operation; require `version === 1`:

```js
await api.open();
const rows = await api.query(); // current reminder rows (To do)
await api.snooze(rows[0].id, 3600000); // current ID; 1 minute–30 days
await api.refresh();
const inbox = await api.request({ operation: "notify.list" });
```

Identity provides `reminders.list`, `reminders.ack` and `reminders.open` through its request API. With Notify enabled, Identity's **Show my reminders** and its status count open this inbox. Comments open through the comment service of Orbit Comments. Acknowledgements remain in Identity's existing `<config>/plugins/orbit-identity/reminders.json`; this adapter does not duplicate them.

`<config>/plugins/orbit-notify/data.json` stores schema 2: preferences (`enabled: true`, `previews: false`, `foldMinutes: 30`, `threadFoldMinutes: 5` and one switch per kind) and, per identity, SHA-256 receipts with local timestamps, status and snooze deadline, fold times, the Git cursor (the last analyzed commit) and up to 500 inbox rows. **Keep it device-local and ignored by Git/sync.** Rows hold kinds, reason codes, logins, paths, line numbers, record IDs, commit SHAs, counts and times. No note titles, note text, comment text, quotations, raw email, credentials, prompts or model output are stored there; the only text is the summary that your own agent wrote for a review request (at most 200 characters). Upgrading from schema 1 keeps the receipts and records current reminders quietly, so the upgrade sends no banners. Reminder IDs changed once with this upgrade, so items acknowledged in Identity before it can show once more under **To do**. The shared journal/Markdown and Identity inbox retain their usual collaboration data. OS Notification Center may retain visible notices; previews can expose team-only titles on the lock screen. Uninstalling does not clear OS history or shared records.

The Git feed reads only pages that Identity's scope allows, outside archives, hidden and private folders and the Orbit store, plus new event files in `Agent/collaboration/events/`. It learns who wrote each changed line through `git blame` and never reads a skipped path.

Receipts are reserved and saved **before** native submission: a crash in between can lose a banner, but the inbox remains. Failed submissions are visible and require explicit retry, rather than repeatedly spamming a denied OS. A later asynchronous native error may occur after acceptance; check the retained inbox, not delivery receipts as proof of receipt. Snooze is per-device, not a cross-device read receipt. Corrupt settings, provider changes and collaboration diagnostics stop delivery; originals are not silently reset. Receipts that no current reminder or inbox row needs expire after 180 days. At **20,000 retained receipts across identities**, writes stop pending a reviewed migration; no automatic pruning replays old work. Resetting receipts would create a fresh baseline, not recover delivery history.

## Verification and limits

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
npm --prefix Obsidian/orbit-notify run check
npm --prefix Obsidian/orbit-notify test
npm --prefix Pi/pi-notify test
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
```

Offline checks cover recipient isolation, quiet baseline, restart/offline-arrival deduplication, batching, privacy defaults, permission/save failures, snooze, scope/conflict filters, literal/alias mentions, due-date boundaries, generated-source equality and navigation guards. A two-journal fixture transfers immutable event bytes; it is **not** a live Git/Obsidian sync test. Shared native-adapter tests simulate macOS/Windows host constructors; they do not prove OS banner appearance. The Git feed, folding, the inbox sections, page reviews and `notify.review` have no dedicated offline tests: an ad-hoc script in a throwaway repository and an isolated Obsidian 1.14.4 session exercised them on 2026-10-20 ([verification record](../../docs/orbit-upgrade-verification.md)). Visible macOS/Windows banners, Focus modes, Windows, real two-device Obsidian Git sync and performance with large journals remain unverified. No private/shared vault or paid model calls are used merely for testing.

Known limits: changes made only in merge commits, such as conflict resolutions, produce no activity. Blame cannot name who deleted a line, so a deletion of your text is attributed to the member who deleted the file, or else to the other member who last changed that page in the batch. A task that you assign to yourself still raises an assignment banner on your own device.

This unreleased plugin still needs independent release-policy registration/grouping before publication; local tests and copied files are not release approval. No registry/GitHub/npm publication or TeamHub deployment is implied by these instructions.

## Uninstall

Disable Orbit Notify, close Obsidian and remove only `<config>/plugins/orbit-notify/` (only the link for linked installations). Back up local preferences/receipts if needed. Other Orbit plugins and all task/comment/journal/history files remain. Identity's inbox/acknowledgements remain unless separately authorized for cleanup; **Show my reminders** opens Identity's own reminder list again. Removing this adapter stops system banners and Git reading but does not erase Git copies or OS notification history.

## License

[MIT](../../LICENSE) © 2026 Orbit Labs contributors. See [CHANGELOG.md](CHANGELOG.md).
