import { Refusal, type Operation, type Screen, type Stay } from "../../kernel/index.ts";
import { handback, recover, takeover, type LegacyEdition, type PluginListChannel, type TakeoverPhase, type TransferHost } from "../../contracts/transfer.ts";
import {
  ActionRow, AlertBar, Button, component, Disclosure, h, LoadingState, mount, PropertyList, s, SettingIntro,
  SettingSheet, state, type Property, type Words,
} from "../../ui/index.ts";
import { inspectTakeover, type InspectReport } from "./engine.ts";
import { CARRYOVER_SURFACE_TABLE } from "./surface.ts";

const copy = {
  loading: ["正在检查当前插件与同步状态…", "Checking your plugins and sync…"],
  details: ["详细信息", "Details"],
  summaryLabel: ["接管详情", "Takeover details"],
  takeover: ["接管旧版插件", "Take over legacy plugins"],
  handback: ["切回旧版插件", "Switch back to legacy plugins"],
  recoverResume: ["继续完成接管", "Resume takeover"],
  recoverRollback: ["切回旧版插件", "Switch back to legacy plugins"],
  close: ["关闭", "Close"],
  actions: ["操作", "Actions"],
  edition: ["旧版类型", "Legacy edition"],
  phase: ["当前状态", "Status"],
  plugins: ["旧版插件", "Legacy plugins"],
  carrier: ["当前同步通道", "Sync carrier"],
  settings: ["设置与草稿", "Settings and drafts"],
  hotkeys: ["快捷键", "Hotkeys"],
  storeStatus: ["旧记录", "Legacy records"],
  missingFields: ["等待就绪的字段", "Fields not ready yet"],
  listTravel: ["插件列表同步方式", "How the plugin list travels"],
  dev23Peer: ["旧版设备说明", "Devices still on dev.23"],
  settingsCopied: ["已复制，暂未启用（旧笔记属性保持可读）", "Copied, not in use yet (legacy note properties stay readable)"],
  dev23Note: [
    "旧版设备同步来的插件列表不含 Orbit；若收到旧列表，下次启动会重新运行旧版插件（旧快捷键和旧同步仍完好保留），再开启 Orbit 即可。",
    "A plugin list from a dev.23 device does not include Orbit; if one arrives, the next start runs the legacy plugins again (with their hotkeys and sync intact) until you switch Orbit back on.",
  ],
} satisfies Record<string, Words>;

const EDITION_WORDS: Record<LegacyEdition, Words> = {
  team: ["团队版", "Team"],
  personal: ["个人版", "Personal"],
  mixed: ["团队与个人混合", "Team and Personal"],
  none: ["无旧版插件", "None"],
};

const STORE_WORDS: Record<"pending" | "partial" | "done", Words> = {
  pending: ["尚未导入", "Not imported yet"],
  partial: ["部分导入（等待其余字段）", "Partially imported (waiting for remaining fields)"],
  done: ["已全部导入", "Imported"],
};

const PLUGIN_NAMES: Record<string, Words> = {
  "orbit-sync": ["旧版同步（Orbit Sync）", "Orbit Sync"],
  "orbit-identity": ["旧版身份（Orbit Identity）", "Orbit Identity"],
  "orbit-board": ["旧版看板（Orbit Board）", "Orbit Board"],
  "orbit-decisions": ["旧版决策（Orbit Decisions）", "Orbit Decisions"],
  "orbit-comments": ["旧版评论（Orbit Comments）", "Orbit Comments"],
  "orbit-notify": ["旧版通知（Orbit Notify）", "Orbit Notify"],
  "orbit-projects": ["旧版项目（Orbit Projects）", "Orbit Projects"],
  "orbit-personal": ["个人版核心（Orbit Personal）", "Orbit Personal"],
  "orbit-split-explorer": ["旧版分栏（Orbit Split）", "Orbit Split"],
  "orbit-tweet-card": ["旧版卡片（Orbit Cards）", "Orbit Cards"],
  "orbit-diagrams": ["旧版图表（Orbit Diagrams）", "Orbit Diagrams"],
  "orbit-pdf": ["旧版 PDF 导出", "Orbit PDF"],
};

const REASON_WORDS: Record<string, Words> = {
  "unsaved-work": ["有未保存的内容", "has unsaved work"],
  "sync-in-flight": ["正在同步", "is syncing"],
  "active-hold": ["正在等待一项操作完成", "is holding sync for an operation"],
};

function phaseWords(phase: TakeoverPhase): Words {
  if (phase === "idle") return ["未开始接管", "Not started"];
  if (phase === "taken-over") return ["已由新版 Orbit 运行", "Running on new Orbit"];
  if (phase === "handed-back") return ["已切回旧版插件", "Switched back to legacy plugins"];
  if (phase === "rolled-back") return ["已回滚到旧版插件", "Returned to legacy plugins"];
  if (phase === "handback-in-progress") return ["正在切回旧版插件", "Switching back to legacy plugins"];
  return ["上次接管在中途停下", "Paused halfway"];
}

function carrierSentence(report: InspectReport): Words {
  if (report.phase === "taken-over") {
    if (report.carrier.active && report.carrier.kind === "git") return ["现在由新版 Orbit 通过 Git 同步到其他设备。", "Orbit is carrying your work to other devices over Git."];
    if (report.carrier.active && report.carrier.kind === "obsidian-sync") return ["现在由 Obsidian Sync 同步到其他设备。", "Obsidian Sync is carrying your work to other devices."];
    return ["当前没有运行中的跨设备同步，改动暂只留在本机。", "No sync carrier is running right now; changes stay on this device."];
  }
  const legacy = report.readiness.legacyCarrier;
  if (legacy === "orbit-sync") return ["现在由旧版 Orbit Sync 同步到其他设备。", "Legacy Orbit Sync is carrying your work to other devices."];
  if (legacy === "obsidian-git") return ["现在由 Obsidian Git 同步到其他设备。", "Obsidian Git is carrying your work to other devices."];
  if (legacy === "both") return ["现在由旧版 Orbit Sync 和 Obsidian Git 同步到其他设备。", "Legacy Orbit Sync and Obsidian Git are carrying your work to other devices."];
  if (report.carrier.active && report.carrier.kind === "obsidian-sync") return ["现在由 Obsidian Sync 同步到其他设备。", "Obsidian Sync is carrying your work to other devices."];
  return ["此仓库目前仅在本机保存，没有启用跨设备同步。", "This vault is kept on this device only, with no sync enabled."];
}

function carrierLabel(report: InspectReport): Words {
  if (report.phase === "taken-over") {
    if (report.carrier.active && report.carrier.kind === "git") return ["新版 Orbit Git 同步", "Orbit Git sync"];
    if (report.carrier.active && report.carrier.kind === "obsidian-sync") return ["Obsidian Sync", "Obsidian Sync"];
    return ["未运行", "None running"];
  }
  const legacy = report.readiness.legacyCarrier;
  if (legacy === "orbit-sync") return ["旧版 Orbit Sync", "Legacy Orbit Sync"];
  if (legacy === "obsidian-git") return ["Obsidian Git", "Obsidian Git"];
  if (legacy === "both") return ["旧版 Orbit Sync 与 Obsidian Git", "Legacy Orbit Sync and Obsidian Git"];
  if (report.carrier.active && report.carrier.kind === "obsidian-sync") return ["Obsidian Sync", "Obsidian Sync"];
  return ["仅本机", "This device only"];
}

function threeSentences(report: InspectReport): Words {
  let runs: Words;
  if (report.detection.installed.length === 0) {
    runs = ["现在运行的是新版 Orbit，此仓库没有旧版插件。", "The new Orbit is running; no legacy plugins are installed here."];
  } else if (report.interrupted) {
    runs = ["上次接管在中途停下，部分步骤尚未完成。", "The last takeover stopped halfway before finishing."];
  } else if (report.phase === "taken-over") {
    runs = ["现在运行的是新版 Orbit，旧版插件已停用。", "The new Orbit is running now and legacy plugins are off."];
  } else {
    const n = report.detection.enabled.length;
    runs = [`现在运行的是 ${n} 个旧版插件，新版 Orbit 尚未接管。`, `${n} legacy plugins are running now; Orbit has not taken over yet.`];
  }
  const sync = carrierSentence(report);
  const back: Words = report.phase === "taken-over" || report.interrupted
    ? ["旧版插件、旧快捷键和旧记录都原样保留，点下方按钮随时可以切回。", "Your legacy plugins, hotkeys, and records are intact; use the button below to switch back."]
    : ["接管不会删除任何旧插件或旧记录，之后随时可以回到这里切回旧版。", "Nothing of your old plugins or records is deleted, and you can switch back here at any time."];
  return [`${runs[0]}${sync[0]}${back[0]}`, `${runs[1]} ${sync[1]} ${back[1]}`];
}

function listTravelWords(channels: readonly PluginListChannel[]): Words {
  const zh: string[] = [];
  const en: string[] = [];
  if (channels.includes("orbit-sync")) {
    zh.push("Orbit Sync 团队设置（还有旧版设备时请勿推送精简后的插件列表）");
    en.push("Orbit Sync team settings (keep the shortened plugin list local while dev.23 devices remain)");
  }
  if (channels.includes("obsidian-sync-list")) {
    const alsoInstalled = channels.includes("obsidian-sync-plugins");
    zh.push(alsoInstalled
      ? "Obsidian Sync 已同时开启“已启用插件列表”与“已安装插件”，旧版设备会一起收到新版 Orbit"
      : "Obsidian Sync 开启了“已启用插件列表”；请先关闭此项，或同时开启“已安装插件”");
    en.push(alsoInstalled
      ? "Obsidian Sync syncs both Active community plugin list and Installed community plugins"
      : "Obsidian Sync has Active community plugin list on; turn it off (or also turn on Installed community plugins) while dev.23 devices remain");
  }
  if (channels.includes("git")) {
    zh.push("Git 仓库（请保持插件列表文件不被提交到共享分支）");
    en.push("Git repository (keep the active plugin list out of shared commits while dev.23 devices remain)");
  }
  if (zh.length === 0) return ["仅留在本机", "Stays on this device only"];
  return [zh.join("；"), en.join("; ")];
}

function formatBusyWarnings(warnings: readonly string[]): Words {
  const zhParts: string[] = [];
  const enParts: string[] = [];
  for (const line of warnings) {
    const [rawId, rawReason] = line.split(":").map(s => s.trim());
    const plugin = (rawId && PLUGIN_NAMES[rawId]) || [rawId || "旧版插件", rawId || "Legacy plugin"];
    const reason = (rawReason && REASON_WORDS[rawReason]) || [rawReason || "正在忙碌", rawReason || "is busy"];
    zhParts.push(`${plugin[0]}${reason[0]}`);
    enParts.push(`${plugin[1]} ${reason[1]}`);
  }
  return [`暂时无法继续：${zhParts.join("；")}。请先保存或等同步完成后再试。`, `Cannot continue yet: ${enParts.join("; ")}. Save or wait for sync to finish, then try again.`];
}

function formatError(error: unknown): Words {
  if (error instanceof Refusal) {
    const detail = error.detail as { warnings?: readonly string[] } | undefined;
    if (error.code === "busy" && detail?.warnings?.length) return formatBusyWarnings(detail.warnings);
    if (error.code === "no-carrier") return ["新版同步通道尚未运行，接管保持关闭。", "No Orbit sync carrier is running yet; takeover stays closed."];
    if (error.code === "not-ready") return ["仍有旧版任务或项目字段尚未就绪，暂不能执行完整接管。", "Some legacy task or project fields are not ready yet."];
    if (error.code === "unsupported") return ["检测到不受支持的 0.0.1 旧仓库，已停止接管。", "Detected an unsupported 0.0.1 legacy vault; takeover stopped."];
    if (typeof error.says === "string") return [error.says, error.says];
    return [error.says.zh, error.says.en];
  }
  const msg = error instanceof Error ? error.message : String(error);
  return [`操作未能完成：${msg}`, `Action could not finish: ${msg}`];
}

export const TransferDialogView = component({
  id: "transfer-dialog-view",
  name: ["旧版插件接管", "Legacy plugin takeover"],
  purpose: ["用日常语言说明当前运行的插件、同步通道和切回方法，并提供操作按钮。", "Explains in plain words what runs now, who syncs, and how to switch back, with actions."],
  props: {
    screen: s.own<Screen>(),
    stay: s.own<Stay>(),
    host: s.own<TransferHost>(),
    onChanged: s.act(),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { screen, stay, host, onChanged } = ui.props.peek();
  const report = state<InspectReport | null>(null);
  const busy = state(false);
  const refusal = state<Words | null>(null);

  const refresh = async () => {
    report.value = await inspectTakeover(host);
  };
  void refresh();

  const runAction = async (work: () => Promise<unknown>) => {
    if (busy.peek()) return;
    busy.value = true;
    refusal.value = null;
    try {
      await work();
      onChanged();
      await refresh();
    } catch (error) {
      refusal.value = formatError(error);
      await refresh();
    } finally {
      busy.value = false;
    }
  };

  return () => {
    const current = report.value;
    if (!current) return h(LoadingState, { label: copy.loading });

    const beforeTakeover = current.phase !== "taken-over" && current.detection.installed.length > 0;
    const copiedCount = CARRYOVER_SURFACE_TABLE.filter(row => row.reader === null).length;
    const readCount = CARRYOVER_SURFACE_TABLE.filter(row => row.reader !== null).length;

    const properties: Property[] = [
      { id: "edition", name: copy.edition, draw: EDITION_WORDS[current.edition] },
      { id: "phase", name: copy.phase, draw: phaseWords(current.phase) },
      { id: "plugins", name: copy.plugins, draw: [`已安装 ${current.detection.installed.length} 个，运行中 ${current.detection.enabled.length} 个`, `${current.detection.installed.length} installed, ${current.detection.enabled.length} running`] },
      { id: "carrier", name: copy.carrier, draw: carrierLabel(current) },
      { id: "settings", name: copy.settings, draw: [`${copiedCount} 项已复制（暂未启用），${readCount} 项保持可读`, `${copiedCount} copied (not in use yet), ${readCount} readable`] },
      { id: "hotkeys", name: copy.hotkeys, draw: [`可平移 ${current.hotkeysPreview.translated.length} 条，无对应新命令 ${current.hotkeysPreview.untranslatable.length} 条`, `${current.hotkeysPreview.translated.length} mapped, ${current.hotkeysPreview.untranslatable.length} without a direct command`] },
      { id: "store", name: copy.storeStatus, draw: STORE_WORDS[current.storeStatus] },
      ...(current.readiness.missing.length > 0
        ? [{ id: "missing", name: copy.missingFields, draw: [current.readiness.missing.map(f => f.name.zh).join("、"), current.readiness.missing.map(f => f.name.en).join(", ")] as Words }]
        : []),
      ...(beforeTakeover
        ? [
            { id: "list-travel", name: copy.listTravel, draw: listTravelWords(current.listChannels) },
            { id: "dev23-peer", name: copy.dev23Peer, draw: copy.dev23Note },
          ]
        : []),
    ];

    const callOp = <I,>(op: Operation<I, unknown, unknown>, input: I) => (from: { readonly event: unknown }) =>
      runAction(async () => { await stay.call(op, input, { press: screen.pressed(from.event) }); });

    const actions = [
      ...(current.interrupted
        ? [
            h(Button, { key: "resume", label: copy.recoverResume, tone: "main", onPress: callOp(recover, { mode: "resume" }) }),
            h(Button, { key: "rollback", label: copy.recoverRollback, tone: "quiet", onPress: callOp(recover, { mode: "rollback" }) }),
          ]
        : current.phase === "taken-over"
          ? [h(Button, { key: "handback", label: copy.handback, tone: "main", onPress: callOp(handback, {}) })]
          : current.detection.installed.length > 0 && !current.detection.preflightBlocked && current.readiness.offered
            ? [h(Button, { key: "takeover", label: copy.takeover, tone: "main", onPress: callOp(takeover, { allowPartial: false }) })]
            : []),
      h(Button, { key: "close", label: copy.close, tone: "quiet", onPress: () => screen.close() }),
    ];

    const banner: { tone: "crit" | "warn" | "ink"; text: Words } | null = refusal.value
      ? { tone: "crit", text: refusal.value }
      : current.detection.preflightBlocked
        ? { tone: "crit", text: [current.message.zh, current.message.en] }
        : beforeTakeover && !current.readiness.offered
          ? { tone: "warn", text: [current.readiness.summary.zh, current.readiness.summary.en] }
          : null;

    return h(
      SettingSheet,
      { act: h(ActionRow, { label: copy.actions }, ...actions) },
      h(SettingIntro, { text: threeSentences(current) }),
      banner && h(AlertBar, { tone: banner.tone, text: banner.text }),
      h(
        Disclosure,
        {
          title: copy.details,
          summary: [`${current.detection.installed.length} 个旧插件`, `${current.detection.installed.length} legacy plugins`],
        },
        h(PropertyList, { label: copy.summaryLabel, properties }),
      ),
    );
  };
});

export const drawTransferDialog = (host: TransferHost, onChanged: () => void) =>
  (screen: Screen, stay: Stay) => {
    mount(screen, stay, () => h(TransferDialogView, { screen, stay, host, onChanged }));
  };
