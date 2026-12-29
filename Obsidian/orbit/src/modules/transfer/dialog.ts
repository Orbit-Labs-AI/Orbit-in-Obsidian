import { Refusal } from "../../kernel/index.ts";
import { devicePlaces, type DeviceSummary, type LegacyEdition } from "../../contracts/transfer.ts";
import {
  ActionRow, AlertBar, asWritten, Button, counted, Disclosure, fill, h, openDialog, pair, PropertyList, sentence, state,
  type Fold, type Host, type Life, type Property, type Words,
} from "../../ui/index.ts";
import { translateHotkeys } from "./commands.ts";
import { Switch } from "./engine.ts";
import { edition } from "./plugins.ts";

export { Switch };

const EDITION_WORDS: Record<LegacyEdition, Words> = {
  team: ["团队版", "Team"],
  personal: ["个人版", "Personal"],
  mixed: ["团队与个人混合", "Team and Personal"],
  none: ["无旧版插件", "None"],
};
const says = {
  title: ["切换 Orbit 插件", "Switch Orbit plugins"], act: ["切换并重新加载", "Switch and reload"],
  reload: ["重新加载 Obsidian", "Reload Obsidian"], close: ["关闭", "Close"],
} as const satisfies Record<string, Words>;
const words = {
  details: ["详细信息", "Details"], shortcuts: ["{count}需要重新设置", "{count} to set again"],
  edition: ["旧版类型", "Legacy edition"], settings: ["设置与草稿", "Settings and drafts"],
  asleep: ["新版首次运行时会读取旧版的设置和草稿，暂不支持的设置保留在原处。", "On its first start Orbit reads the old settings and drafts. Settings it does not support yet stay where they are."],
  awake: ["PDF 导出可读取旧设置，其他未使用的设置和草稿保留在原处。", "PDF export can read its old settings. Other unused settings and drafts stay in place."],
  travels: ["可能同步插件列表的方式", "Ways the plugin list may sync"], noChannel: ["尚未确认", "Not confirmed"],
  list: [
    "{ways}。请勿将插件列表提交到团队仓库。在 Obsidian Sync 中关闭“已启用的社区插件列表”，并检查“已安装的社区插件”。",
    "{ways}. Keep the list out of shared commits. In Obsidian Sync, turn off Active community plugin list and check Installed community plugins.",
  ],
  versions: ["{count}的版本和兼容性", "Versions and compatibility of {count}"], behind: ["{count}，{old} 台仍在使用旧版", "{count}, {old} still on the old version"],
  unread: ["无法核对", "Could not verify"], unreadDevices: ["部分设备的记录无法读取", "Some device records cannot be read"],
  first: ["无法核对，请先检查设备记录", "Check the device records first"], ready: ["可升级", "Ready"], waiting: ["等待更新：{who}", "Waiting for an update: {who}"],
  store: ["存储格式", "Store format"], decision: ["决策格式 2", "Decision format 2"], current: ["当前决策格式", "Current decision format"],
  tie: ["平票拍板人", "Tie-breaker"], maintainers: ["维护者", "Maintainers"], here: ["这台设备", "This device"], build: ["{build} · {is} · 决策格式 {format}", "{build} · {is} · Decision format {format}"],
  unreadable: ["无法读取或保存设置。请检查磁盘空间和文件权限后重试。", "Settings could not be read or saved. Check disk space and file permissions, then try again."],
  retired: ["不支持从 0.0.1 版迁移。", "Version 0.0.1 cannot be migrated."],
  moved: ["插件列表已修改，请重新加载 Obsidian。", "The plugin list has changed. Reload Obsidian."],
} as const satisfies Record<string, Words>;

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
  return { id: "devices", says: problems.length ? words.unreadDevices : fill(old ? words.behind : words.versions, { count, old }), draw: () => h(PropertyList, { label: fill(words.versions, { count }), properties: rows }) };
}

export function switchSummary(params: {
  readonly sleeping: boolean;
  readonly activeOldCount: number;
  readonly installedCount: number;
  readonly hasGit: boolean;
  readonly oldSyncOn: boolean;
  readonly obsidianSyncOn: boolean;
  readonly carrierRunning: boolean;
}): Words {
  const { sleeping, activeOldCount, installedCount, hasGit, oldSyncOn, obsidianSyncOn, carrierRunning } = params;
  if (!sleeping) {
    const syncZh = carrierRunning ? "新版同步正在运行。" : "尚未确认新版同步在运行。";
    const syncEn = carrierRunning ? "Orbit sync is running. " : "No Orbit sync is confirmed running yet. ";
    const tailZh = installedCount > 0
      ? "旧插件保持安装但已停用，笔记和旧文件原样保留。如果以后需要使用旧插件，在“设置 → 第三方插件”中启用它们即可，新版会自动暂停。"
      : "这台设备上没有安装旧版 Orbit 插件。";
    const tailEn = installedCount > 0
      ? "Old plugins stay installed and off; notes and old files were left untouched. To use them again, turn them on in Settings → Community plugins and Orbit will pause."
      : "No old Orbit plugins are installed on this device.";
    return ["正在使用新版 Orbit。" + syncZh + tailZh, "Orbit is running. " + syncEn + tailEn];
  }
  if (activeOldCount === 0) {
    return [
      "收到另一份插件列表，新版 Orbit 已暂停。在重新加载 Obsidian 前，新旧版本都不会运行。",
      "Orbit stopped because another plugin list arrived. Neither the old version nor the new Orbit is running until Obsidian reloads.",
    ];
  }
  const n = activeOldCount;
  const pluginEn = n === 1 ? "1 plugin" : n + " plugins";
  const theseEn = n === 1 ? "this plugin" : "these " + n + " plugins";
  let syncZh: string, syncEn: string;
  if (oldSyncOn && obsidianSyncOn) {
    syncZh = "由 Orbit Sync 和 Obsidian Sync 同步。";
    syncEn = "Orbit Sync and Obsidian Sync send your changes.";
  } else if (oldSyncOn) {
    syncZh = "由 Orbit Sync 同步。";
    syncEn = "and Orbit Sync sends your changes.";
  } else if (hasGit && obsidianSyncOn) {
    syncZh = "由 Obsidian Sync 和 Obsidian Git 同步。";
    syncEn = "with Obsidian Sync and Obsidian Git.";
  } else if (hasGit) {
    syncZh = "由 Obsidian Git 同步。";
    syncEn = "and Obsidian Git backs up your changes.";
  } else if (obsidianSyncOn) {
    syncZh = "由 Obsidian Sync 同步。";
    syncEn = "and Obsidian Sync sends your changes.";
  } else {
    syncZh = "这台设备上没有运行同步服务。";
    syncEn = "with no sync running on this device.";
  }
  const offZh = hasGit ? "这 " + n + " 个插件和 Obsidian Git" : "这 " + n + " 个插件";
  const offEn = hasGit ? theseEn + " and Obsidian Git are" : n === 1 ? "this plugin is" : "these " + n + " plugins are";
  return [
    "现在运行的是旧版：" + n + " 个插件，" + syncZh + "切换后，这台设备会停用" + offZh + "，重新加载并启动新版；笔记、旧设置和快捷键都保持不变。旧插件会保留安装；以后如果还需要使用，在“设置 → 第三方插件”中启用它们即可，新版会自动暂停。",
    "The old version is running: " + pluginEn + ", " + syncEn + " When you switch, " + offEn + " switched off on this device, Obsidian reloads and the new Orbit starts; notes, old settings and hotkeys stay as they are. The old plugins stay installed; if you ever need them again, turn them on in Settings → Community plugins and Orbit will pause.",
  ];
}

export function openSwitch(
  host: Host,
  gate: Switch,
  sleeping: boolean,
  details: () => Promise<{ team: boolean; sync: boolean; git: boolean; policy: boolean }>,
  declaredCommands?: () => readonly string[],
  versions?: () => Promise<DeviceSummary | null>,
) {
  const d = gate.device;
  const summary = (live: readonly string[], activeOldCount: number, installedCount: number, obsidianSyncOn: boolean) => switchSummary({
    sleeping, activeOldCount, installedCount, obsidianSyncOn, hasGit: live.includes("obsidian-git"),
    oldSyncOn: d.oldSyncActive?.() ?? live.includes("orbit-sync"), carrierRunning: Boolean(d.support.carrierRunning?.()),
  });
  const initial = d.live(), intro = state(summary(initial, initial.filter(id => gate.owns(id)).length, gate.installed().length, false));
  const problem = state<Words | null>(null), actionError = state<Words | null>(null), folds = state<readonly Fold[]>([]);
  const busy = state(false), offered = state(false), needsReload = state(false);
  const wordsOf = (error: unknown): Words => {
    if (error instanceof Refusal) return pair(error.says);
    console.error(error);
    return words.unreadable;
  };
  const refresh = async () => {
    if (busy.peek()) return;
    await gate.prepare();
    const installed = gate.installed(), live = d.live(), activeOld = live.filter(id => gate.owns(id));
    const channels = await details();
    intro.value = summary(live, activeOld.length, installed.length, channels.sync);
    const ways = [channels.policy && "Orbit Sync", channels.git && "Git", channels.sync && "Obsidian Sync"].filter(way => way !== false);
    const rows: Property[] = [
      { id: "edition", name: words.edition, draw: EDITION_WORDS[edition(installed, channels.team)] },
      { id: "settings", name: words.settings, draw: sleeping ? words.asleep : words.awake },
      { id: "list", name: words.travels, draw: fill(words.list, { ways: ways.length ? asWritten(ways.join(" / ")) : words.noChannel }) },
    ];
    const liveCmds = d.commands?.() ?? [];
    const known = liveCmds.length ? liveCmds : (declaredCommands?.() ?? []);
    const available = known.length ? new Set(known) : undefined;
    const { map } = await gate.shortcuts();
    const keys = translateHotkeys(map, available);
    const shortcuts: Property[] = [
      ...keys.untranslatable.map(({ oldFullId, says }) => ({ id: oldFullId, name: asWritten(oldFullId), draw: pair(says) })),
      ...keys.conflicts.map(({ targetId, message }, index) => ({ id: `conflict-${index}`, name: asWritten(targetId), draw: pair(message) })),
    ];
    const devices = !sleeping && versions ? await versions() : null;
    folds.value = [
      ...(shortcuts.length ? [{
        id: "shortcuts", says: fill(words.shortcuts, { count: counted(shortcuts.length, "个快捷键", "shortcut", "shortcuts") }),
        draw: () => h(PropertyList, { label: words.details, properties: shortcuts }),
      }] : []),
      { id: "plugins", says: counted(installed.length, "个旧版插件", "legacy plugin", "legacy plugins"), draw: () => h(PropertyList, { label: words.details, properties: rows }) },
      ...(devices ? [devicesFold(devices)] : []),
    ];
    problem.value = null;
    if (!sleeping) return;
    offered.value = false;
    needsReload.value = false;
    if (await gate.unsupported()) problem.value = words.retired;
    else if (!activeOld.length) {
      needsReload.value = true;
      problem.value = words.moved;
    } else {
      await gate.verify();
      offered.value = true;
    }
  };

  const run = async () => {
    if (busy.peek()) return;
    busy.value = true;
    actionError.value = null;
    try { await gate.take(); }
    catch (error) { actionError.value = wordsOf(error); }
    finally { busy.value = false; }
  };
  let watching = false;
  const watch = (life: Life) => {
    watching = true;
    let stop: (() => void) | undefined;
    const update = async () => {
      try { await refresh(); }
      catch (error) { offered.value = false; problem.value = wordsOf(error); }
      if (!life.ended) stop = host.clock.after(1000, () => { if (!life.ended) void update(); });
    };
    life.own(() => stop?.());
    void update();
  };
  openDialog(host.home, host.life, {
    key: "transfer.dialog", title: says.title, width: "medium", start: {},
    draw: form => {
      if (!watching) watch(form.layer.life);
      const warning = actionError.value ?? problem.value;
      return [
        sentence(intro.value, {}),
        warning && h(AlertBar, { tone: "warn", text: warning }),
        folds.value.length > 0 && h(Disclosure, { label: words.details, place: "transfer.details", folds: folds.value }),
        h(ActionRow, { label: says.title, end: [
          h(Button, { key: "close", label: says.close, onPress: () => form.layer.close("done") }),
          sleeping && offered.value && h(Button, { key: "act", label: says.act, tone: "main", onPress: run }),
          sleeping && needsReload.value && h(Button, { key: "reload", label: says.reload, tone: "main", onPress: () => d.reload() }),
        ] }),
      ];
    },
  });
}
