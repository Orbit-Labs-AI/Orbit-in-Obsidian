import { implement, Refusal, type Line, type Lines } from "../../kernel/index.ts";
import {
  enableObsidianSyncOtherTypes,
  obsidianSync,
  obsidianSyncModule,
  openObsidianSyncSettings,
  type ObsidianSyncAdapter,
  type ObsidianSyncReport,
} from "../../contracts/obsidian-sync.ts";

export function linesFromReport(report: ObsidianSyncReport): readonly Line[] {
  const open = { by: openObsidianSyncSettings, input: {}, name: openObsidianSyncSettings.name, icon: "settings" };
  if (report.phase !== "failed" && report.phase !== "paused") {
    const lines: Line[] = [{
      kind: "says", id: "obsidian-sync.summary",
      says: { zh: "{status}", en: "{status}" }, places: { status: { words: report.summary } },
    }];
    if (report.canOpenSettings && (report.phase === "not-set-up" || report.phase === "unknown")) {
      lines.push({ kind: "act", id: "obsidian-sync.open-settings-action", act: open });
    }
    return lines;
  }
  const act = report.canEnableOtherTypes
    ? { by: enableObsidianSyncOtherTypes, input: {}, name: enableObsidianSyncOtherTypes.name }
    : report.canOpenSettings ? open : undefined;
  const lines: Line[] = [{ kind: "todo", id: "obsidian-sync.warning", says: report.summary, ...(act && { act }) }];
  if (report.canEnableOtherTypes && report.canOpenSettings) lines.push({
    kind: "act", id: "obsidian-sync.open-settings-action", act: open,
  });
  return lines;
}

function drawSyncState(adapter: ObsidianSyncAdapter): Lines {
  return (_stay, show) => {
    const stop = adapter.watch(report => show(linesFromReport(report)));
    try { show(linesFromReport(adapter.inspect())); }
    catch (error) { stop(); throw error; }
    return stop;
  };
}

export default implement(obsidianSyncModule, context => {
  const adapter = context.use(obsidianSync);
  return {
    operations: {
      openSettings: {
        async run() {
          if (!adapter.openSettings()) {
            throw new Refusal("off", {
              en: "Orbit cannot open Obsidian Sync settings in this version of Obsidian. Open Settings -> Sync yourself.",
              zh: "Orbit 无法在此版本的 Obsidian 中打开 Obsidian Sync 设置，请手动前往“设置”中的“同步”。",
            });
          }
        },
      },
      enableOtherTypes: {
        async run() {
          if (!adapter.enableOtherTypes()) {
            throw new Refusal("off", {
              en: "Orbit cannot change Obsidian Sync file types right now. Open Settings -> Sync to turn on “Sync all other types”.",
              zh: "Orbit 当前无法修改 Obsidian Sync 文件类型开关，请前往“设置”中的“同步”，手动开启“同步所有其他文件类型”。",
            });
          }
        },
      },
    },
    gives: {
      "obsidian-sync.state": drawSyncState(adapter),
    },
  };
});
