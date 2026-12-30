import { readmePath } from "../../shared/orbit-root.ts";
import { eraseStatus, eraseStatusChanged, pendingErases } from "../../contracts/erase.ts";
import {
  ensureStoreReadme,
  storeLayout,
  storeStatus,
  type StoreLayoutReport,
  type StoreStatusReport,
} from "../../contracts/store.ts";
import type { Name, Of, Screen, Stay } from "../../kernel/index.ts";
import {
  ActionRow,
  asWritten,
  Button,
  Disclosure,
  h,
  list,
  mount,
  sentence,
  SettingSheet,
  state,
  type Words,
} from "../../ui/index.ts";
import { eraseTime } from "../../ui/erase.ts";
import { cancelScheduled } from "./erase/dialog.ts";
import { formatBytes } from "./status.ts";

const pair = ({ zh, en }: Name): Words => [zh, en];

const OWNER_STATES: Readonly<Record<string, Name>> = {
  running: { zh: "运行中", en: "Running" },
  idle: { zh: "已就绪", en: "Ready" },
  off: { zh: "已停用", en: "Disabled" },
  starting: { zh: "正在启动", en: "Starting" },
  stopping: { zh: "正在停止", en: "Stopping" },
  failed: { zh: "启动失败", en: "Failed" },
};

const PLACES: Readonly<Record<"space" | "device", Name>> = {
  space: { zh: "工作空间", en: "Workspace" },
  device: { zh: "这台设备", en: "This device" },
};

function ownerStateLabel(state: string, stay: Stay): string {
  const known = OWNER_STATES[state];
  return known ? stay.say(known) : stay.say({ zh: "状态未知", en: "Unknown status" });
}

interface IssueRow {
  readonly id: string;
  readonly name: string;
  readonly more: string;
}

function collectIssues(report: StoreStatusReport, stay: Stay): IssueRow[] {
  const rows: IssueRow[] = [];
  for (const [i, item] of report.aside.entries()) {
    rows.push({
      id: `aside-${i}`,
      name: stay.say(item.summary),
      more: stay.say(item.action),
    });
  }
  for (const [i, item] of report.missing.entries()) {
    rows.push({
      id: `missing-${i}`,
      name: stay.say(item.summary),
      more: stay.say(item.action),
    });
  }
  for (const [i, item] of report.held.entries()) {
    rows.push({
      id: `held-${i}`,
      name: stay.say(item.summary),
      more: stay.say(item.action),
    });
  }
  if (report.capacity.level !== "ok") {
    rows.push({
      id: "capacity",
      name: stay.say(report.capacity.summary),
      more: stay.say({
        zh: "结束决策与解决评论仍可正常操作。",
        en: "Closing decisions and resolving threads remain available.",
      }),
    });
  }
  for (const col of report.unopenedCollections) {
    const colName = stay.say(col.name);
    const stateLabel = ownerStateLabel(col.ownerState, stay);
    rows.push({
      id: `unopened-${col.id}`,
      name: stay.say({
        zh: `${colName}未就绪（${stateLabel}）`,
        en: `${colName} is not ready (${stateLabel})`,
      }),
      more: col.ownerFailure ?? stay.say({
        zh: "对应模块尚未启用或未完成启动，请在“功能”设置中检查。",
        en: "Its module is disabled or has not started yet. Check it in Features settings.",
      }),
    });
  }
  return rows;
}

export function showStoreDiagnostics(screen: Screen, stay: Stay) {
  mount(screen, stay, () => {
    const status = state<StoreStatusReport | null>(null);
    const layout = state<StoreLayoutReport | null>(null);
    const erase = state<Of<typeof eraseStatus.output> | null>(null);
    const busy = state(false);
    const readmeNote = state<Words | null>(null);

    const refresh = async () => {
      busy.value = true;
      try {
        const [nextStatus, nextLayout, nextErase] = await Promise.all([
          stay.call(storeStatus, {}),
          stay.call(storeLayout, {}),
          stay.call(eraseStatus, {}),
        ]);
        status.value = nextStatus.out;
        layout.value = nextLayout.out;
        erase.value = nextErase.out;
      } finally {
        busy.value = false;
      }
    };

    stay.on(eraseStatusChanged, () => { void refresh(); });
    void refresh();

    return () => {
      const current = status.value;
      const currentLayout = layout.value;
      if (!current || !currentLayout) {
        return sentence(["正在检查存储状态…", "Checking store status…"], {});
      }

      const issues = collectIssues(current, stay);
      const refreshButton = h(Button, {
        label: busy.value ? ["正在检查…", "Checking…"] : ["重新检查", "Recheck"],
        icon: "refresh-cw",
        tone: "main",
        blocked: busy.value ? ["正在检查存储状态", "Checking store status"] : undefined,
        onPress: () => { void refresh(); },
      });

      const readmeButton = h(Button, {
        label: ["生成说明笔记", `Create ${readmePath}`],
        icon: "file-text",
        tone: "quiet",
        onPress: async from => {
          const result = await stay.call(ensureStoreReadme, {}, { press: screen.pressed(from.event) });
          readmeNote.value = result.out.created
            ? [`已创建 ${readmePath}。`, `Created ${readmePath}.`]
            : [`${readmePath} 已存在，未作覆盖。`, `${readmePath} already exists and was left unchanged.`];
        },
      });

      const layoutFacts: Words = [
        `目录：${currentLayout.folder} · ${currentLayout.readiness.ready}/${currentLayout.readiness.total} 类记录可用`,
        `Folder: ${currentLayout.folder} · ${currentLayout.readiness.ready}/${currentLayout.readiness.total} kinds of records available`,
      ];

      const eraseSays = erase.value?.says;
      return [
        h(SettingSheet, { act: refreshButton },
          sentence(pair(current.summary), {}),
          eraseSays && sentence([eraseSays.zh, eraseSays.en], {}, "side"),
          sentence(pair(current.capacity.summary), {}, "side"),
          readmeNote.value && sentence(readmeNote.value, {}, "side"),
        ),
        !!erase.value?.scheduled && [...stay.all(pendingErases)].filter(row => row.scope === "private").map(row =>
          h(ActionRow, { key: row.ticket, label: asWritten(row.label), end: h(Button, {
            label: ["取消定时抹除", "Cancel erasure"], onPress: cancelScheduled(stay, row, event => screen.pressed(event)),
          }) }, sentence(["{item} · 将于 {at} 彻底抹除", "{item} · Erase at {at}"], { item: asWritten(row.label), at: eraseTime(row.eraseAt) }))),
        issues.length > 0 && list({
          label: ["需要关注的存储项目", "Store items needing attention"],
          place: "store.issues",
          rows: issues,
          id: item => item.id,
          name: item => item.name,
          more: item => item.more,
          facts: [],
          empty: ["当前没有存储异常。", "No store issues right now."],
        }),
        h(Disclosure, {
          label: ["布局与记录集目录", "Layout and collection catalog"],
          place: "store.layout",
          folds: [{
            id: "layout",
            says: layoutFacts,
            draw: () => [
              currentLayout.legacyFolders.length > 0 && sentence([
                `检测到旧版目录：${currentLayout.legacyFolders.join("、")}。`,
                `Detected legacy folders: ${currentLayout.legacyFolders.join(", ")}.`,
              ], {}, "side"),
              sentence([
                `日志占用：${formatBytes(current.capacity.totalBytes)}，最大单文件 ${formatBytes(current.capacity.largestBytes)}（${current.capacity.utilizationPercent}%）。`,
                `Log usage: ${formatBytes(current.capacity.totalBytes)}, largest file ${formatBytes(current.capacity.largestBytes)} (${current.capacity.utilizationPercent}%).`,
              ], {}, "side"),
              list({
                label: ["记录集目录", "Collection catalog"],
                place: "store.catalog",
                rows: currentLayout.catalog,
                id: item => item.id,
                name: item => stay.say(item.name),
                more: item => `${stay.say(PLACES[item.place])} · ${ownerStateLabel(item.ownerState, stay)}`,
                facts: [],
                empty: ["尚未声明记录集。", "No collections declared."],
              }),
              readmeButton,
            ],
          }],
        }),
      ];
    };
  });
}
