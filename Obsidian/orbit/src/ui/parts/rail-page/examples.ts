import { createElement } from "preact";
import { state, type Example } from "../../component.ts";
import { EditableWord } from "../editable-word/editable-word.ts";
import { Segmented } from "../segmented/segmented.ts";
import { sentence } from "../sentence-pattern/sentence-pattern.ts";
import { RailPage, type RailPageEntry } from "./rail-page.ts";

const nothing = () => {};
const syncMode = state("both");
const interval = state("每隔 20 秒");
const textWidth = state("920 px");
const desktopActive = state("sync");
const narrowActive = state("general");
const searchQuery = state("GitHub");
const offActive = state("cards");
const loadingActive = state("team");

const settingsPages: readonly RailPageEntry[] = [
  {
    id: "general",
    section: ["工作空间", "Workspace"],
    icon: "settings-2",
    title: ["通用", "General"],
    summary: ["界面语言、工作空间外观与阅读排版。", "Interface language, Orbit look, and reading width."],
    items: [
      {
        id: "text-width",
        label: ["正文默认宽度", "Default text width"],
        summary: ["控制笔记与看板正文的舒适阅读列宽。", "Sets the comfortable reading column width for notes and boards."],
        keywords: ["zwkd", "zhengwenkuandu", "width", "reading"],
        scope: "device",
        draw: () => sentence(["正文保持在 {width} 宽。", "Body text stays {width} wide."], {
          width: createElement(EditableWord, {
            name: ["正文宽度", "Text width"],
            value: [textWidth.value, textWidth.value],
            change: { turn: () => { textWidth.value = textWidth.value === "920 px" ? "1120 px" : "920 px"; } },
          }),
        }, "side"),
      },
    ],
  },
  {
    id: "sync",
    section: ["同步与文件", "Sync & Files"],
    icon: "refresh-cw",
    title: ["同步与备份", "Sync and backup"],
    summary: ["选择设备间如何保持一致，以及是否实时备份到 GitHub。", "Choose how devices stay in step and whether edits back up live to GitHub."],
    items: [
      {
        id: "sync-method",
        label: ["同步方式", "Sync method"],
        summary: ["决定多台设备如何交换改动。", "Chooses what carries vault changes between devices."],
        keywords: ["backup", "github", "obsidian sync", "tb"],
        scope: "device",
        draw: () => createElement(Segmented, {
          label: ["同步方式", "Sync method"],
          value: syncMode,
          along: "column",
          options: [
            { id: "obsidian-sync", label: ["Obsidian Sync", "Obsidian Sync"], note: ["由 Obsidian Sync 同步文件与记录", "Carries notes and records via Obsidian Sync"] },
            { id: "both", label: ["Obsidian Sync 与 Git 备份", "Obsidian Sync + Git backup"], note: ["设备间用 Obsidian Sync，并实时备份到 GitHub", "Syncs devices via Obsidian Sync and backs up live to GitHub"] },
            { id: "none", label: ["仅保留在这台设备", "This device only"] },
          ],
        }),
      },
      {
        id: "git-interval",
        label: ["检查远程间隔", "Remote check interval"],
        summary: ["比默认值更频繁地检查 GitHub 远程提交。", "Checks the GitHub remote more often than default."],
        keywords: ["git", "fetch", "interval", "backup github"],
        scope: "device",
        modified: true,
        advanced: true,
        onReset: () => { interval.value = "每隔 30 秒"; },
        draw: () => sentence(["{secs}检查一次远程。", "Checks remote {secs}."], {
          secs: createElement(EditableWord, {
            name: ["检查间隔", "Check interval"],
            value: [interval.value, interval.value === "每隔 20 秒" ? "every 20 s" : "every 30 s"],
            change: { turn: () => { interval.value = interval.value === "每隔 20 秒" ? "每隔 30 秒" : "每隔 20 秒"; } },
          }),
        }, "side"),
      },
      {
        id: "remote-probe",
        label: ["拉取前先问 GitHub", "Check GitHub before pulling"],
        summary: ["避免离线时触发无效拉取。", "Avoids stale pulls while offline."],
        scope: "team",
        locked: ["由维护者林澈为团队锁定开启。", "Locked on for the team by maintainer Lin Che."],
        advanced: true,
        draw: () => createElement(EditableWord, {
          name: ["拉取前先问 GitHub", "Check GitHub before pulling"],
          value: ["已开启", "Enabled"],
          locked: ["由维护者林澈锁定", "Locked by maintainer Lin Che"],
          change: { turn: nothing },
        }),
      },
    ],
  },
  {
    id: "cards",
    section: ["工作与写作", "Work & Writing"],
    icon: "globe",
    title: ["网页卡片", "Link cards"],
    summary: ["在笔记中将网页链接渲染为可读摘要卡片。", "Renders external URLs as readable summary cards inside notes."],
    off: {
      reason: ["网页卡片模块已停用。", "Link cards is switched off."],
      detail: ["笔记里已缓存的离线卡片依然正常显示，启用后将恢复自动抓取。", "Cached offline cards stay visible; enabling resumes fetching."],
      enableLabel: ["启用网页卡片", "Enable Link cards"],
      onEnable: nothing,
    },
    items: [
      {
        id: "cards-enabled",
        label: ["自动抓取网页卡片", "Fetch web link cards"],
        symptoms: [["网页卡片不出来", "Link cards not showing"]],
        keywords: ["card", "link", "wykp"],
        scope: "device",
        draw: () => sentence(["当前在本机停用。", "Currently off on this device."], {}, "side"),
      },
    ],
  },
  {
    id: "team",
    section: ["Agent 与团队", "Agents & Team"],
    icon: "users",
    title: ["团队与权限", "Team and permissions"],
    summary: ["成员名单、维护者规则与受保护的文件夹。", "Member roster, maintainer policies, and protected folders."],
    teamOnly: true,
    loading: true,
    items: [],
  },
];

export const examples: readonly Example[] = [
  {
    name: ["宽屏设置导航页（同步与备份与高级区）", "Wide settings rail page (Sync and backup + Advanced)"],
    shows: ["desktop", "advanced"],
    draw: () => createElement(RailPage, {
      label: ["Orbit 设置", "Orbit Settings"],
      pages: settingsPages,
      active: desktopActive,
    }),
  },
  {
    name: ["窄屏 360 px 目录与二级页返回", "Narrow 360 px index and slide-in sub-page"],
    shows: ["narrow"],
    draw: () => createElement("div", { class: "orbit", style: { inlineSize: "min(360px, 100%)", maxInlineSize: "360px" } },
      createElement(RailPage, {
        label: ["Orbit 设置", "Orbit Settings"],
        pages: settingsPages,
        active: narrowActive,
      })),
  },
  {
    name: ["全局搜索高亮命中与快捷跳转", "Global search highlighting matches and jump to page"],
    shows: ["search"],
    draw: () => createElement(RailPage, {
      label: ["Orbit 设置", "Orbit Settings"],
      pages: settingsPages,
      query: searchQuery,
    }),
  },
  {
    name: ["模块停用时的清晰说明与启用出口", "Disabled module page with safe enable exit"],
    shows: ["off"],
    draw: () => createElement(RailPage, {
      label: ["Orbit 设置", "Orbit Settings"],
      pages: settingsPages,
      active: offActive,
    }),
  },
  {
    name: ["加载中的导航页，不发生跳动", "Loading rail page without layout jump"],
    shows: ["loading"],
    draw: () => createElement(RailPage, {
      label: ["Orbit 设置", "Orbit Settings"],
      pages: settingsPages,
      active: loadingActive,
    }),
  },
];
