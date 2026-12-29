import { implement, Refusal, type Line, type Lines, type Words } from "../../kernel/index.ts";
import {
  enableObsidianSyncOtherTypes,
  obsidianSync,
  obsidianSyncModule,
  openObsidianSyncSettings,
  type ObsidianSyncAdapter,
  type ObsidianSyncReport,
} from "../../contracts/obsidian-sync.ts";

type Said = { readonly tone: "good" | "warn" | "busy" | "off"; readonly name: Words; readonly says?: Words };
/** The state in its name, and below it what follows from it. A failure has a reason of its own. */
const STATES: Readonly<Record<ObsidianSyncReport["phase"], Said>> = {
  "not-set-up": { tone: "off", name: { zh: "尚未设置 Obsidian Sync", en: "Obsidian Sync is not set up" } },
  settled: { tone: "good", name: { zh: "Obsidian Sync 已连接", en: "Obsidian Sync is connected" } },
  working: { tone: "busy", name: { zh: "Obsidian Sync 正在同步", en: "Obsidian Sync is syncing" }, says: { zh: "修改正在这台设备与 Obsidian 的同步服务之间传输。", en: "Changes are on their way between this device and Obsidian's service." } },
  offline: { tone: "warn", name: { zh: "Obsidian Sync 已离线", en: "Obsidian Sync is offline" } },
  paused: { tone: "warn", name: { zh: "Obsidian Sync 已暂停", en: "Obsidian Sync is paused" }, says: { zh: "恢复后，Obsidian Sync 会继续同步修改。", en: "Obsidian Sync will transfer changes when it resumes." } },
  stopped: { tone: "warn", name: { zh: "已停止检查 Obsidian Sync 状态", en: "Orbit no longer checks Obsidian Sync" } },
  failed: { tone: "warn", name: { zh: "Obsidian Sync 需要处理", en: "Obsidian Sync needs attention" } },
  unknown: { tone: "off", name: { zh: "无法读取 Obsidian Sync 状态", en: "Obsidian Sync status is unavailable" } },
};
export function linesFromReport(report: ObsidianSyncReport): readonly Line[] {
  const open = { by: openObsidianSyncSettings, input: {}, name: openObsidianSyncSettings.name, icon: "settings" };
  const mend = { by: enableObsidianSyncOtherTypes, input: {}, name: enableObsidianSyncOtherTypes.name };
  const acts = [...report.canEnableOtherTypes ? [mend] : [], ...report.canOpenSettings ? [open] : []], [act, ...or] = acts, { tone, name, says = report.summary } = STATES[report.phase];
  return [{ kind: "state", id: "obsidian-sync.summary", tone, name, says, ...act && { act }, ...or.length > 0 && { or } }];
}

function drawSyncState(adapter: ObsidianSyncAdapter): Lines {
  return (_, show) => {
    const draw = (report: ObsidianSyncReport) => { show(linesFromReport(report)); };
    const stop = adapter.watch(draw);
    try { draw(adapter.inspect()); }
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
