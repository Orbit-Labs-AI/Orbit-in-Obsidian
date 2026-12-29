import { Refusal } from "../../kernel/index.ts";
import { devicePlaces, type DeviceSummary, type LegacyEdition } from "../../contracts/transfer.ts";
import {
  ActionRow, AlertBar, Button, Disclosure, h, openDialog, PropertyList, SettingIntro, SettingSheet, state,
  type Host, type Property, type Words,
} from "../../ui/index.ts";
import { translateHotkeys } from "./commands.ts";
import { Switch } from "./engine.ts";
import { edition, isLegacyPluginId } from "./plugins.ts";

export { Switch };

const EDITION_WORDS: Record<LegacyEdition, Words> = {
  team: ["团队版", "Team"],
  personal: ["个人版", "Personal"],
  mixed: ["团队与个人混合", "Team and Personal"],
  none: ["无旧版插件", "None"],
};

function versionRows(summary: DeviceSummary): Property[] {
  const rows: Property[] = [];
  const rule = (id: string, name: Words, waiting: readonly string[]) => {
    const blocked = summary.problems.length || !summary.devices.length;
    const draw: Words = blocked ? ["无法核对，请先检查设备记录", "Check the device records first"]
      : waiting.length ? ["等待更新：" + waiting.join("、"), "Waiting for an update: " + waiting.join(", ")] : ["可升级", "Ready"];
    rows.push({ id, name, draw });
  };
  rule("store", ["存储格式", "Store format"], summary.storeWaiting);
  if (summary.team) {
    const { decisionWaiting, decisionFormat, tieBreaker, maintainers } = summary.team;
    rule("decision", ["决策格式 2", "Decision format 2"], decisionWaiting);
    rows.push({ id: "current", name: ["当前决策格式", "Current decision format"], draw: [String(decisionFormat), String(decisionFormat)] });
    if (tieBreaker) rows.push({ id: "tie", name: ["平票裁决人", "Tie-breaker"], draw: [tieBreaker, tieBreaker] });
    if (maintainers.length) rows.push({ id: "maintainers", name: ["维护者", "Maintainers"], draw: [maintainers.join("、"), maintainers.join(", ")] });
  }
  for (const problem of summary.problems) {
    rows.push({ id: "issue-" + rows.length, name: ["无法核对", "Could not verify"], draw: [problem, problem] });
  }
  for (const row of summary.devices) {
    const state = devicePlaces[row.is], who = row.person + " · " + row.device.slice(0, 8);
    rows.push({
      id: "version-" + rows.length, name: row.here ? ["本机", "This device"] : [who, who],
      draw: [row.build + " · " + state.zh + " · 决策格式 " + row.decisionFormat, row.build + " · " + state.en + " · Decision format " + row.decisionFormat],
    });
  }
  return rows;
}

export function openSwitch(host: Host, gate: Switch, sleeping: boolean, back: () => Promise<void>, details: () => Promise<{ team: boolean; sync: boolean; git: boolean; policy: boolean }>, versions: () => Promise<DeviceSummary | null>) {
  const d = gate.device, installed = gate.installed(), live = d.live();
  const problem = state<Words | null>(null), info = state<Property[]>([]), busy = state(false), offered = state(false);
  const devices = state<Property[]>([]);
  const report = (error: unknown) => {
    if (error instanceof Refusal) problem.value = [error.says.zh, error.says.en];
    else {
      console.error(error);
      problem.value = ["无法读取或保存设置。请检查磁盘空间和文件权限后重试。", "Could not read or save settings. Check disk space and file permissions and try again."];
    }
  };
  const show = async () => {
    const channels = await details();
    const paths = [
      ...(channels.policy ? ["Orbit Sync"] : []), ...(channels.git ? ["Git"] : []), ...(channels.sync ? ["Obsidian Sync"] : []),
    ];
    const list = paths.join(" / ");
    const rows: Property[] = [
      { id: "edition", name: ["旧版类型", "Legacy edition"], draw: EDITION_WORDS[edition(installed, channels.team)] },
      { id: "settings", name: ["设置与草稿", "Settings and drafts"], draw: sleeping
        ? ["新版首次运行时会读取旧设置和草稿。尚未接入的设置会留在原处。", "Orbit will read old settings and drafts on first start. Settings without a reader will stay in place."]
        : ["旧文件仍在原处。PDF 导出可读取旧设置，其他尚未启用的设置和草稿仍由旧插件使用。", "PDF export can read its old settings. Other unused settings and drafts remain with the original plugins."] },
      { id: "list", name: ["可能传递插件列表的方式", "Possible ways the list travels"], draw: [
        (list || "尚未确认") + "。请勿将插件列表提交到团队仓库。在 Obsidian Sync 中关闭“已启用的社区插件列表”，并检查“已安装的社区插件”。",
        (list || "Not confirmed") + ". Keep the list out of shared commits. In Obsidian Sync, turn off Active community plugin list and check Installed community plugins.",
      ] },
    ];
    const { map } = await gate.shortcuts(), keys = translateHotkeys(map);
    for (const one of keys.untranslatable) rows.push({ id: one.oldFullId, name: [one.oldFullId, one.oldFullId], draw: [one.says.zh, one.says.en] });
    for (const one of keys.conflicts) rows.push({ id: "conflict-" + rows.length, name: [one.targetId, one.targetId], draw: [one.message.zh, one.message.en] });
    info.value = rows;
    if (!sleeping) {
      const summary = await versions();
      if (summary) devices.value = versionRows(summary);
    }
    if (sleeping) {
      if (await gate.unsupported()) problem.value = ["不支持旧版 0.0.1。", "Version 0.0.1 is not supported."];
      else if (!live.some(isLegacyPluginId)) problem.value = ["插件列表已更改，请重新加载 Obsidian。", "The plugin list changed. Reload Obsidian."];
      else { gate.check(true); offered.value = true; }
    }
  };
  void show().catch(report);
  const run = async () => {
    if (busy.peek()) return;
    busy.value = true;
    try { await (sleeping ? gate.take() : back()); }
    catch (error) { report(error); }
    finally { busy.value = false; }
  };
  const sync = sleeping ? (live.includes("orbit-sync") ? "Orbit Sync" : live.includes("obsidian-git") ? "Obsidian Git" : "") : d.support.carrierRunning?.() ? "Orbit" : "";
  const words: Words = [
    (sleeping ? "新版 Orbit 已暂停。" : "正在使用新版 Orbit。") + (sync ? sync + " 已启用。" : "尚未确认有同步服务在运行。") + "旧版开关在“设置 → 第三方插件”中；如已关闭 Orbit，请在那里重新启用 Orbit，再选“切回旧版插件”。",
    (sleeping ? "Orbit is asleep. " : "Orbit is running. ") + (sync ? sync + " is enabled. " : "No sync service is confirmed running. ") + "The old switches are in Settings → Community plugins; if Orbit is off, turn it on there and choose Switch back.",
  ];
  openDialog(host.home, host.life, {
    key: "transfer.dialog", title: ["切换 Orbit 插件", "Switch Orbit plugins"], width: "medium", start: {},
    draw: form => h(SettingSheet, {
      act: h(ActionRow, { label: ["切换插件", "Switch plugins"] },
        (sleeping ? offered.value : installed.length > 0) && h(Button, {
          label: sleeping ? ["切换并重新加载", "Switch and reload"] : ["切回旧版插件", "Switch back to legacy plugins"],
          tone: "main", onPress: run,
        }),
        h(Button, { label: ["关闭", "Close"], tone: "quiet", onPress: () => form.layer.close("done") })),
    },
    h(SettingIntro, { text: words }),
    problem.value && h(AlertBar, { tone: "warn", text: problem.value }),
    sleeping && h(SettingIntro, { text: [
      "切换时将保存这台设备的插件列表并重新加载。旧插件和快捷键会保留。若收到第 23 个开发版的插件列表，下次启动将运行旧版。",
      "Switching will save this device’s plugin list and reload Obsidian. Old plugins and shortcuts will stay. A list from dev.23 will start the old plugins on the next launch.",
    ] }),
    h(Disclosure, { label: ["详细信息", "Details"], place: "transfer.details", folds: [{
      id: "plugins", says: [installed.length + " 个旧插件", installed.length + " legacy plugins"], draw: () => h(PropertyList, { label: ["接管详情", "Takeover details"], properties: info.value }),
    }, ...devices.value.length ? [{
      id: "devices", says: ["设备与格式兼容性", "Devices and format compatibility"] as Words,
      draw: () => h(PropertyList, { label: ["设备兼容性", "Device compatibility"], properties: devices.value }),
    }] : []] })),
  });
}
