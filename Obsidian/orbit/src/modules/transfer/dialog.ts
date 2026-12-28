import type { Screen, Stay } from "../../kernel/index.ts";
import type { TransferHost } from "../../contracts/transfer.ts";
import {
  ActionRow, AlertBar, Button, component, h, LoadingState, mount, PropertyList, s, SettingIntro, SettingSheet, state,
  type Property, type Words,
} from "../../ui/index.ts";
import { inspectTakeover, recoverTakeover, runHandback, runTakeover, type InspectReport } from "./engine.ts";

const copy = {
  loading: ["正在检查旧版插件…", "Checking legacy plugins…"],
  noLegacy: ["未在此仓库中检测到旧版 Orbit 插件。", "No legacy Orbit plugins were found in this vault."],
  summaryLabel: ["旧版插件接管概览", "Legacy plugin takeover summary"],
  takeover: ["接管旧版插件（保留原文件）", "Take over legacy plugins (keep originals)"],
  handback: ["切回旧版插件", "Hand back to legacy plugins"],
  recoverResume: ["继续上次中断的接管", "Resume interrupted takeover"],
  recoverRollback: ["回滚到旧版插件", "Roll back to legacy plugins"],
  close: ["关闭", "Close"],
  actions: ["接管操作", "Takeover actions"],
  edition: ["旧版类型", "Legacy edition"],
  phase: ["当前状态", "Status"],
  installed: ["已安装旧插件", "Installed legacy plugins"],
  enabled: ["当前运行中", "Currently enabled"],
  hotkeys: ["可转换快捷键", "Translatable hotkeys"],
  untranslatable: ["无对应新命令", "Untranslatable hotkeys"],
  missingFields: ["尚未就绪字段", "Missing target fields"],
  storeStatus: ["旧记录迁移", "Legacy record import"],
} satisfies Record<string, Words>;

export const TransferDialogView = component({
  id: "transfer-dialog-view",
  name: ["旧版插件接管", "Legacy plugin takeover"],
  purpose: ["展示旧版插件检测结果、接管预览、中断恢复与切回操作。", "Shows legacy plugin discovery, takeover preview, recovery, and handback actions."],
  props: {
    screen: s.own<Screen>(),
    host: s.own<TransferHost>(),
    onChanged: s.act(),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { screen, host, onChanged } = ui.props.peek();
  const report = state<InspectReport | null>(null);
  const busy = state(false);

  const refresh = async () => {
    report.value = await inspectTakeover(host);
  };
  void refresh();

  const runAction = async (work: () => Promise<unknown>) => {
    if (busy.peek()) return;
    busy.value = true;
    try {
      await work();
      onChanged();
      await refresh();
    } finally {
      busy.value = false;
    }
  };

  return () => {
    const current = report.value;
    if (!current) return h(LoadingState, { label: copy.loading });

    const alertTone = current.detection.preflightBlocked ? "crit" : current.interrupted || !current.readiness.offered ? "warn" : "ink";
    const properties: Property[] = [
      { id: "edition", name: copy.edition, draw: current.edition },
      { id: "phase", name: copy.phase, draw: current.phase },
      { id: "installed", name: copy.installed, draw: String(current.detection.installed.length) },
      { id: "enabled", name: copy.enabled, draw: String(current.detection.enabled.length) },
      { id: "hotkeys", name: copy.hotkeys, draw: String(current.hotkeysPreview.translated.length) },
      { id: "untranslatable", name: copy.untranslatable, draw: String(current.hotkeysPreview.untranslatable.length) },
      { id: "store", name: copy.storeStatus, draw: current.storeStatus },
      ...(current.readiness.missing.length > 0
        ? [{ id: "missing", name: copy.missingFields, draw: current.readiness.missingIds.join(", ") }]
        : []),
    ];

    const actions = [
      ...(current.interrupted
        ? [
            h(Button, { key: "resume", label: copy.recoverResume, tone: "main", onPress: () => runAction(() => recoverTakeover(host, { mode: "resume" })) }),
            h(Button, { key: "rollback", label: copy.recoverRollback, tone: "quiet", onPress: () => runAction(() => recoverTakeover(host, { mode: "rollback" })) }),
          ]
        : current.phase === "taken-over"
          ? [h(Button, { key: "handback", label: copy.handback, tone: "main", onPress: () => runAction(() => runHandback(host)) })]
          : current.detection.installed.length > 0 && !current.detection.preflightBlocked && current.readiness.offered
            ? [h(Button, { key: "takeover", label: copy.takeover, tone: "main", onPress: () => runAction(() => runTakeover(host, { allowPartial: false })) })]
            : []),
      h(Button, { key: "close", label: copy.close, tone: "quiet", onPress: () => screen.close() }),
    ];

    return h(
      SettingSheet,
      { act: h(ActionRow, { label: copy.actions }, ...actions) },
      h(SettingIntro, { text: [current.message.zh, current.message.en] }),
      h(AlertBar, {
        tone: alertTone,
        text: current.detection.installed.length === 0
          ? copy.noLegacy
          : [current.readiness.summary.zh, current.readiness.summary.en],
      }),
      h(PropertyList, { label: copy.summaryLabel, properties }),
    );
  };
});

export const drawTransferDialog = (host: TransferHost, onChanged: () => void) =>
  (screen: Screen, stay: Stay) => {
    mount(screen, stay, () => h(TransferDialogView, { screen, host, onChanged }));
  };
