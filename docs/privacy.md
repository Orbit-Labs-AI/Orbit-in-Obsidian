# Privacy and data in Orbit in Obsidian

English | [简体中文](privacy.zh-CN.md)

Orbit keeps your notes as ordinary Markdown files inside your vault and disables network requests and external processes by default (`host.offline-default`). Nothing leaves your device until you enable a feature that requires it, such as AlphainO, link cards, Obsidian Sync, Git sync/backup, or GitHub. Default community builds exclude all usage-data code; optional `--usage` direct builds explain their opt-out switch on the first screen before anything can be sent (and no public receiver server is open).

## What is stored where

| Data | Location | Synced with vault? |
| --- | --- | --- |
| Notes and attachments | Ordinary Markdown and asset files in your vault | Only if you use a sync service |
| Shared Orbit records (tasks, comments, decisions, reviews, settings) | `Orbit/log/` inside your vault (`Orbit/README.md` explains the folder) | Yes, via Git (required for team spaces) or personal Obsidian Sync when `Sync all other types` is enabled |
| Private Orbit records | `Orbit/private/log/` inside your vault (folder separation is not encryption) | Excluded from team Git sync; synced across your own devices in a personal vault with Obsidian Sync |
| Plugin files | `<vault>/.obsidian/plugins/orbit/` (`main.js`, `manifest.json`, `styles.css`) | Only if plugin sync is turned on |
| Device-local state (device ID, sync choice, recovery records) | Obsidian WebView `localStorage` and `IndexedDB` (including `private/pages-recovery/<id>.json` before rewriting a note) | No |
| Model API keys | Obsidian `secretStorage` / operating system keychain | No |

Removing a vault folder deletes its notes and `Orbit/` records; Obsidian may keep a small amount of device-local WebView data for that vault. Remove connected model accounts first so their keys leave the keychain.

## Usage data

Orbit separates community builds from optional direct usage-data builds:

- Community build (`npm run build`, default): contains no usage-data code, no settings (`telemetry.send`, `telemetry.sent`), and no upload URL. `Obsidian/orbit/scripts/distribution.ts` checks the compiled bundle automatically and fails if any marker appears.
- Direct build (`--usage`): includes the opt-out sender for daily summaries (`Obsidian/orbit/src/modules/telemetry/`). However, the collector program (`Obsidian/orbit/server/telemetry/pulse.ts`) listens on `127.0.0.1` only and has not been opened publicly yet (status as of 2026-12-29). No usage data is sent before that server is opened.

### Exact fields in a usage-data message

When a direct `--usage` build has a live receiver, every daily summary posted to `/v1/days` follows `Obsidian/orbit/src/shared/usage.ts` (schema `v: 1`, maximum 65,536 bytes; devices retry unsent days for up to 14 days, and the server accepts days up to 15 days old):

| Field | What it holds |
| --- | --- |
| `id` | Random 128-bit identifier generated fresh per message; links nothing across days |
| `day`, `version`, `app` | UTC date, Orbit version, and Obsidian major.minor version (for example `1.16`) |
| `system`, `workspace`, `carrier` | OS class (`mac`, `windows`, `linux`, `ios`, `android`, `other`), `solo` or `team`, and sync carrier (`none`, `git`, `obsidian-sync`) |
| `notes` | Count bucket only (lower bounds `0`, `100`, `1,000`, `10,000`, `100,000`) |
| `first` | Boolean flags indicating first report this day, week, or month |
| `uses` | Operation name, actor (`person`, `agent`, `itself`), duration bucket (`<0.1s`, `<1s`, `<10s`, `>=10s`), count bucket (`0`, `1`, `2`, `6`, `21`, `101`), top 4 refusal codes, and `fresh` flag |
| `errors` | Module/operation name (or `orbit`), error class (such as `TypeError`), up to 8 `line:column` positions inside `main.js`, count bucket, and `fresh` flag |

Usage-data messages never include note text, titles, file paths, prompts, comments, or API keys.

### How to inspect or switch off usage data

In builds compiled with `--usage`, open Settings → Orbit in Obsidian → Maintenance:

- See what usage data was sent (`telemetry.sent`): shows every message sent in the last 30 days word for word, every queued message, and today's counts.
- Send usage data by itself (`telemetry.send`): switching this off stops sending immediately and clears all unsent data.

## AlphainO and model providers

AlphainO runs locally per person and sends requests only to the provider you connect, using your own API key (subscription sign-ins are not yet active in the current build; planned multi-profile support via Pi Durable and supported Pi login integrations keeps all credentials external to the vault). Keys and credentials never enter the vault, prompts, logs, or sync, and existing private conversations, context, or private attachments are never retroactively published to a team.

| Provider | Endpoint host | Key storage | Billing |
| --- | --- | --- | --- |
| Anthropic | `api.anthropic.com` | OS keychain (`secretStorage`) | Your Anthropic API account |
| OpenAI | `api.openai.com` | OS keychain (`secretStorage`) | Your OpenAI API account |
| Google | `generativelanguage.googleapis.com` | OS keychain (`secretStorage`) | Your Google API account |

Other plugins in the same vault can also read Obsidian's keychain (`secretStorage`), so Orbit does not promise that only Orbit can read stored keys.

### What reaches the provider

- Your question, plus the notes and images AlphainO reads to answer it.
- Nothing is sent until you explicitly approve the disclosure dialog (`model.disclosure`), which names the provider, host, account label, and estimated token price.
- For Google keys, the dialog notes that on the free tier Google may use submitted content to improve its products; Orbit cannot tell whether your key uses a free or paid tier.
- Changing the provider, endpoint, key, model, price, or disclosure wording asks for approval again. An agent can withdraw permission, never grant it.
- Monthly estimated cost limit: defaults to 20 USD per device (`model.month-limit`, range `0` to `10,000`, where `0` removes the limit). Orbit estimates cost from published prices; stopped requests or answers without complete usage counts remain charged at their highest estimate. Actual provider bills can differ. If Orbit has no price for a model, the monthly limit cannot enforce spending on it.
- Removing an account: open Settings → Orbit in Obsidian → Agent and remove the account. Orbit deletes the key from this device's keychain immediately; the key stays valid at the provider until you revoke it there.

> Preview caveat (package `b845c33c1`, version in `Obsidian/orbit/manifest.json`): AlphainO has not yet been tested against live provider APIs in the preview notes; test with non-sensitive text first.

## Other optional network features

- Public link cards (`web` service): only accepts HTTPS on port 443 and sends no caller headers, cookies, or credentials. Limits: 512 KiB for HTML head reads, 2 MiB for pages, 8 MiB for images, up to 6 concurrent requests (2 per host), 15 seconds total (8 seconds per connect, up to 5 redirects). On mobile devices, every fetch requires an explicit tap and uses Obsidian's `requestUrl`, which does not expose DNS results or automatic redirect hops.
- Obsidian Sync (personal vaults only): traffic is handled directly by Obsidian's own Sync service under your Obsidian account. Team spaces require Git rather than Obsidian Sync.
- Git sync/backup and GitHub (desktop only): required for team spaces and optional for personal vaults; disabled unless configured. Phones and tablets do not run Git.

## Related pages

- [Install Orbit in Obsidian](install.md) — disconnecting accounts and removing the plugin.
- [Troubleshooting](troubleshooting.md) — AlphainO consent, key, and error messages.
- [FAQ](faq.md) — quick answers about offline mode, editions, and subscriptions.
