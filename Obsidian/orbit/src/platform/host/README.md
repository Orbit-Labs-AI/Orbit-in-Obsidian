# What the Orbit host guarantees

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

[Startup](../../main.ts) checks for ES2024 and Web Locks before importing the kernel and [module registry](../../modules/index.ts). Use iOS 17.4 or newer, or a current Android WebView. Obsidian need not wait for disk access. Wait for `plugin.ready` and check `plugin.running` before using Orbit. Windows of one app share a kernel. A second owner of a local image waits for a browser lock. On quit Orbit drains pending work, but waits at most 5 seconds for a stuck start or close.

Before recovery the host checks the [Team store and settings paths](location.ts) and supplies `setup.workspace` to `Orbit.open`. A Team record, a recognized store entry or unreadable Team data selects Team mode. An empty `Collaboration` folder does not. Orbit checks again on wake. A personal folder such as `Collaboration/Documents`, an old plugin folder alone or Sync state with `maintainers: null` does not.

While Orbit runs solo, an arriving Team path pauses vault writes immediately, including staged files awaiting publication. If the check confirms Team mode, Orbit notifies the user and restarts. Drafts stay on the device. Removing Team files does not switch a running session back to solo.

## What survives

[File writes](disk.ts) stage UTF-8 text under a unique hidden name beside the destination. On a phone, Orbit moves an existing file aside before publishing the new one. If interrupted, it restores the old file when the destination is missing. The first scan cleans Orbit’s own staging files throughout `Orbit/` after a day. An invalid entry is reported and skipped.

[Desktop](../desktop/disk.ts) flushes the file, renames it and flushes its folder where supported. If the filesystem does not support flushing a folder, Orbit uses the same recovery copies as on Windows and phones. On these devices the guarantee covers an app exit, not a power cut. Orbit retries other folder flush errors once before reporting a failed save. [Recovery](storage.ts) checks a local copy of each new log file on the next start. It restores a missing file. It replaces a damaged file only when the copy matches the digest in the name and the file does not. Otherwise it keeps both and tells you. Reading a file locally never proves delivery to another device. Unless the sync method is known, small files stay.

[IndexedDB](local.ts) stores the local image, drafts, author ID and device key outside the vault. If the database cannot open, Orbit reads files without allowing changes. Shared files cannot restore a missing local draft or key. After a move or restore, choosing “Use previous device” recovers the earlier drafts and key. Save any drafts created here since the move elsewhere first: they and the new device settings will no longer be available. Each person has a separate set of kept file versions. Only the original profile can reopen copies kept before startup. A device without Ed25519 support has no signing key.

## Private work

In a solo workspace, Obsidian Sync can carry `Orbit/private/` to the owner’s devices. Git backup must omit it unless the owner explicitly includes it. Sharing this vault or its history later exposes whatever it contains, including older copies of that folder. Show `beforeSharing` before connecting a team. Separating folders is not encryption.

Team Git never carries the folder, including attachments. Before a private write the host must prove the folder is ignored, absent from the index and absent from history. The [Git check](../desktop/git/private.ts) accepts an explicit directory rule such as `/Orbit/private/`, not a wildcard for its children. Without that proof, private writes in a Git team are blocked. The host checks the current carrier at each write. With team Sync or an unverified shared folder, Orbit tells you before the first write and keeps private work on this device. It reads your private log from the device first, then the vault. A phone keeps an unconfirmed private save readable locally without copying it into the team folder. Once the file matches, the phone discards the recovery copy.

## Which device opens the folder

[The profile](location.ts) recognises the same desktop volume and folder number. A different number at the old path requires confirmation. Where no number is available, including on phones, the same location must also have an intact log file written by this device. Otherwise Orbit asks before reusing private data. No marker travels with the files. The local author ID stays the same when the displayed name changes. A missing name displays as "Me" in English and "我" in Chinese.

A new location gets a separate image and key. When the log identifies one previous device here, Orbit asks once. Choose "Use previous device" only if you moved the vault. This brings its drafts, key and author to the new location. Reopening the old folder creates a fresh device and tells you. "Keep as copy", "New vault" or no answer leaves the original untouched. If another writer starts using this device’s own log folder after a disk copy, Orbit creates a new device and key and restarts.

## Starting this device anew

In “Identity and devices”, open “Advanced” and choose “Start anew…”. Orbit gives this device a new ID, signing key and comparison code. Your author ID and drafts stay here. After Orbit restarts, compare codes again on your other devices. You can give an unnamed profile its first name, but you can’t switch to another person on this device yet.

The [device service](kernel.ts) gives only `identity` and `delivery` the public key and a way to sign for their own purpose. Neither can sign a log entry or read the private key. Signing stops when the module ends or renewal starts. Only `identity` can request renewal. Only after you choose “Start anew…” does it receive the preceding public key with the new one. A copy carries no such link.

## Requests from outside

On a computer, [agent.mjs](../../../agent.mjs) accepts a UTF-8 JSON object of up to 1 MiB. Give it `operation` and `input`, and optionally `key`, `expect` (a list of revisions) and `dry`. The former `--mode auto`, `--mode collab` and `--mode personal` all target the same plugin. Neither a request file nor a link supplies a person, an approval or a press.

Only a private ticket travels on the command line to `orbit:request`. The host checks the registered and open vaults, the request digest and the deadline. It claims the request once and publishes its reply by rename outside the vault. If no reply comes in two minutes, check the original operation for another minute with `node agent.mjs --vault "My vault" --path "/absolute/path/to/My vault" --became <ticket>`. This only looks for the reply. If the time has passed, inspect the vault before deciding what to do.

An `obsidian://orbit` link with `open` still opens only a declared read-only destination. A link with `vault`, `operation` and URL-encoded JSON in `input` goes to the same Tools service as the command line. Tools identifies the source, checks access and handles any decision in Orbit. With Tools off, no operation runs.

## When work runs

Startup and wake check the log. Vault events name individual changed paths. On desktop, returning to a visible window does not trigger another scan unless the clock or time zone changed. Phones also check on return. Without a resume or time-change event, a clock jump in a window that stays focused may go unnoticed until the next focus or visibility change. There is no polling.

The [isolated Obsidian test](../../../test/platform/host/obsidian.mjs) uses synthetic vaults. Run it from the repository root with `node --test-timeout=20000 Obsidian/orbit/test/platform/host/obsidian.mjs`.
