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
  const lines: Line[] = [];
  if (report.warning) {
    const act = report.canEnableOtherTypes
      ? {
          by: enableObsidianSyncOtherTypes,
          input: {},
          name: { zh: "开启“同步所有其他文件类型”", en: "Turn on “Sync all other types”" },
        }
      : report.canOpenSettings
        ? {
            by: openObsidianSyncSettings,
            input: {},
            name: { zh: "打开 Obsidian Sync 设置", en: "Open Obsidian Sync settings" },
          }
        : undefined;
    lines.push({
      kind: "todo",
      id: "obsidian-sync.warning",
      says: report.warning,
      ...(act ? { act } : {}),
    });
    if (report.canEnableOtherTypes && report.canOpenSettings) {
      lines.push({
        kind: "act",
        id: "obsidian-sync.open-settings-action",
        act: {
          by: openObsidianSyncSettings,
          input: {},
          name: { zh: "打开 Obsidian Sync 设置", en: "Open Obsidian Sync settings" },
          icon: "settings",
        },
      });
    }
    return lines;
  }

  lines.push({
    kind: "says",
    id: "obsidian-sync.summary",
    says: { zh: "{status}", en: "{status}" },
    places: {
      status: { words: report.summary },
    },
  });
  if (!report.vault.connected && report.canOpenSettings) {
    lines.push({
      kind: "act",
      id: "obsidian-sync.setup-action",
      act: {
        by: openObsidianSyncSettings,
        input: {},
        name: { zh: "打开 Obsidian Sync 设置", en: "Open Obsidian Sync settings" },
        icon: "settings",
      },
    });
  }
  return lines;
}

function drawSyncState(adapter: ObsidianSyncAdapter): Lines {
  return (_stay, show) => {
    show(linesFromReport(adapter.inspect()));
    return adapter.watch(report => {
      show(linesFromReport(report));
    });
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
