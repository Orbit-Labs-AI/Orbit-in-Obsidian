# Switch Orbit plugins

English | [简体中文](README.zh-CN.md)

If an installed legacy Orbit plugin is enabled or live, Orbit stays asleep. On a computer, use the status line to see what will change; where Obsidian hides the status bar (phones), a lasting toast offers “Review” to open the switch dialog. The dialog names the first missing reader or sync requirement. It offers **Switch and reload** only after every reader is registered, sync is ready, nothing is waiting to be sent, and the plugin list stays on this device. Old plugins stay installed and off in Settings → Community plugins after a switch; turning one back on pauses Orbit automatically, and uninstalling the old plugin folders ends the legacy line. Using the old switches in quick succession can start old Sync before Obsidian saves the list.

## On this device

- At startup, `src/main.ts` checks `community-plugins.json` and live plugins for installed legacy Orbit IDs before starting a kernel, view, command or writer. Obsidian Git and deleted legacy folders whose names remain in the list never put Orbit to sleep. An old Orbit Sync switched off counts as at rest.
- A returning installed old plugin waits for the runtime and its registrations to close before loading. If an old plugin list arrives while Orbit is awake (ignoring transient unreadable-file windows such as `git checkout`), Orbit stops at once; because the old plugins are not loaded yet, neither version runs until reload, and a lasting toast offers “Reload Obsidian”.
- Opening the dialog loads the `TransferSupport` checks from [ready.ts](ready.ts). The dialog shows which plugins and sync services are active, which plugins will be disabled (including Obsidian Git if enabled), and how to turn them back on. Notes, settings and hotkeys stay in place. Choose **Refresh** to check again. Orbit checks once more before switching. After Orbit starts, you can import this device’s inbox marks separately. The dialog reports how many it added and names any files it could not read.
- Once the checks in [the switch](engine.ts) pass, one press keeps a local safety copy of `community-plugins.json` in device version history, atomically replaces the list on desktop and reloads Obsidian. The first awake start reads old sources once, carries declared legacy settings (Setting.replaces, plus their stored local preferences) into settings the person has not changed (team-only settings only by a maintainer and never into solo stores; the private folder comes from verified protection import, not from this read), keeps the previous member's non-empty guide note local until the team chooses one, translates shortcuts only for commands registered in this build, names unavailable commands in Details and defers them until a later build registers them. Old settings files are never rewritten. If a stored setting value or file is damaged, nothing is written, the read is not marked done and the next start retries from the old files. An unconfirmed sync service shows a status line and a toast with “Review” that opens the dialog.
- Keep active plugin lists local. Check both active and installed community plugins in Obsidian Sync, team settings and Git. Enabling Orbit on a maintainer’s device while old Orbit Sync runs publishes Orbit asleep to the team within seconds; plan the rollout accordingly. If a legacy list arrives without Orbit, only the old plugins start next time. New records stay on disk but older builds cannot show them.

## Device versions

Open the device list in the switch dialog to check versions and format compatibility. Orbit records this installation’s version when it changes. Personal device IDs stay local. In a shared workspace, `transfer.list-devices` also shows earlier devices, maintainers, decision settings and files it could not verify. `transfer.check-format` requires at least one compatible device per member for decision format 2. A store change also waits for incompatible devices used in the last 30 days. Devices silent for more than 180 days are listed separately.

## Operations and tests

Before preparing tasks, comments and access rules, the import reads the earlier protection rules, registers file moves in both stores and assigns keys only to notes those records reference. A preview does not create keys.

When awake, `transfer.inspect` lists installed old plugins and reports whether sync is confirmed running, and `transfer.open` opens the dialog. There is no switch-back operation, automatic recovery operation or shared transition record.

With Orbit awake, choose **Check only** to count the historical records. Review the counts before pressing **Import records**. If the import stops or only partly succeeds (unreadable, damaged or waiting records, or fields left to review), the run is not marked complete or done (its end time stays empty and status stays interrupted/stopped), and the dialog offers importing again. A clean run is required before the takeover reports whole and done. The source files stay as they are and every skipped record's original text stays listed under Needs review. The import runs only on request; it does not follow later edits by an old plugin. **Needs review** shows unreadable or conflicting records on this device. **Reviewed, leave unchanged** dismisses one without changing the original.

A matching decision receipt identifies the administrator who edited it. A deletion receipt from the original owner keeps an earlier decision deleted. Both monthly JSON task metadata and JSONL logs use the same writer checks.

Old page history can identify the last name of a moved note and who deleted one. A replacement at the same path remains a separate note. Importing an archive does not move any files. Preview the restore and confirm it on this device. A partial operation stays for review. Earlier member labels are local history, not proof of membership or device trust.

Choose **Import old drafts on this device** to recover unsent comments, discussion replies and personal drafts for the current account. Orbit leaves newer drafts in place, reports what it cannot import and does not send the words. Importing again does not restore a draft you deleted. The report names earlier settings, layouts, tabs and outgoing queues that stay in place without quoting their contents. The record import also checks `.orbit-collab/events/` in team vaults.

An agent can read progress (`transfer.status`), stop a run (`transfer.stop`) and list or dismiss nonprivate issues (`transfer.list-remarks` and `transfer.update-remark`). Starting a check or an import requires the person’s confirmation.

Run `node --test --test-timeout=20000 Obsidian/orbit/test/modules/transfer/*.test.ts` from the repository root. The [isolated Obsidian check](../../../test/modules/transfer/takeover.app.check.ts) uses a synthetic vault and injects readiness for switch tests, never for the preview. For Personal, set `PERSONAL_PLUGINS` to the Personal checkout’s `Obsidian` directory.
