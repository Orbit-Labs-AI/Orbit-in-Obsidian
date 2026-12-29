# Switch Orbit plugins

English | [简体中文](README.zh-CN.md)

If the old plugins are enabled, Orbit stays asleep. Use the status line to see what will change. This build offers a preview only: it cannot yet verify the record importer and sync carrier. Keep using the old plugins. The old switches are in “Settings → Community plugins”. If you turned Orbit off, turn it on there and choose “Switch back to legacy plugins”. Using the old switches in quick succession can start old Sync before Obsidian saves the list.

## On this device

- At startup, `src/main.ts` checks the vault’s `community-plugins.json` and the live plugins before it starts a kernel, a view, a command or a writer. A returning old plugin or incoming legacy list stops the running package. Reload to apply the list. Orbit never enables or disables another plugin in a running window.
- Once the checks in [the switch](engine.ts) pass, one press saves the current selection in this profile’s local database, replaces the whole list and reloads Obsidian. Desktop only. The first awake start reads old settings and drafts, without claiming modules use them. It adds translated shortcuts without changing old entries. An unconfirmed sync service leaves a warning and a way back.
- “Switch back” restores the old selection, preserving changes to unrelated plugins. Without a saved selection it uses installed legacy plugins in Obsidian’s order. It removes only unchanged shortcut additions and reloads. No old plugin settings or Git timers are changed. Keep the old plugins installed.
- Keep active plugin lists local. Check both active and installed community plugins in Obsidian Sync, team settings and Git.

## Older builds

If a dev.23 list arrives without Orbit, only the old plugins will start next time. New records stay on disk but older builds cannot show them.

## Device versions

Open **Devices and format compatibility** in the switch dialog. Orbit records this installation’s version when it changes. Personal device IDs stay local. In a shared workspace, `transfer.list-devices` also shows earlier devices, maintainers, decision settings and files it could not verify. `transfer.check-format` requires at least one compatible device per member for decision format 2. A store change also waits for incompatible devices used in the last 30 days. Devices silent for more than 180 days are listed separately.

## Operations and tests

When awake, `transfer.inspect` lists installed old plugins and reports whether sync is confirmed running. `transfer.open` opens the dialog. Only a person can invoke `transfer.handback`. There is no automatic recovery operation or shared transition record.

The transfer contract lets an agent stop an import without removing records already imported (`transfer.stop`) and mark a remark as settled on this device (`transfer.update-remark`). Neither operation changes the old files.

Run `node --test --test-timeout=20000 Obsidian/orbit/test/modules/transfer/*.test.ts` from the repository root. The [isolated Obsidian check](../../../test/modules/transfer/takeover.app.check.ts) uses a synthetic vault and injects readiness for switch tests, never for the preview. For Personal, set `PERSONAL_PLUGINS` to the Personal checkout’s `Obsidian` directory.
