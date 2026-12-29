import { implement, Refusal, type Line, type Lines, type Words } from "../../kernel/index.ts";
import {
  enableObsidianSyncOtherTypes,
  obsidianSync,
  obsidianSyncModule,
  openObsidianSyncSettings,
  type ObsidianSyncAdapter,
  type ObsidianSyncReport,
} from "../../contracts/obsidian-sync.ts";
import { gitCarries } from "../../contracts/sync.ts";

type Said = { readonly tone: "good" | "warn" | "busy" | "off"; readonly name: Words; readonly says?: Words };
/** The state in its name, and below it what follows from it. A failure has a reason of its own. */
const STATES: Readonly<Record<ObsidianSyncReport["phase"], Said>> = {
  "not-set-up": { tone: "off", name: { zh: "尚未设置同步", en: "Sync is not set up" }, says: { zh: "Obsidian Sync 和 Git 都没有启用，笔记和 Orbit 记录保存在这台设备的仓库文件夹中。", en: "Neither Obsidian Sync nor Git is in use. Notes and Orbit records are kept in the vault folder on this device." } },
  settled: { tone: "good", name: { zh: "Obsidian Sync 已连接", en: "Obsidian Sync is connected" }, says: { zh: "这台设备上没有等待同步的修改。", en: "No changes are waiting on this device." } },
  working: { tone: "busy", name: { zh: "Obsidian Sync 正在同步", en: "Obsidian Sync is syncing" }, says: { zh: "修改正在这台设备与 Obsidian 的同步服务之间传输。", en: "Changes are on their way between this device and Obsidian's service." } },
  offline: { tone: "warn", name: { zh: "这台设备已离线", en: "This device is offline" }, says: { zh: "修改保存在这台设备上，恢复网络后由 Obsidian Sync 继续同步。", en: "Changes are kept on this device, and Obsidian Sync goes on once there is a connection." } },
  paused: { tone: "warn", name: { zh: "Obsidian Sync 已暂停", en: "Obsidian Sync is paused" }, says: { zh: "在恢复同步之前，新的修改只保存在这台设备上。", en: "Until it goes on, new changes stay on this device." } },
  stopped: { tone: "warn", name: { zh: "已停止检查同步状态", en: "Orbit no longer checks sync" } },
  failed: { tone: "warn", name: { zh: "Obsidian Sync 需要处理", en: "Obsidian Sync needs attention" } },
  unknown: { tone: "off", name: { zh: "无法读取同步状态", en: "The state of sync cannot be read" } },
};
export function linesFromReport(report: ObsidianSyncReport): readonly Line[] {
  const open = { by: openObsidianSyncSettings, input: {}, name: openObsidianSyncSettings.name, icon: "settings" };
  const mend = { by: enableObsidianSyncOtherTypes, input: {}, name: enableObsidianSyncOtherTypes.name };
  const acts = [...report.canEnableOtherTypes ? [mend] : [], ...report.canOpenSettings ? [open] : []], [act, ...or] = acts, { tone, name, says = report.summary } = STATES[report.phase];
  return [{ kind: "state", id: "obsidian-sync.summary", tone, name, says, ...act && { act }, ...or.length > 0 && { or } }];
}

function drawSyncState(adapter: ObsidianSyncAdapter): Lines {
  return (stay, show) => {
    /** Where Git carries the vault, Obsidian Sync that isn't set up is no news. */
    const draw = (report: ObsidianSyncReport) => { show((report.phase === "not-set-up" || report.phase === "unknown") && stay.setting(gitCarries) ? [] : linesFromReport(report)); };
    const stop = adapter.watch(draw), stopGit = stay.settings([gitCarries], () => { draw(adapter.inspect()); });
    try { draw(adapter.inspect()); }
    catch (error) { stop(); stopGit(); throw error; }
    return () => { stop(); stopGit(); };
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
