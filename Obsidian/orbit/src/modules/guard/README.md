# Sync protection

English | [简体中文](README.zh-CN.md)

## What stays here

Git sync and backup check files in both directions. Folders named `private` (any case), `私有` or `私人` at any depth stay private, including `Orbit-Ob/private/` and the older `Orbit/private/`. A trailing space or dot does not make a private name public. A filename such as `Why?.md` is not private just because Windows cannot store it. You can edit it where it is valid; Git leaves it on this device and reports the filename. Git exclusions apply even to tracked files. If a file was shared before, remove the remote copy and check its history. Stopping transfers does not remove old copies.

In “Sync and backup”, a maintainer can choose an “Additional private folder” or confirm “No additional private folders”. The name applies at every depth. Until the team makes a choice or Orbit imports one from a verified protection list, Orbit holds back uploads and refuses shared comments. A missing or unverified choice is not the same as choosing none. If you work alone, no additional folder is required.

To confirm none with `config.update`, pass `{"for":"team","set":{"guard.private-folder":""}}`. Use a name to choose a folder. Passing `null` restores the verified imported choice or, if there is none, pauses sharing again. Conflicting team choices pause sharing until resolved. All candidate folders stay private. Personal and device settings can protect more folders, but cannot decide for the team or remove protection from another layer.

Obsidian Sync does not ask Orbit. Exclude private folders in Obsidian Sync itself, even if Git also backs up the vault.

On a computer, **Start team setup** in Team settings checks for an existing roster, earlier maintainer lists and Git history. For a new team, one person confirms becoming its first super administrator and chooses the additional private folder in the same action. A blank field means none. If two devices appoint different people offline, neither gets authority from the disputed roster.

Only the super administrator appoints or removes maintainers. Verified maintainers can change team settings, protection rules, the signer list and approved builds. Members can still change their own personal and device settings. The list of maintainers cannot be empty. Once Orbit verifies the list, it shows the controls for your role. When a handover reaches this device, the controls change without a restart.

On a computer using Git, a verified maintainer can open **Team plugin builds** in Team settings. The confirmation lists the plugin ID and file digests. Only the final press calls `guard.approve-build` to replace or remove an approval. Neither action installs or uninstalls the plugin.

Before applying a synced change to a roster, protected path, exception, approved build, team setting or lock, Orbit checks the device signature and the writer’s authority at the time. A team founded in Orbit keeps its administrator and maintainers, whatever arrives through Git. When an earlier team switches to Orbit, Git history verifies its original list, not later appointments. If a check fails, the previous accepted value stays in effect. **Team**, under **Advanced**, shows the claimed author and the change Orbit refused, not its value.

When **Enforce folder edit rules** is on in a team vault, arriving Git changes are also checked in `coming` against the rules that stood at each commit (replayed from that commit’s verified `Orbit-Ob/log/` tree, never commit timestamps) and against proven authorship (a device-signed Orbit push attestation bound to the commit parent and blob OIDs, or a verified SSH commit signature; never a raw Git email address). Unknown authors are shown as unknown and held only where a rule names people or locks the place. Unauthorized arriving edits, deletions and both ends of a restricted move stay held on disk without overwriting local text until someone who looks after the place compares them on the Sync page and takes them back or keeps them (recording a signed approval so every device converges). If no commit explains a change, or the record of the rules at its commit is missing or can’t be read, the change waits as `rights-unread` unless the readable part already forbids it. Edits from before the team kept a record don’t wait. Solo vaults and teams with enforcement off never hold incoming changes for edit rules.

When the team enforces edit rules, changes that arrive just after startup wait for Orbit to verify the devices and maintainers. Once verification finishes, Orbit checks the waiting changes automatically.

## Older builds

When you switch from the earlier Team edition, Orbit reads the team roster, protection list, allowed signers and plugin lists once. It keeps the additional private folder from the protection list across restarts, dropping a trailing slash. No list means no additional folder. Orbit reports damaged files instead of treating them as missing.

## Signed team files on Git

On a computer, `guard.signer-status` shows which maintainer keys this device trusts. Orbit pins a single verified root automatically. If histories disagree, only a person can choose a published version with `guard.pin-signers`. Git must verify an SSH signature whose principal belongs to the author. A web signature does not qualify. If the key is unavailable, protected files wait on the computer while ordinary notes continue. A signing attempt has 30 seconds; the next waits one to five minutes.

The optional pre-commit hook checks staged file names, including both Unicode spellings of accented names. Orbit leaves a separate hooks path and any custom or edited hook alone. Git attributes that would convert a binary file keep that file out of the upload.

On a team computer, `guard.sort-private` with `dryRun: true` previews moves. Automatic sorting uses the confirmed private folder. Both source and destination must be ignored by Git. Open files, keys, environment folders and files on another volume stay put. If the destination exists, the incoming file gets another name. The move history stays on this device.

## Review deletions

More than 100 missing files in ten minutes, even in smaller batches, pauses deletions in that direction. One unexplained loss of a shared record also pauses deletions. Other edits continue. Set “Deletion limit” (`guard.deletion-limit`) between 0 and 100. The lowest applicable limit wins. Moving a file unchanged to a new shared path does not count as deleting it. If you move a shared note into a private or Git-ignored folder, the old shared copy counts as a deletion. The new copy stays here. If a colleague moves a note somewhere you cannot receive it, your old copy stays put. When sharing is uncertain, Orbit holds both paths. A batch of earlier versions going out is counted separately against the same limit.

Orbit lists ordinary private and ignored files quietly. Only new holds that need action prompt you. Read `guard.status` for `setup`, the list of `held` files and the `waiting` deletion reviews. Each hold gives the path, direction, first detection time, reason, who can act and what to do. A deletion names its source device only when known. Each page lists up to 100 files per direction. Increase `offset` by 100 for the next page. For agents, `counts` gives the total across all pages for each reason. Both `held` and `waiting` are empty, so no paths are returned.

Only a person in the window can call `guard.deletions` with the reviewed `batch` and `action` set to `confirm` or `restore`. Restore asks Git to copy the surviving version back. For earlier versions, Restore takes the current state on the server, even if the server deleted the file. The review gives their count in `earlier` and marks each such file. A decision covers exact retries until delivery. It expires if the paths, versions, source devices, direction or policy change, or the session ends. An agent cannot approve a batch.

## Notes Orbit leaves alone

In “Files”, add vault-relative paths to “Excluded folders” (`document.excluded-folders`). For example, `Work/Drafts` covers its subfolders but not `Work/Drafts 2`. The initial folders are `Templates`, `Attachments`, `Tools`, `Memory`, `Guides` and `Collaboration`. Hidden folders, private folders, the archive, folders named `Archive`, `Archives`, `Archived` or `归档`, and notes Obsidian ignores are also protected. Orbit skips automatic edits in these folders. You can still type, tick a task, or ask your own agent in a private run to change a note. Shared runs cannot read or edit a private note. A move you requested can enter or leave the archive. Hidden folders stay closed to Orbit. Excluding a folder does not turn off incoming sync.

## Get a file back

Orbit keeps the whole file on this device for 30 days before replacing it or merging other changes into your save. Saving only your own typing needs no copy, even when this space is full. No carrier takes these copies. If the device is full or the copies would exceed 512 MiB or 20,000 versions, the file stays as it is. Free space on the device or wait for older versions to expire. Expired versions are removed on the next listing or successful save. If the clock jumps by more than 30 days, nothing expires on that check. Copies dated in the future or implausibly far in the past get a fresh date.

In **Maintenance** under **Local file copies**, choose **Browse**, then **Show copies**. Filter a page by path, or move to older copies. Opening a copy shows text when available, never rendered Markdown or embedded resources. **Restore** asks for confirmation of the path and version before restoring the complete file.

Only a person can use these operations, each with a fresh confirmation:

1. `guard.list-versions` lists the path, time, size, reason and `id`, newest first. Increase `offset` by 100 for the next page.
2. `guard.show-version` takes the `id` and an optional byte `offset`. It shows up to 49,152 bytes as Base64 with a text preview when possible.
3. Close the note and pass the same `id` to `guard.restore-version`. Orbit first keeps the present file. If Orbit cannot write to this folder, the copy remains available to read.

[Pages](../../platform/pages/README.md) keeps the location and wording of each disputed passage separately for as long as it needs them to resolve the clash. Those records are not whole-file versions.

## Carrier contract

Before replacing or removing an existing file, await `guard.beforeWrite(path, previous, "carrier")` with the exact previous bytes, then check that those bytes are still current. If saving fails, leave that file alone and show the refusal. Pages handles notes handed to its `note` method. Before the host opens, takeover calls `keepVersion` with the same device storage and the reason `takeover`. New files have no previous version.

`privacyReady` tells a module whether the private folder policy is settled. A missing or false value blocks team-wide writing counts. It never grants permission to share a particular path.

Use the [guard](../../contracts/guard.ts) module’s `transferGuard` contribution. No guard means no transfer. Ask `privacy(path)` before exposing a path or its contents in a shared record, message or clash. Only `shared` is permission. This query does not change a review. When `privacy(path)` stays `unknown` for a path Git has not scanned yet, await `privacyLive(path, signal)` before refusing: it asks Git’s live answer for at most two seconds, and `unknown` stays `unknown`. Nothing may be written as shared while waiting.

Call `going` and `coming` with the entire proposed change in each direction, even if empty. Pass the blob ID as `version` for both arrivals and removals. Mark a new destination with `created` and an outgoing return to an earlier version with `earlier`. Check Git ignores without consulting the index. Pass `ignored: null` on a refused check, a warning on stderr or unreadable rules, including nested `.gitignore` files and `.git/info/exclude`. Install the current lookup with `ignoresChanged`; replace it when rules change and detach it when Git stops. Check again on `policyChanged` and `deletionDecided`. Discard a transfer plan if `generation` changes.

Supply the surviving version for each deletion and the source device when known. For `Orbit-Ob/log/`, pass `LogPieces` with the exact removed blobs and the surviving blobs already on the destination, keyed by full path. The store checks each act against intact pieces from that device. After an erase, the signed replacement must match the authorized redaction exactly, including every unrelated change. A `byOrbit` flag is not proof of compaction. Leave held paths alone; `restore` reverses their transfer. Call `delivered(direction)` only after all approved changes arrive.
