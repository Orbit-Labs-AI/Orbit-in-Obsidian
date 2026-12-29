import { implement, Refusal, type Line, type Lines, type Words } from "../../kernel/index.ts";
import {
  enableObsidianSyncOtherTypes,
  obsidianSync,
  obsidianSyncModule,
  openObsidianSyncSettings,
  type ObsidianSyncAdapter,
  type ObsidianSyncReport,
} from "../../contracts/obsidian-sync.ts";

const NAMES: Readonly<Record<ObsidianSyncReport["phase"], { readonly tone: "good" | "warn" | "busy" | "off"; readonly name: Words }>> = {
  "not-set-up": { tone: "off", name: { zh: "尚未设置 Obsidian Sync", en: "Obsidian Sync is not set up" } },
  settled: { tone: "good", name: { zh: "Obsidian Sync 已同步", en: "Obsidian Sync is up to date" } },
  working: { tone: "busy", name: { zh: "Obsidian Sync 正在同步", en: "Obsidian Sync is syncing" } },
  offline: { tone: "warn", name: { zh: "Obsidian Sync 处于离线状态", en: "Obsidian Sync is offline" } },
  paused: { tone: "warn", name: { zh: "Obsidian Sync 已暂停", en: "Obsidian Sync is paused" } },
  stopped: { tone: "warn", name: { zh: "Obsidian Sync 已停止", en: "Obsidian Sync has stopped" } },
  failed: { tone: "warn", name: { zh: "Obsidian Sync 需要处理", en: "Obsidian Sync needs attention" } },
  unknown: { tone: "off", name: { zh: "无法读取 Obsidian Sync 的状态", en: "The state of Obsidian Sync cannot be read" } },
};
export function linesFromReport(report: ObsidianSyncReport): readonly Line[] {
  const open = { by: openObsidianSyncSettings, input: {}, name: openObsidianSyncSettings.name, icon: "settings" };
  const mend = { by: enableObsidianSyncOtherTypes, input: {}, name: enableObsidianSyncOtherTypes.name };
  const acts = [...report.canEnableOtherTypes ? [mend] : [], ...report.canOpenSettings ? [open] : []], [act, ...or] = acts;
  return [{ kind: "state", id: "obsidian-sync.summary", ...NAMES[report.phase], says: report.summary, ...act && { act }, ...or.length > 0 && { or } }];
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
              zh: "Orbit 无法在此版本的 Obsidian 中打开 Obsidian Sync 设置，请手动前往设置 → Sync。",
            });
          }
        },
      },
      enableOtherTypes: {
        async run() {
          if (!adapter.enableOtherTypes()) {
            throw new Refusal("off", {
              en: "Orbit cannot change Obsidian Sync file types right now. Open Settings -> Sync to turn on “Sync all other types”.",
              zh: "Orbit 当前无法修改 Obsidian Sync 文件类型开关，请前往设置 → Sync 手动开启“同步所有其他文件类型”。",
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
