import { Refusal, type Gesture, type Of, type Stay } from "../../kernel/index.ts";
import { devicePlaces, deviceTakers, listRemarks, start, stop, transferStatus, updateRemark, type DeviceSummary, type DeviceTaker, type LegacyEdition, type Taken } from "../../contracts/transfer.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Disclosure, fill, h, openDialog, pair, PropertyList, SettingIntro, SettingSheet, state,
  type From, type Host, type Property, type Words,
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
      ? "旧插件保持安装但已关闭，笔记和旧文件原样保留。如果以后需要使用旧插件，在“设置 → 第三方插件”中开启它们即可，新版会自动暂停。"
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
    "现在运行的是旧版：" + n + " 个插件，" + syncZh + "按下后，这台设备会关闭" + offZh + "，重新加载并启动新版；笔记、旧设置和快捷键都保持不变。旧插件会保留安装；以后如果还需要使用，在“设置 → 第三方插件”里开启它们即可，新版会自动暂停。",
    "The old version is running: " + pluginEn + ", " + syncEn + " When you press, " + offEn + " switched off on this device, Obsidian reloads and the new Orbit starts; notes, old settings and hotkeys stay as they are. The old plugins stay installed; if you ever need them again, turn them on in Settings → Community plugins and Orbit will pause.",
  ];
}

export function openSwitch(
  host: Host,
  gate: Switch,
  sleeping: boolean,
  details: () => Promise<{ team: boolean; sync: boolean; git: boolean; policy: boolean }>,
  declaredCommands?: () => readonly string[],
  versions?: () => Promise<DeviceSummary | null>,
  session?: { readonly stay: Stay; pressed(event: unknown): Gesture | undefined } | undefined,
) {
  const d = gate.device;
  const initialLive = d.live();
  const initialInstalled = gate.installed();
  const initialActiveOld = initialLive.filter(id => gate.owns(id));
  const initialOldSync = d.oldSyncActive ? d.oldSyncActive() : initialLive.includes("orbit-sync");
  const intro = state<Words>(switchSummary({
    sleeping,
    activeOldCount: initialActiveOld.length,
    installedCount: initialInstalled.length,
    hasGit: initialLive.includes("obsidian-git"),
    oldSyncOn: initialOldSync,
    obsidianSyncOn: false,
    carrierRunning: Boolean(d.support.carrierRunning?.()),
  }));
  const problem = state<Words | null>(null);
  const actionError = state<Words | null>(null);
  const info = state<Property[]>([]), devices = state<Property[]>([]);
  const installedCount = state(initialInstalled.length);
  const busy = state(false);
  const offered = state(false);
  const needsReload = state(false);

  const wordsOf = (error: unknown): Words => {
    if (error instanceof Refusal) return [error.says.zh, error.says.en];
    console.error(error);
    return [
      "无法读取或保存设置。请检查磁盘空间和文件权限后重试。",
      "Could not read or save settings. Check disk space and file permissions and try again.",
    ];
  };

  const history = state<Of<typeof transferStatus.output> | null>(null);
  const reviewed = state<Of<typeof listRemarks.output> | null>(null);
  const result = state<Of<typeof start.output> | null>(null);
  const importing = state(false);
  const takers = state<readonly DeviceTaker[]>([]);
  const localResults = state<ReadonlyMap<string, Taken>>(new Map());
  const check = async (after?: NonNullable<Of<typeof listRemarks.output>["next"]>) => {
    if (!session) return;
    const { out } = await session.stay.call(listRemarks, { ...(after && { after }), most: 20 });
    reviewed.value = out;
  };
  const loadHistory = async () => {
    if (!session || sleeping || !session.stay.may(transferStatus, {}).yes) return;
    const { out } = await session.stay.call(transferStatus, {});
    history.value = out;
    if (out.looks) await check();
    else reviewed.value = null;
  };
  const invoke = (work: (from: From) => Promise<void>) => async (from: From) => {
    actionError.value = null;
    try { await work(from); }
    catch (error) { actionError.value = wordsOf(error); }
  };
  const confirm = (event: unknown) => {
    const press = session?.pressed(event);
    if (!press) throw new Refusal("person-only", { zh: "请在本窗口确认。", en: "Confirm in this window." });
    return press;
  };
  const deviceRows = () => !session || sleeping || !history.value?.store ? null : takers.value.map(({ name, take }) => {
    const report = localResults.value.get(take.id);
    return [
      h(Button, { key: take.id, label: pair(name), onPress: invoke(async ({ event }) => {
        const { out } = await session.stay.call(take, {}, { press: confirm(event) });
        localResults.value = new Map(localResults.peek()).set(take.id, out);
      }) }),
      report && h(SettingIntro, { text: fill(["已导入 {n} 项。原文件保持不变。", "Imported {n}. The original files are unchanged."], { n: report.taken }) }),
      ...report?.left.map(({ what, why }) => h(AlertBar, { key: what, tone: "warn", text: fill(["{path}：{reason}", "{path}: {reason}"], { path: asWritten(what), reason: pair(why) }) })) ?? [],
    ];
  });
  const bring = (trial: boolean) => invoke(async ({ event }) => {
    if (!session || importing.peek()) return;
    const press = confirm(event);
    importing.value = true;
    try {
      const { out } = await session.stay.call(start, { trial }, { press });
      result.value = out;
    } finally {
      importing.value = false;
      await loadHistory();
    }
  });
  const historyRows = () => {
    const status = history.value, report = result.value;
    if (!status?.store || !session) return null;
    const notes = reviewed.value;
    const counts = report?.counts ?? status.later[0]?.counts ?? status.first?.counts ?? [];
    const working = importing.value || status.is === "running";
    const text: Words = report
      ? fill(["已检查 {n} 条记录，新增 {added} 条，{issues} 条需要核对。", "Checked {n} records, added {added}. {issues} need review."], {
          n: counts.reduce((n, one) => n + one.seen, 0), added: counts.reduce((n, one) => n + one.added, 0), issues: report.looks,
        })
      : ["检查旧记录，再决定是否导入。旧文件保持原样，重复导入不会新增相同记录。", "Check the old records before importing. The original files stay untouched, and importing again does not duplicate records."];
    return [
      h(SettingIntro, { text }),
      status.waits && h(AlertBar, { tone: "warn", text: [status.waits.zh, status.waits.en] }),
      !status.waits && h(ActionRow, { label: ["导入旧记录", "Import previous records"] },
        working ? h(Button, { label: ["停止导入", "Stop import"], onPress: invoke(async () => {
          await session.stay.call(stop, {});
          await loadHistory();
        }) }) : [
          h(Button, { label: ["只检查", "Check only"], onPress: bring(true) }),
          report && !report.run && h(Button, { label: ["导入旧记录", "Import records"], tone: sleeping && (offered.value || needsReload.value) ? "quiet" : "main", onPress: bring(false) }),
        ]),
      notes && notes.remarks.length > 0 && h(Disclosure, { label: ["需要核对", "Needs review"], place: "transfer.review", folds: [{
        id: "issues", says: fill(["需要核对（{n}）", "Needs review ({n})"], { n: status.looks }),
        draw: () => [
          ...notes.remarks.map(one => [
            h(AlertBar, { key: one.remark, text: [one.says.zh, one.says.en] }),
            one.path && h(SettingIntro, { text: asWritten(one.path + (one.line ? ":" + one.line : "")) }),
            one.words && h(SettingIntro, { text: asWritten(one.words) }),
            one.cut && h(SettingIntro, { text: ["仅显示开头，完整原文在旧文件中。", "Only the beginning is shown. The complete text remains in the old file."] }),
            h(Button, { label: ["已核对，保留原样", "Reviewed, leave unchanged"], onPress: invoke(async () => {
              await session.stay.call(updateRemark, { remark: one.remark });
              await loadHistory();
            }) }),
          ]),
          notes.next && h(Button, { label: ["下一页", "Next page"], onPress: invoke(() => check(notes.next!)) }),
        ],
      }] }),
    ];
  };
  const refresh = async () => {
    if (busy.peek()) return;
    await gate.prepare();
    const installed = gate.installed(), live = d.live();
    const activeOld = live.filter(id => gate.owns(id));
    const hasGit = live.includes("obsidian-git");
    const oldSyncOn = d.oldSyncActive ? d.oldSyncActive() : live.includes("orbit-sync");
    const channels = await details();
    installedCount.value = installed.length;
    intro.value = switchSummary({
      sleeping,
      activeOldCount: activeOld.length,
      installedCount: installed.length,
      hasGit,
      oldSyncOn,
      obsidianSyncOn: channels.sync,
      carrierRunning: Boolean(d.support.carrierRunning?.()),
    });
    const paths = [
      ...(channels.policy ? ["Orbit Sync"] : []),
      ...(channels.git ? ["Git"] : []),
      ...(channels.sync ? ["Obsidian Sync"] : []),
    ];
    const list = paths.join(" / ");
    const rows: Property[] = [
      { id: "edition", name: ["旧版类型", "Legacy edition"], draw: EDITION_WORDS[edition(installed, channels.team)] },
      {
        id: "settings",
        name: ["设置与草稿", "Settings and drafts"],
        draw: sleeping
          ? ["新版首次运行时会读取旧设置和草稿。尚未接入的设置会留在原处。", "Orbit will read old settings and drafts on first start. Settings without a reader will stay in place."]
          : ["旧文件仍在原处。PDF 导出可读取旧设置，其他尚未启用的设置和草稿保留原处。", "PDF export can read its old settings. Other unused settings and drafts stay in place."],
      },
      {
        id: "list",
        name: ["可能传递插件列表的方式", "Possible ways the list travels"],
        draw: [
          (list || "尚未确认") + "。请勿将插件列表提交到团队仓库。在 Obsidian Sync 中关闭“已启用的社区插件列表”，并检查“已安装的社区插件”。",
          (list || "Not confirmed") + ". Keep the list out of shared commits. In Obsidian Sync, turn off Active community plugin list and check Installed community plugins.",
        ],
      },
    ];
    const liveCmds = d.commands?.() ?? [];
    const known = liveCmds.length ? liveCmds : (declaredCommands?.() ?? []);
    const available = known.length ? new Set(known) : undefined;
    const { map } = await gate.shortcuts();
    const keys = translateHotkeys(map, available);
    for (const one of keys.untranslatable) {
      rows.push({ id: one.oldFullId, name: [one.oldFullId, one.oldFullId], draw: [one.says.zh, one.says.en] });
    }
    for (const one of keys.conflicts) {
      rows.push({ id: "conflict-" + rows.length, name: [one.targetId, one.targetId], draw: [one.message.zh, one.message.en] });
    }
    info.value = rows;
    await loadHistory();
    if (!sleeping && versions) {
      const summary = await versions();
      devices.value = summary ? versionRows(summary) : [];
    }
    if (sleeping) {
      offered.value = false;
      needsReload.value = false;
      problem.value = null;
      if (await gate.unsupported()) {
        problem.value = ["不支持旧版 0.0.1。", "Version 0.0.1 is not supported."];
      } else if (activeOld.length === 0) {
        needsReload.value = true;
        problem.value = ["插件列表已更改，请重新加载 Obsidian。", "The plugin list changed. Reload Obsidian."];
      } else {
        try {
          await gate.verify();
          offered.value = true;
        } catch (error) {
          problem.value = wordsOf(error);
        }
      }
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

  const layer = openDialog(host.home, host.life, {
    key: "transfer.dialog",
    title: ["切换 Orbit 插件", "Switch Orbit plugins"],
    width: "medium",
    start: {},
    draw: form => {
      const shownProblem = actionError.value ?? problem.value;
      return h(
        SettingSheet,
        {
          act: h(
            ActionRow,
            { label: ["切换插件", "Switch plugins"] },
            sleeping && offered.value && !needsReload.value && h(Button, {
              label: ["切换并重新加载", "Switch and reload"],
              tone: "main",
              onPress: run,
            }),
            sleeping && needsReload.value && h(Button, {
              label: ["重新加载 Obsidian", "Reload Obsidian"],
              tone: "main",
              onPress: () => d.reload(),
            }),
            h(Button, { label: ["刷新", "Refresh"], tone: "quiet", onPress: async () => {
              try { await refresh(); }
              catch (error) { problem.value = wordsOf(error); }
            } }),
            h(Button, { label: ["关闭", "Close"], tone: "quiet", onPress: () => form.layer.close("done") }),
          ),
        },
        h(SettingIntro, { text: intro.value }),
        shownProblem && h(AlertBar, { tone: "warn", text: shownProblem }),
        historyRows(),
        deviceRows(),
        h(Disclosure, { label: ["详细信息", "Details"], place: "transfer.details", folds: [{
          id: "plugins", says: [installedCount.value + " 个旧插件", installedCount.value + " legacy plugins"],
          draw: () => h(PropertyList, { label: ["接管详情", "Takeover details"], properties: info.value }),
        }, ...devices.value.length ? [{
          id: "devices", says: ["设备与格式兼容性", "Devices and format compatibility"] as Words,
          draw: () => h(PropertyList, { label: ["设备兼容性", "Device compatibility"], properties: devices.value }),
        }] : []] }),
      );
    },
  });

  if (layer && session && !sleeping) {
    let offers: readonly DeviceTaker[] = [];
    const allowed = () => { takers.value = offers.filter(one => session.stay.may(one.take, {}).yes); };
    layer.life.own(session.stay.items(deviceTakers, items => { offers = items.map(item => item.data); allowed(); }));
    layer.life.own(session.stay.rights(allowed));
  }
  if (layer) void refresh().catch(error => { problem.value = wordsOf(error); });
}
