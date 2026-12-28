# What the Orbit host guarantees

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

[Startup](../../main.ts) checks the engine before importing the kernel. Use an engine with ES2024 and Web Locks: iOS 17.4 or newer, or an Android WebView of the same age or newer. Windows of one Obsidian app share one kernel. A second owner of the same local image waits for a browser lock. Closing the first app, even abruptly, releases the lock. On quit Orbit asks the kernel to finish pending writes before closing device storage.

## What survives

[The disk](disk.ts) uses UTF-8 paths relative to `Orbit/`. It stages each file beside its destination under a hidden name. [Desktop](../desktop/disk.ts) flushes the file before rename and the containing directory afterward, including parent entries for newly created directories. A failed flush cannot confirm a save. A phone has only Obsidian’s adapter. Its promise covers an app exit, not a power cut. [Recovery](storage.ts) retains a second copy of new log files in IndexedDB until the next start verifies them. It restores a missing file but keeps both copies if their contents differ.

[IndexedDB](local.ts) stores the local image, drafts and device key outside the vault. A set of puts and deletions commits in one transaction. If the database cannot open, Orbit reads the records from disk without allowing changes. A lost image can be rebuilt from shared files; purely local drafts and keys cannot. A device without Ed25519 support has no signing key.

## Which device opens the folder

`Orbit/.vault` is a random folder marker, not a device ID or a credential. [The profile](owner.ts) maps it to local images by location. A desktop move keeps the image when exactly one previous folder is gone. If the original still exists, or the choice is ambiguous, a copy gets a new image and key. Another profile has a separate registry.

A phone cannot inspect the previous folder. It treats a new Obsidian vault ID for the same marker as a move when there is one candidate. If the old folder reopens, it gets its own device. A copy opened first can therefore inherit the original phone’s key.

## When work runs

Startup and wake check the log, not the vault’s notes. Vault events name individual changed paths. Visibility, resume, time changes and a clock check on focus wake the scheduler without polling. Without a sync service, a matching readback of the exact length and digest permits local cleanup. The act still shows as local only.

The [isolated Obsidian test](../../../test/platform/host/obsidian.mjs) uses synthetic vaults. Run it from the repository root with `node --test-timeout=20000 Obsidian/orbit/test/platform/host/obsidian.mjs`.
