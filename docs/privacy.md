# Privacy and data in Orbit in Obsidian

English | [简体中文](privacy.zh-CN.md)

Orbit in Obsidian stores your notes and records locally first. Your notes remain ordinary Markdown files in the vault, and Orbit keeps its structured records in an append-only event log under `Orbit-Ob/log/` inside the vault. What leaves a device depends on which sync transport you choose, which model providers you consent to, whether the build contains the optional usage-data module, and which external programs you explicitly connect.

This page describes the behavior implemented in the code on branch `next` on 2026-12-30. Where a product decision differs from the current implementation, both are stated plainly.

## What is stored where

| Data | Where it lives | How it moves |
| --- | --- | --- |
| Notes, attachments, and note text | Ordinary Markdown files and attachments in the vault | Carried by whichever vault transport you use: none, Obsidian Sync, or Git. |
| Shared structured records (tasks, comments, decisions, reviews, settings) | Append-only event logs under `Orbit-Ob/log/` in the vault; readable derived pages `Orbit-Ob/Tasks.md` and `Orbit-Ob/README.md` | Authoritative state is the event log, not the readable task page. Synced records travel with the vault carrier. |
| Personal-workspace private files and private records | Under the private store path (`Orbit-Ob/private/` on vault disk when carried, or local device storage) via `PrivateFolder` | `PrivateFolder` reports reach `this-device` or `my-devices`. A personal vault carries private work to your other devices only when the carrier carries it and private backup inclusion allows it. |
| Private work inside a shared or team workspace | When shared sync or Obsidian Sync is the carrier, Orbit writes private paths to the local IndexedDB database `orbit:profile` on this device and shows once: "This vault is shared. Private work stays on this device only." | Never written to shared vault records or Git on that path. It stays on this device and is not sent to other members. |
| Device identity, confirmed-device keys, and local drafts | IndexedDB database `orbit:profile` (object store `local`, keys scoped by vault profile image), outside vault files | Bound to this device. Survives vault sync and Git pulls, but not clearing Obsidian's app storage or reinstalling into a fresh profile. |
| API keys and stored credentials | Obsidian Secret Storage (`app.secretStorage`) through `createObsidianSecrets` in `src/platform/services/secrets.ts` | Secret IDs are SHA-256 derived names prefixed with `orbit-`. Keys are never written into vault files or Orbit sync records by Orbit. |
| Pi subscription profiles for `@Pi` and AlphainO | Separate Pi profile directories outside the vault on a computer | Managed by Pi's own sign-in files per profile; Orbit starts Pi with the profile, and the tokens stay with Pi. |
| Model accounts metadata, consents, servers, and usage | Device-scoped collections (`auth.accounts`, plus `model.payers`, `model.consents`, `model.servers`, and `model.exchanges`) | Declared with `place: "device"`; metadata stays on this device and belongs to the person who created it on this device. Secret values stay in key storage. |

Important limits on these locations:

- IndexedDB is not a backup. Because device identity, device trust lists, and shared-vault private records live in IndexedDB (`orbit:profile`) rather than in the vault folder, copying or Git-cloning the vault folder to another machine does not copy them. Clearing Obsidian's IndexedDB/site data, using a cleaner tool, or moving to a new OS profile can remove them. After local storage is cleared, choosing your earlier name only re-links display bylines on past work; it does not restore private records, keys, or local drafts.
- Key storage scope. `app.secretStorage` belongs to Obsidian, not exclusively to Orbit. As the GitHub connection dialog states in `src/modules/forge/connection/page.ts`, secrets saved there can be read by other plugins in the same vault. If key storage is unavailable or you choose a session-only credential option where offered, session credentials stay in memory and disappear when Orbit unloads. Removing a key in Orbit deletes it from this device's key storage, not from the provider's website; revoke or delete the key at the provider too if it may be compromised.
- Do not hand-edit records. Do not edit, rename, or delete files under `Orbit-Ob/` while Orbit is running. Recognized records in legacy `Orbit/` are copied once into `Orbit-Ob/` when importing, and the originals are left in place as backups; unrelated files in `Orbit/` are not moved.

## Team Git exclusion and sharing boundaries

Team workspaces use Git on a computer for sync. Orbit applies both file-level skip rules and a strict cryptographic-history proof before writing private records in a Git team.

Folders skipped by Git sync and private sorting. Any folder named `private` (case-insensitive), `私有`, or `私人` at any depth, plus `Orbit-Ob/private/` and legacy `Orbit/private/`, is treated as private. Orbit also skips dot-prefixed hidden files and folders, Git-ignored files, files larger than 50 MB, and files converted by Git LFS or Git filters during Git sync. Trailing spaces or dots do not make a private folder public. Individual skip rules and Git exclusion do not erase copies that were already pushed earlier.

Strict proof before private writes in a Git team. Before `PrivateFolder` writes private data in a Git team without shared sync, `provePrivateFolder` in `src/platform/desktop/git/private.ts` checks both private folders with Git and returns `excluded` only if all of these hold:

1. `git check-ignore` with `--no-index` matches each private folder with a specific ignore pattern (the pattern must name `private` or the private folder path, so a blanket rule does not count);
2. `git ls-files --cached` reports neither private folder as already tracked by Git;
3. the repository is not a shallow clone (`--is-shallow-repository` must be `false`);
4. `git rev-list --all --reflog --full-history` finds no commits or reflog entries touching either private folder.

If only the ignore rules are missing, and neither the index nor the history holds anything of the two folders, Orbit adds the rules itself: a marked block in `info/exclude` of this computer's Git folder, a file that Git never commits or shares. Then it runs the same proof again. If a check still fails or returns unknown, private work in that Git team is refused with the message that nothing private was written. Keep a full clone and keep the Orbit-managed ignore rules intact.

Managed `.gitignore` block. When Git live backup or shared Obsidian-file backup is set up, Orbit writes a marked block between `# BEGIN Orbit Sync: shared Obsidian files` and `# END Orbit Sync` in `.gitignore` (backing up the previous file through the guard first). The block ignores the private roots and the bulk of `.obsidian/`, allowing only the named shared Obsidian configuration files, enabled plugin build files, the active theme, and enabled CSS snippets. Do not add an ignore rule for all of `Orbit-Ob/`: shared records need `Orbit-Ob/log/` to sync, and preflight blocks switching when `Orbit-Ob` is Git-ignored.

Automatic sorting of Git-ignored files. On a computer in a team using Git sync, the device setting `guard.private-sort` (**Sort Git-ignored files**) defaults to true. During Git sync passes it moves stray Git-ignored files into the private folder (`Orbit-Ob/private` by default, or the configured `guard.private-folder` when it is also Git-ignored) under the same relative path. Moving a shared file into a private or Git-ignored folder removes its shared copy while keeping the local file; it does not remove copies already pushed to a remote.

Private-only checks and kept versions.

- Private file reads and writes go through `privateFiles`, which refuses access to agent runs whose answer may be shared and to people who do not own the record. A mixed change touching both private and shared records is refused with code `private` and the instruction to keep private and shared changes separate.
- Private file names and local sorting reports are gated by the caller's private-read scope: an outside caller without that scope cannot enumerate private names.
- Before replacing a file or applying an incoming merge, Orbit keeps the previous version in local IndexedDB (`private/versions/`) for 30 days, capped at 512 MiB or 20,000 versions (`src/platform/host/versions.ts`). Kept versions never sync. If a new copy would exceed those limits, Orbit refuses with `full` ("There is no room for another 30-day copy. This file has not been replaced.") rather than overwriting without a local backup. Orbit does not automatically evict recent snapshots in that path to make room.
- Deleting or archiving a record hides it in current views. It does not erase earlier words from the append-only log, local kept versions, or Git history. Before connecting a team to an existing vault, Orbit warns that anyone you share the vault or its Git history with can see existing copies of private paths in the folder or its history.

What membership controls do and do not revoke. Confirming or removing a device in Orbit controls trust and agent requests, not filesystem access. Removing a member or device in Orbit stops that device from asking your agents after removal syncs, but a clone already on that machine keeps its files. To cut off future sync and reads, also remove the user's repository access on GitHub or device access in your Obsidian Sync account, and rotate shared credentials if needed. Likewise, shared team text remains in Git history even if later deleted in a view.

## AlphainO, model providers, and the disclosure gate

Before AlphainO sends text to a model provider, Orbit requires a human-granted consent record bound to that exact destination, account, model, and price.

The disclosure notice. Opening **Who receives what you ask** (dialog `model.terms`, or **Read and decide** under Agents) shows the provider, model, destination address, paying account, price per million tokens (or that the price is unknown), and your configured limits. The notice also names onward routing or plan quota where relevant, and for Google notes that on the free tier Google may use sent content to improve its products because Orbit cannot detect the key's tier.

Human-only grant, exact-match enforcement, and revocation.

- Granting consent calls `model.create-consent`, which is declared with `agent: "never"`. An agent cannot click agree for you, choose which account pays, or paste a subscription sign-in code into an API key field.
- The input carries the identifier `notice` of the disclosure text you read. If the destination, account, key, model, or price changes after that notice was read, `model.create-consent` refuses with `changed` and asks you to read it again, showing what you read last time.
- Consent rows live in `model.consents` with `place: "device"` and are matched to this device and person (or a linked device identity belonging to you) by `belongsTo` in `src/shared/model/profiles.ts`. Consent is per purpose or work type (`work`, for example answering or searching) and per account and model.
- You or an agent can withdraw consent with `model.delete-consent` (**Stop sending**) for one purpose or all uses of an account. Revoking stops new sends immediately, and live listeners in `src/platform/services/access.ts` abort or close in-progress network requests when the consent row changes or is removed.

What is allowed onto the network.

- Checking a model server (`model.check-server`) can only issue a `GET` request to the server's `/models` path with no request body. It lists models so you can choose one, sends no note text, and grants no permission to send prompts.
- Actual model traffic must pass both the consent check and `model.reserve-request`, and `DeviceAccess` in `src/platform/services/access.ts` allows requests only through Orbit's model worker routes to the consented server origin with only permitted headers. Every built-in provider route in `src/shared/model/routes.ts` parses and validates the outgoing request body with `route.read` (exposed through `outgoing`) before it can leave:
  - OpenAI-compatible Responses and chat requests must have `store` set to false where the field exists, use streaming as declared, and contain only allowed message, tool, and reasoning fields.
  - Inline images are accepted only as `data:` URLs or base64 image data. External image URLs, `file_id`, `file_url`, and remote document references are rejected by the route validator (returning `null`), so Orbit refuses to send them.
  - If a model cannot enforce your **Maximum tokens per answer** cap (`model.longest-answer`, default 16,000 tokens; `0` lets the model decide) by rewriting the outgoing body through `route.cut`, nothing is sent.

Spending limit and cost records. Before a request leaves, `model.reserve-request` reserves its highest estimated cost using published prices. The device setting `model.month-limit` defaults to 20 estimated US dollars per month (`0` means no limit). A request that could push the month's estimate past the limit is refused with `month-limit` before sending. Interrupted requests or responses missing complete usage counts stay reserved at their maximum estimate. Requests to a model server of your own are not stopped by this limit. Unknown prices are omitted from the dollar sum rather than guessed. These figures are local estimates, not your provider's invoice; view them with `model.list-usage`.

Accounts and subscriptions. AlphainO's direct accounts (`auth.accounts`) accept only method `api-key`. Keys are checked by asking the provider's model list (Anthropic adds the browser access header on mobile). Built-in direct routes cover Anthropic, Google, OpenAI, DeepSeek, Moonshot AI, MiniMax, xAI, OpenRouter, Groq, and Mistral, plus OpenAI-compatible servers of your own. On a computer you can also connect an external Pi installation (tested with Pi 1.12) that is signed in to a ChatGPT (Codex), GitHub Copilot, or Google AI Ultra subscription. `@Pi` answers through it, and so does AlphainO for your own questions on this computer once you choose one of its models. The profiles live outside the vault, the sign-in stays with Pi, and nothing falls back to an API key if Pi is signed out.

Search embeddings and ranking. Local semantic search on a computer downloads EmbeddingGemma 2 only after you review the Apache 2.0 licence and file size and accept the download, reserving an extra 512 MiB of free disk space and refusing a cache path inside your vault or behind a symlink. Where the computer has no llama.cpp, Orbit downloads the official build llama.cpp b13805 (MIT) with the model, checks its SHA-256 and keeps it outside the vault; the build never updates itself, and on a system without a build the local model cannot run. Semantic search and ranking models can alternatively use a Google API account or a server of your own; each use has its own consent, and changing the model or paying account withdraws pending permission. On phones and tablets, Orbit searches words, names, and pinyin rather than loading vector models.

MCP, command line, and agent tools. External agents do not get raw database access. Inside AlphainO and over MCP, Orbit exposes three tools — `help`, `read`, and `change` — which route to declared operations and enforce the same permission levels (`agent: "may"`, `agent: "asks"`, and `agent: "never"`), revision checks (`expect`), idempotency keys, and plan approval dialogs in Orbit. Details are in [Privacy-safe interfaces](#external-program-access) below.

## External program access

On a computer, under **Agents** → **Other programs** (settings part `tool.programs`, connect dialog `tool.connect`), you can connect external programs such as Claude Code, Codex, or Pi through MCP or CLI:

- Each connected program gets its own named access entry in `tool.accesses` with a secret credential. The local HTTP listener binds only to `127.0.0.1`, serves only `POST` on `/mcp`, rejects any request with a browser `Origin` header or an unrecognized `Host` header with status 403, and refuses bodies above 1 MiB with status 413.
- Bearer tokens are verified against stored hashes with constant-time comparison (`src/modules/tool/outside/index.ts`). Disconnecting or deleting the access entry revokes that credential. Programs started per run can also receive an ephemeral session URL and secret that expire when the run ends.
- Calls from outside pass through `outside`, which tags them as coming from `program`, `command-line`, or `link`. Approval in chat does not count for operations that ask first: Orbit presents a plan window, and links from web pages never count as personal approval.
- MCP is not available on phones or tablets. The desktop CLI entry `obsidian orbit:request request=<ticket>` takes a staged JSON request ticket up to 1 MiB, checks the target vault path, runs the declared operation, and writes the reply atomically.

## Usage data

Orbit's usage-data feature is an optional build-time module, and sending is off by default: nothing is sent until you turn it on yourself.

Which builds contain a sender. The telemetry module is linked into the plugin only when `ORBIT_USAGE` is true (`src/main.ts` and `src/modules/usage.ts`). Running `npm run build` without flags sets usage reporting off by default in `Obsidian/orbit/scripts/build.ts`, and `checkDistribution` in `Obsidian/orbit/scripts/distribution.ts` verifies that the resulting community bundle contains:

- no files from `src/modules/telemetry/`;
- no `telemetry.send` or `telemetry.sent` strings and no `modules/telemetry` path string;
- no receiver URL, no `/v1/days` route string, and no telemetry upload URL.

Both `draft-release.yml` and `next-package.yml` invoke `npm run build` without `--usage`, so packages built by those workflows contain no usage-data sender, no usage-data switch, and no packed usage-data guide section. Passing `--usage` (permitted only with `--distribution=direct`) produces a direct build that includes the sender module and settings. `npm run check:public` runs this distribution check and passed on trunk commit `16bc2020376` on 2026-12-30.

What happens in a direct build with `--usage`. The `telemetry.send` setting (id `telemetry.send`, label **Send usage data**) has default value false (`normal: false` in `src/contracts/telemetry.ts`). The sender starts counting or sending only when all of these are true:

1. the first-start sheet recorded on this device that the setting was disclosed (`told` in `config.start` contains `telemetry.send`);
2. the setting is enabled and not locked by policy;
3. the effective setting source is a person or this device (`choice.from` is `"person"` or `"device"`), not a remote script or an unapproved change;
4. the device is online according to both surroundings and network service checks.

Switching **Send usage data** off takes effect at once: it aborts any in-flight request, stops counting new operations, clears unsent counts in the journal, saves the cleared state before any further delivery, and removes unsent backlog rows. Setting changes by an agent require asking the person (`agent: "asks"` on the setting).

Destination and transport in current source. In `Obsidian/orbit/scripts/build.ts` on this commit, the constant `receiver` is `http://127.0.0.1:8411`. The sender posts to that base plus `route` (`/v1/days`) over `POST` with content type `text/plain;charset=UTF-8`. Because that destination is loopback, a build compiled with unchanged source can send only to a process listening on the same computer at port 8411; it cannot upload to the Mac mini or a remote domain. A public receiver would have to be an HTTPS address, because the payload would otherwise travel unencrypted.

Exact fields in one daily message. Each message is one UTC day for one version on one device, validated by `check` in `src/shared/usage.ts` before every send (and validated on the server with the same schema):

| Field | Type and meaning |
| --- | --- |
| `v` | Schema number `1`. |
| `id` | A fresh random 128-bit value generated for each message; it links nothing across messages or days. |
| `day` | UTC calendar date of the day being reported. |
| `version` | Orbit build version string. |
| `app` | Obsidian version without its last number component. |
| `system` | One of `mac`, `windows`, `linux`, `ios`, `android`, or `other`. |
| `workspace` | Workspace kind: `solo` or `team`. |
| `carrier` | Vault carrier reported by the host: `none`, `git`, or `obsidian-sync`. |
| `notes` | Coarse class `0` to `4` of note count, using lower bounds 0, 100, 1,000, 10,000, and 100,000 (from host index count, never scanning note contents). |
| `first` | Three booleans (`day`, `week`, `month`) marking whether this is this device's first counted message for that UTC day, Monday-based week, or calendar month. |
| `uses` | Per declared operation ID and actor (`person`, `agent`, or `itself`): count classes across four duration buckets (under 0.1 s, under 1 s, under 10 s, 10 s or longer), at most 4 most frequent refusal codes (codes only, never refusal messages), and a monthly first-seen flag. |
| `errors` | Up to 20 unexpected error entries per day (ordinary refusals are not recorded as errors). Each entry names the registered operation, module name, or `orbit` in `in`, one of 12 fixed JavaScript error class names in `kind` (never an error message), up to 8 `line:column` positions in `at` taken only from `plugin:orbit` bundle frames (function names and source file paths are excluded), a count class in `times`, and a flag in `fresh`. |

Count classes come from the lower bounds 0, 1, 2, 6, 21, and 101, so exact call counts above thresholds are reported as buckets rather than exact integers (with `fresh` and timing buckets bounded). A serialized message must pass schema and size validation and stay within 65,536 bytes before any network call is made.

Schedule, retries, retention, and inspection.

- Sending happens after the end of the UTC day plus up to 1 hour of random jitter, and only while online and enabled. Retry delays after temporary failures are 1, 4, 16, and then 24 hours. Redirect responses are not followed to another address.
- A device gives up on a queued day after 14 days. HTTP `204` marks a day sent; `400` or `413` marks it refused locally; `410` means the version is ended and devices stop sending that build until updated. Other statuses (such as `429` or `503`) are retried later.
- Local daily records (sent, waiting, possibly delivered, refused) are kept on this device for 30 days after settling, with the journal list capped at 90 days.
- To inspect exact payloads, open **Maintenance** in Orbit settings and use **See what was sent** (settings part `telemetry.sent`, dialog `telemetry.messages`) in a build that includes telemetry. It lists each day's state and word-for-word message body, including the last 30 days of settled messages, what is waiting, and today's counts. Operation `telemetry.list-messages` returns the same `body` strings and may be called by an agent without network access. Nothing is sent merely because you inspect it.

## Related pages

- [SUPPORT.md](../SUPPORT.md): platform status and diagnostic report export (`system.copy-report`).
- [Troubleshooting](troubleshooting.md) and [FAQ](faq.md).
- [Privacy in model and sync guides](guide/models.md) and [Keep your computers in step](guide/devices.md).
