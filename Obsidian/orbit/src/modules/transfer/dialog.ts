import { Refusal } from "../../kernel/index.ts";
import { devicePlaces, type DeviceSummary, type LegacyEdition } from "../../contracts/transfer.ts";
import {
  ActionRow, AlertBar, asWritten, Button, counted, Disclosure, fill, h, openDialog, pair, PropertyList, sentence, state,
  type Fold, type Host, type Property, type Words,
} from "../../ui/index.ts";
import { translateHotkeys } from "./commands.ts";
import { Switch } from "./engine.ts";
import { edition, isLegacyPluginId } from "./plugins.ts";

export { Switch };

type Channels = { readonly team: boolean; readonly sync: boolean; readonly git: boolean; readonly policy: boolean };
const editions: Record<LegacyEdition, Words> = {
  team: ["团队版的 {count}", "{count} of the Team edition"], personal: ["个人版的 {count}", "{count} of the Personal edition"],
  mixed: ["团队版和个人版的 {count}", "{count} of both editions"], none: ["{count}", "{count}"],
};
const says = {
  asleep: {
    title: ["切换到新版 Orbit", "Switch to the new Orbit"], act: ["切换", "Switch"], leave: ["稍后", "Later"],
    now: ["旧版插件目前照常运行。确认切换之前，不会有任何更改。", "Your legacy plugins keep running. Nothing changes until you switch."],
    then: ["切换后，旧版插件将停用但保留安装，Obsidian 会重新加载一次。旧版文件和快捷键保持不变，可以随时切回旧版。", "Switching turns the legacy plugins off but keeps them installed, and reloads Obsidian once. Old files and shortcuts stay as they are, and you can switch back at any time."],
    settings: ["新版首次运行时会读取旧版的设置和草稿，暂不支持的设置保留在原处。", "On its first start the new Orbit reads the old settings and drafts. Settings it does not support yet stay where they are."],
  },
  awake: {
    title: ["切回旧版插件", "Switch back to legacy plugins"], act: ["切回旧版", "Switch back"], leave: ["继续使用新版", "Keep the new Orbit"],
    now: ["当前使用的是新版 Orbit。旧版插件已停用，仍保留安装。", "You are using the new Orbit. The legacy plugins are turned off and still installed."],
    then: ["切换后，新版将停用，旧版插件重新启用，Obsidian 会重新加载一次。新版中的内容会保留，再次切换时仍可使用。", "Switching back turns the new Orbit off and the legacy plugins on, and reloads Obsidian once. What you created in the new Orbit is kept for when you return."],
    settings: ["旧版的设置和草稿仍在原处，切回旧版后可以继续使用。", "The old settings and drafts are still in place and work again after you switch back."],
  },
} as const satisfies Record<string, Record<string, Words>>;
const words = {
  notYet: ["暂时无法切换。{why}", "Switching is not possible yet. {why}"], look: ["重新检查", "Check again"], checking: ["正在检查此设备", "Checking this device"],
  unsynced: ["新版尚未接管同步，此设备上的更改暂时不会同步到其他设备。", "The new Orbit does not handle sync yet. Changes on this device do not reach your other devices for now."],
  unreadable: ["无法读取或保存设置。请检查磁盘空间和文件权限后重试。", "Settings could not be read or saved. Check disk space and file permissions, then try again."],
  retired: ["不支持从 0.0.1 版迁移。", "Version 0.0.1 cannot be migrated."],
  moved: ["插件列表已变化，请重新加载 Obsidian。", "The plugin list has changed. Reload Obsidian."],
  details: ["切换说明", "About switching"], shortcuts: ["{count}需要重新设置", "{count} to set again"],
  switches: ["旧版插件可在 Obsidian 设置的“第三方插件”中启用或停用。", "The legacy plugins can be turned on and off under Community plugins in Obsidian's settings."],
  travels: ["其他设备会同时切换", "Other devices switch too"],
  versions: ["{count}的版本和兼容性", "Versions and compatibility of {count}"], behind: ["{count}，{old} 台仍在使用旧版", "{count}, {old} still on the old version"],
  unread: ["无法核对", "Could not verify"], unreadDevices: ["部分设备的记录无法读取", "Some device records cannot be read"],
  first: ["无法核对，请先检查设备记录", "Check the device records first"], ready: ["可升级", "Ready"], waiting: ["等待更新：{who}", "Waiting for an update: {who}"],
  store: ["存储格式", "Store format"], decision: ["决策格式 2", "Decision format 2"], current: ["当前决策格式", "Current decision format"],
  tie: ["平票裁决人", "Tie-breaker"], maintainers: ["维护者", "Maintainers"], here: ["本机", "This device"], build: ["{build} · {is} · 决策格式 {format}", "{build} · {is} · Decision format {format}"],
  list: [
    "已启用插件的列表会通过 {ways} 同步到其他设备，其他设备也会随之切换。如果只切换此设备，请勿将插件列表提交到团队仓库，并在 Obsidian Sync 中关闭“已启用的社区插件列表”。",
    "The list of active plugins travels through {ways}, so your other devices switch too. To switch only this device, keep the list out of shared commits and turn off Active community plugin list in Obsidian Sync.",
  ],
} as const satisfies Record<string, Words>;

/** Which devices still run the old version, and what a change of the format waits for. */
function devicesFold({ devices, problems, storeWaiting, team }: DeviceSummary): Fold {
  const list = (who: readonly string[]): Words => [who.join("、"), who.join(", ")], count = counted(devices.length, "台设备", "device", "devices"), old = devices.filter(({ is }) => is === "old").length;
  const rule = (id: string, name: Words, waiting: readonly string[]): Property => ({ id, name, draw: problems.length || !devices.length ? words.first : waiting.length ? fill(words.waiting, { who: list(waiting) }) : words.ready });
  const rows: Property[] = [
    ...devices.map((one, index) => ({ id: `device-${index}`, name: one.here ? words.here : asWritten(`${one.person} · ${one.device.slice(0, 8)}`), draw: fill(words.build, { build: one.build, is: devicePlaces[one.is], format: one.decisionFormat }) })),
    rule("store", words.store, storeWaiting),
    ...team ? [rule("decision", words.decision, team.decisionWaiting), { id: "current", name: words.current, draw: asWritten(String(team.decisionFormat)) }] : [],
    ...team?.tieBreaker ? [{ id: "tie", name: words.tie, draw: asWritten(team.tieBreaker) }] : [],
    ...team?.maintainers.length ? [{ id: "maintainers", name: words.maintainers, draw: list(team.maintainers) }] : [],
    ...problems.map((problem, index) => ({ id: `unread-${index}`, name: words.unread, draw: asWritten(problem) })),
  ];
  return { id: "devices", says: problems.length ? words.unreadDevices : fill(old ? words.behind : words.versions, { count, old }), draw: () => h(PropertyList, { label: words.versions, properties: rows }) };
}

export function openSwitch(host: Host, gate: Switch, sleeping: boolean, back: () => Promise<void>, details: () => Promise<Channels>, versions: () => Promise<DeviceSummary | null>) {
  const { device } = gate, installed = gate.installed(), say = sleeping ? says.asleep : says.awake;
  const problem = state<Words | null>(null), checked = state(false), busy = state(false), unsynced = state(false), folds = state<readonly Fold[]>([]);
  const report = (error: unknown) => {
    if (!(error instanceof Refusal)) console.error(error);
    problem.value = error instanceof Refusal ? pair(error.says) : words.unreadable;
  };
  const shortcuts = async (): Promise<Fold | null> => {
    const { untranslatable, conflicts } = translateHotkeys((await gate.shortcuts()).map), rows: Property[] = [
      ...untranslatable.map(({ oldFullId, says }) => ({ id: oldFullId, name: asWritten(oldFullId), draw: pair(says) })),
      ...conflicts.map(({ targetId, message }, index) => ({ id: `conflict-${index}`, name: asWritten(targetId), draw: pair(message) })),
    ];
    return rows.length ? { id: "shortcuts", says: fill(words.shortcuts, { count: counted(rows.length, "个快捷键", "shortcut", "shortcuts") }), draw: () => h(PropertyList, { label: words.details, properties: rows }) } : null;
  };
  const look = async () => {
    problem.value = null;
    checked.value = false;
    try {
      const channels = await details(), summary = sleeping ? null : await versions(), ways = [channels.policy && "Orbit Sync", channels.git && "Git", channels.sync && "Obsidian Sync"].filter(way => way !== false);
      unsynced.value = !sleeping && !channels.sync && !device.support.carrierRunning?.();
      folds.value = [
        await shortcuts(),
        { id: "plugins", says: fill(editions[edition(installed, channels.team)], { count: counted(installed.length, "个旧版插件", "legacy plugin", "legacy plugins") }), draw: () => [sentence(say.settings, {}, "side"), sentence(words.switches, {}, "side")] },
        summary && devicesFold(summary),
        ways.length > 0 && { id: "list", says: words.travels, draw: () => sentence(words.list, { ways: [ways.join("、"), ways.join(" and ")] }, "side") },
      ].filter(fold => fold !== null && fold !== false);
      if (!sleeping) return;
      if (await gate.unsupported()) problem.value = words.retired;
      else if (!device.live().some(isLegacyPluginId)) problem.value = words.moved;
      else gate.check(true);
    } catch (error) { report(error); } finally { checked.value = true; }
  };
  void look();
  const run = async () => {
    if (busy.peek()) return;
    busy.value = true;
    try { await (sleeping ? gate.take() : back()); } catch (error) { report(error); } finally { busy.value = false; }
  };
  const may = () => sleeping || installed.length > 0;
  openDialog(host.home, host.life, {
    key: "transfer.dialog", title: say.title, width: "medium", start: {},
    draw: form => [
      sentence(say.now, {}),
      sentence(say.then, {}),
      unsynced.value && h(AlertBar, { tone: "warn", text: words.unsynced }),
      problem.value && h(AlertBar, { tone: "warn", text: fill(words.notYet, { why: problem.value }), exits: [{ label: words.look, onPress: look }] }),
      folds.value.length > 0 && h(Disclosure, { label: words.details, place: "transfer.details", folds: folds.value }),
      h(ActionRow, { label: say.act, end: [
        h(Button, { key: "leave", label: say.leave, onPress: () => form.layer.close("done") }),
        may() && !problem.value && h(Button, { key: "act", label: say.act, tone: "main", blocked: sleeping && !checked.value ? words.checking : undefined, onPress: run }),
      ] }),
    ],
  });
}
