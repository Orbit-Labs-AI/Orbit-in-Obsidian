import {
  handback, inspect, noteState, openTransfer, recover, takeover, transferDialog, transferHost, transferModule,
  transferState, type RecordMigrator, type TransferHost,
} from "../../contracts/transfer.ts";
import { implement, Refusal, type Speaker } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { drawTransferDialog } from "./dialog.ts";
import { inspectTakeover, recoverTakeover, runHandback, runTakeover, suppressComeback } from "./engine.ts";
import { readJournal } from "./journal.ts";

export {
  LEGACY_COMMAND_ENTRIES, LEGACY_COMMAND_MAP, LEGACY_DEFAULT_HOTKEYS, ORBIT_DEFAULT_HOTKEYS,
  normalizeChord, restoreHotkeys, translateExportedShortcuts, translateHotkeys,
} from "./commands.ts";
export {
  TakeoverStepFault, inspectTakeover, recoverTakeover, runHandback, runTakeover, suppressComeback,
} from "./engine.ts";
export {
  JOURNAL_SCHEMA, canSafelyRollbackFile, isInterruptedPhase, journalPathOf, readJournal, writeJournal,
} from "./journal.ts";
export {
  ALL_LEGACY_PLUGINS, HANDBACK_BOOT_ORDER, ORBIT_PLUGIN_ID, PERSONAL_CORE_PLUGINS, PERSONAL_LEGACY_PLUGINS,
  PERSONAL_OPTIONAL_PLUGINS, RETIRED_V001_PLUGIN_IDS, SHUTDOWN_ORDER, SHUTDOWN_PHASE_CONSUMERS,
  SHUTDOWN_PHASE_IDENTITY, SHUTDOWN_PHASE_SYNC, TEAM_LEGACY_PLUGINS, detectLegacyPlugins, isLegacyPluginId,
  sortForHandback, sortForShutdown,
} from "./plugins.ts";
export { CURRENT_NOON_CAPABILITIES, REQUIRED_TAKEOVER_FIELDS, evaluateReadiness } from "./readiness.ts";
export {
  CARRYOVER_SURFACE_TABLE, LEGACY_FRONTMATTER_PROPERTIES, OBSIDIAN_GIT_SUPPRESSED, OBSIDIAN_GIT_TIMER_KEYS,
  TEAM_MANAGED_FILES, snapshotLegacySurface,
} from "./surface.ts";

async function syncStateRecord(speaker: Speaker, host: TransferHost): Promise<void> {
  if (speaker.signal.aborted) return;
  const journal = await readJournal(host);
  if (!journal || speaker.signal.aborted) return;
  try {
    await speaker.call(noteState, {
      phase: journal.phase,
      edition: journal.edition,
      storeStatus: journal.storeStatus,
      takenPlugins: [...journal.originalLegacyEnabled],
      missingFields: [...journal.missingFields],
      updatedAt: journal.updatedAt,
    });
  } catch {}
}

function bindMigrator(host: TransferHost, turn: Speaker): RecordMigrator | undefined {
  return host.migrateRecords ? input => host.migrateRecords!(input, turn) : undefined;
}

export default implement(transferModule, (context, caller) => {
  const host = context.use(transferHost);
  const refreshRecord = () => { void syncStateRecord(caller, host); };

  void readJournal(host).then(async existing => {
    if (!existing) return;
    await recoverTakeover(host, { mode: "resume", stopBeforeRecords: true });
    await suppressComeback(host, { onHandback: async () => { await runHandback(host); await syncStateRecord(caller, host); } });
    await syncStateRecord(caller, host);
  }).catch(() => {});

  host.watchPluginList?.(() => {
    void suppressComeback(host, {
      onHandback: async () => {
        await runHandback(host);
        await syncStateRecord(caller, host);
      },
    }).then(() => syncStateRecord(caller, host)).catch(() => {});
  }, context.signal);

  return {
    operations: {
      noteState(tx, input) {
        if (tx.get(transferState, "here")) tx.change(transferState, "here", input);
        else tx.create(transferState, input, { key: "here" });
      },

      async inspect() {
        const report = await inspectTakeover(host);
        return {
          phase: report.phase,
          edition: report.edition,
          offered: report.readiness.offered,
          preflightBlocked: report.detection.preflightBlocked,
          installedLegacy: report.detection.installed.map(p => p.id),
          enabledLegacy: report.detection.enabled.map(p => p.id),
          missingFields: [...report.readiness.missingIds],
          storeStatus: report.storeStatus,
          message: report.message,
        };
      },

      async open() {
        const ui = context.use(screens);
        await ui.open(transferDialog, {});
        return { shown: true };
      },

      takeover: {
        async run(input, turn) {
          const migrateRecords = bindMigrator(host, turn);
          const result = await runTakeover(host, {
            ...(input.allowPartial !== undefined ? { allowPartial: input.allowPartial } : {}),
            ...(input.forceWhenBusy !== undefined ? { forceWhenBusy: input.forceWhenBusy } : {}),
            ...(migrateRecords ? { migrateRecords } : {}),
          });
          if (!result.ok && result.refused && result.refused !== "no-legacy") {
            throw new Refusal(result.refused, result.warnings.join("; ") || result.refused, { warnings: result.warnings });
          }
          await syncStateRecord(turn, host);
          return {
            ok: result.ok,
            phase: result.phase,
            storeStatus: result.storeStatus,
            disabledPlugins: [...result.disabledPlugins],
            translatedHotkeys: result.translatedHotkeys,
            untranslatableHotkeys: result.untranslatableHotkeys,
            warnings: [...result.warnings],
          };
        },
      },

      handback: {
        async run(input, turn) {
          const result = await runHandback(host, {
            ...(input.keepOrbitEnabled !== undefined ? { keepOrbitEnabled: input.keepOrbitEnabled } : {}),
          });
          if (input.keepOrbitEnabled) await syncStateRecord(turn, host);
          return {
            ok: result.ok,
            restoredPlugins: [...result.restoredPlugins],
            restoredHotkeys: result.restoredHotkeys,
            preservedThirdPartyHotkeys: result.preservedThirdPartyHotkeys,
            warnings: [...result.warnings],
          };
        },
      },

      recover: {
        async run(input, turn) {
          const migrateRecords = bindMigrator(host, turn);
          const result = await recoverTakeover(host, {
            ...(input.mode !== undefined ? { mode: input.mode } : {}),
            ...(migrateRecords ? { migrateRecords } : {}),
          });
          await syncStateRecord(turn, host);
          return { action: result.action, phase: result.phase, warnings: [...result.warnings] };
        },
      },
    },

    gives: {
      [transferDialog.id]: drawTransferDialog(host, refreshRecord),
    },
  };
});
