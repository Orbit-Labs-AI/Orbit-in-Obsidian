import { createElement } from "preact";
import { component, state } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";
import { fill, inLanguage, type Language, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { Segmented, type Option } from "../segmented/segmented.ts";
import { TextField } from "../text-field/text-field.ts";
import { Wizard, type WizardStep } from "../wizard/wizard.ts";

export type FirstStartMode = "takeover" | "personal" | "team";
export type FirstStartSync = "obsidian-sync" | "both" | "git" | "none";
export type FirstStartLook = "obsidian" | "orbit";

export type FirstStartResult = {
  readonly mode: FirstStartMode;
  readonly language: Language;
  readonly look: FirstStartLook;
  readonly sync: FirstStartSync;
  readonly usageData: boolean;
  readonly modules: readonly string[];
  readonly alias?: string | undefined;
};

export type FirstStartModule = {
  readonly id: string;
  readonly label: Words;
  readonly note: Words;
  readonly enabled: boolean;
};

const DEFAULT_MODULES: readonly FirstStartModule[] = [
  { id: "board", label: ["任务与看板", "Tasks and board"], note: ["用目录、表格、分列或依赖图管理任务", "Manage tasks across contents, table, columns, and graph"], enabled: true },
  { id: "split", label: ["分栏视图", "Split view"], note: ["按分区整理文件列表", "Organize the file list into clean sections"], enabled: true },
  { id: "export", label: ["导出 PDF 与 Word", "Export PDF and Word"], note: ["把笔记直接导出为可分发文档", "Export notes into clean PDF or Word files"], enabled: true },
  { id: "agent", label: ["内置 Agent（AlphainO）", "Built-in Agent (AlphainO)"], note: ["在笔记与讨论中随时调用自己的 Agent", "Call your own agent inside notes and threads"], enabled: true },
];

export const FirstStart = component({
  id: "first-start",
  name: ["首次启动", "First start"],
  purpose: ["只问程序自己查不到的事：旧版插件一键接管，或两步完成个人/团队工作空间起步；没有欢迎页，也没有功能导览。", "Asks only what the program cannot detect: one-step takeover from old plugins, or a 2-step personal/team setup with zero welcome wall or tour."],
  props: {
    detected: s.preset(s.choice("takeover", "personal", "team"), "personal"),
    platform: s.preset(s.choice("computer", "phone"), "computer"),
    untouchedLook: s.preset(s.flag(), true),
    oldPluginCount: s.preset(s.number({ min: 0 }), 0),
    oldEdition: s.preset(s.choice("team", "personal"), "team"),
    detectedAccount: s.optional(s.text()),
    modules: s.optional(s.own<readonly FirstStartModule[]>()),
    onTestBanner: s.optional(s.act()),
    onUsageDataChange: s.optional(s.act<[enabled: boolean]>()),
    onComplete: s.act<[result: FirstStartResult]>(),
    onSkip: s.optional(s.act()),
  },
  words: {
    label: ["首次启动设置", "First start setup"],
    takeoverTitle: ["接管旧版 Orbit 插件", "Switch to the unified Orbit plugin"],
    takeoverSummary: ["检测到 {count} 个旧版 {edition}插件。你的设置、快捷键和已有记录会自动带入，随时可以恢复原状。", "Found {count} old Orbit {edition} plugins. Your settings, hotkeys, and records carry over automatically and can be restored anytime."],
    takeoverBtn: ["切换到 Orbit", "Switch to Orbit"],
    notNow: ["暂不切换", "Not now"],
    teamEdition: ["团队", "Team"],
    personalEdition: ["个人", "Personal"],
    step1Title: ["语言、外观与同步", "Language, look, and sync"],
    step2Title: ["启用常用功能", "Starting modules"],
    teamStep1Title: ["确认你的身份", "Confirm your identity"],
    teamStep2Title: ["同步与通知", "Sync and notifications"],
    languageLabel: ["界面语言", "Interface language"],
    lookLabel: ["外观", "Appearance"],
    syncLabel: ["同步方式", "Sync method"],
    syncOtherTypes: ["请在这台设备的 Obsidian Sync 设置中开启「同步所有其他类型」，以便记录文件正常同步。", "Turn on “Sync all other types” in Obsidian Sync on this device so record files stay in step."],
    phoneNoGit: ["Git 实时备份仅在电脑端运行，手机端通过 Obsidian Sync 保持同步。", "Git live backup runs on computers only; phones stay in step with Obsidian Sync."],
    usageTitle: ["匿名使用数据", "Anonymous usage data"],
    usageNote: ["默认开启，仅上报性能与错误计数，绝不包含笔记正文、标题、路径或名字，改动立即生效。", "On by default; sends performance and error counts only — never note text, titles, paths, or names. Takes effect at once."],
    switchToTeam: ["正在加入团队空间？切换到团队起步", "Joining a team workspace? Switch to team setup"],
    switchToPersonal: ["只是自己使用？切换到个人空间", "Working alone? Switch to personal workspace"],
    accountLine: ["已检测到 GitHub 账号：{account}", "Detected GitHub account: {account}"],
    aliasLabel: ["成员别名", "Member alias"],
    aliasRequired: ["请填写让团队成员认出你的名字。", "Enter a display name for your team workspace."],
    testBanner: ["测试系统通知", "Test system banner"],
    openVault: ["开始使用", "Open vault"],
    startTeam: ["进入团队空间", "Start"],
    on: ["已开启", "On"],
    off: ["已关闭", "Off"],
  },
  role: "region",
  keys: [
    { press: "Mod+Enter", does: ["进入下一步或完成起步", "Advances or completes setup"] },
    { press: "Escape", does: ["暂不设置并按默认进入仓库", "Skips setup with safe defaults"] },
  ],
  states: {
    takeover: ["旧版插件一键接管（单步）", "One-step upgrade takeover"],
    personal: ["全新个人空间（两步，无团队术语）", "Fresh personal workspace (2 steps, zero team jargon)"],
    team: ["团队空间接入", "Team workspace setup"],
    phone: ["手机端隐藏电脑专属 Git 选项", "Phone view hiding computer-only Git options"],
  },
}, ui => {
  const initial = ui.props.peek();
  const mode = state<FirstStartMode>(initial.detected);
  const stepIndex = state(0);
  const language = state<string>(ui.host.language.peek());
  const look = state<string>(initial.untouchedLook ? "orbit" : "obsidian");
  const sync = state<string>(initial.platform === "phone" ? "obsidian-sync" : initial.detected === "team" ? "both" : "obsidian-sync");
  const usageData = state(true);
  const alias = state(initial.detectedAccount ?? "");
  const enabledModules = state<readonly string[]>((initial.modules ?? DEFAULT_MODULES).filter(m => m.enabled).map(m => m.id));

  const toggleUsage = () => {
    const next = !usageData.peek();
    usageData.value = next;
    ui.props.peek().onUsageDataChange?.(next);
  };

  const toggleModule = (id: string) => {
    const current = enabledModules.peek();
    enabledModules.value = current.includes(id) ? current.filter(item => item !== id) : [...current, id];
  };

  const finish = () => ui.props.peek().onComplete({
    mode: mode.peek(),
    language: (language.peek() === "en" ? "en" : "zh"),
    look: (look.peek() === "orbit" ? "orbit" : "obsidian"),
    sync: sync.peek() as FirstStartSync,
    usageData: usageData.peek(),
    modules: enabledModules.peek(),
    alias: mode.peek() === "team" ? alias.peek().trim() : undefined,
  });

  const drawUsageRow = () => createElement("div", ui.at("usage"),
    createElement("div", ui.at("usage-text"),
      createElement("span", ui.at("usage-title"), ui.say("usageTitle")),
      createElement("p", ui.at("usage-note"), ui.say("usageNote"))),
    createElement("button", {
      ...ui.at("switch", { on: usageData.value }),
      type: "button",
      role: "switch",
      "aria-checked": usageData.value,
      onClick: toggleUsage,
    },
    createElement("span", ui.at("switch-knob"), createElement(Icon, { name: usageData.value ? "check" : "minus" })),
    createElement("span", { class: "orbit" }, ui.say(usageData.value ? "on" : "off"))));

  return ({ platform, oldPluginCount, oldEdition, detectedAccount, modules, onTestBanner, onSkip }) => {
    const lang = ui.host.language.value;
    const activeMode = mode.value;
    const moduleList = modules ?? DEFAULT_MODULES;

    const syncOptions: Option[] = [
      {
        id: "obsidian-sync",
        label: ["Obsidian Sync", "Obsidian Sync"],
        note: ["由 Obsidian Sync 在多台设备间同步笔记与记录。", "Keeps notes and records in step through Obsidian Sync."],
      },
      ...(platform === "computer" ? [{
        id: "both",
        label: ["Obsidian Sync 与 Git 实时备份", "Obsidian Sync + Git backup"] as const,
        note: ["多设备走 Obsidian Sync，同时自动备份到 GitHub。", "Syncs devices with Obsidian Sync and backs up live to GitHub."] as const,
      }] : []),
      ...(activeMode === "personal" ? [{
        id: "none",
        label: ["仅保存在这台设备", "This device only"] as const,
        note: ["所有记录只留在本机，随时可以在设置里开启同步。", "Everything stays local on this device; enable sync anytime."] as const,
      }] : platform === "computer" ? [{
        id: "git",
        label: ["仅用 Git 同步", "Git only"] as const,
        note: ["通过 GitHub 仓库在多台电脑之间同步。", "Syncs across computers through your GitHub repository."] as const,
      }] : []),
    ];

    let steps: WizardStep[];
    if (activeMode === "takeover") {
      const count = Math.max(1, oldPluginCount);
      const edition = oldEdition === "personal" ? ["个人", "Personal"] as const : ["团队", "Team"] as const;
      steps = [{
        id: "takeover",
        title: ["接管旧版 Orbit 插件", "Switch to the unified Orbit plugin"],
        summary: fill(["检测到 {count} 个旧版 {edition}插件。你的设置、快捷键和已有记录会自动带入，随时可以恢复原状。", "Found {count} old Orbit {edition} plugins. Your settings, hotkeys, and records carry over automatically and can be restored anytime."], { count, edition }),
        nextLabel: ["切换到 Orbit", "Switch to Orbit"],
        draw: () => createElement("div", ui.at("panel"), drawUsageRow()),
      }];
    } else if (activeMode === "personal") {
      steps = [
        {
          id: "basics",
          title: ["语言、外观与同步", "Language, look, and sync"],
          draw: () => createElement("div", ui.at("panel"),
            createElement("div", ui.at("group"),
              createElement("span", ui.at("group-label"), ui.say("languageLabel")),
              createElement(Segmented, {
                label: ["界面语言", "Interface language"],
                value: language,
                options: [
                  { id: "zh", label: ["简体中文", "Chinese (Simplified)"] },
                  { id: "en", label: ["English", "English"] },
                ],
                onPick: next => { language.value = next; },
              })),
            createElement("div", ui.at("group"),
              createElement("span", ui.at("group-label"), ui.say("lookLabel")),
              createElement(Segmented, {
                label: ["外观", "Appearance"],
                value: look,
                options: [
                  { id: "orbit", label: ["Orbit 外观", "Orbit look"] },
                  { id: "obsidian", label: ["跟随 Obsidian 主题", "Follow Obsidian theme"] },
                ],
              })),
            createElement("div", ui.at("group"),
              createElement("span", ui.at("group-label"), ui.say("syncLabel")),
              createElement(Segmented, {
                label: ["同步方式", "Sync method"],
                value: sync,
                along: "column",
                options: syncOptions,
              }),
              (sync.value === "obsidian-sync" || sync.value === "both") && createElement("p", ui.at("hint"), ui.say("syncOtherTypes")),
              platform === "phone" && createElement("p", ui.at("hint"), ui.say("phoneNoGit"))),
            drawUsageRow(),
            createElement("div", ui.at("mode-switch"),
              createElement(Button, {
                label: ["正在加入团队空间？切换到团队起步", "Joining a team workspace? Switch to team setup"],
                tone: "quiet",
                onPress: () => { mode.value = "team"; stepIndex.value = 0; },
              }))),
        },
        {
          id: "modules",
          title: ["启用常用功能", "Starting modules"],
          nextLabel: ["开始使用", "Open vault"],
          draw: () => createElement("div", ui.at("panel"),
            moduleList.map(mod => {
              const checked = enabledModules.value.includes(mod.id);
              return createElement("div", { ...ui.at("module"), key: mod.id },
                createElement("div", ui.at("module-text"),
                  createElement("span", ui.at("module-name"), inLanguage(mod.label, lang)),
                  createElement("p", ui.at("module-note"), inLanguage(mod.note, lang))),
                createElement("button", {
                  ...ui.at("switch", { on: checked }),
                  type: "button",
                  role: "switch",
                  "aria-checked": checked,
                  onClick: () => toggleModule(mod.id),
                },
                createElement("span", ui.at("switch-knob"), createElement(Icon, { name: checked ? "check" : "minus" })),
                createElement("span", { class: "orbit" }, ui.say(checked ? "on" : "off"))));
            })),
        },
      ];
    } else {
      steps = [
        {
          id: "identity",
          title: ["确认你的身份", "Confirm your identity"],
          validate: () => alias.peek().trim() ? null : ["请填写让团队成员认出你的名字。", "Enter a display name for your team workspace."],
          draw: () => createElement("div", ui.at("panel"),
            detectedAccount && createElement("p", ui.at("hint"), ui.say(fill(["已检测到 GitHub 账号：{account}", "Detected GitHub account: {account}"], { account: detectedAccount }))),
            createElement(TextField, { label: ["成员别名", "Member alias"], value: alias }),
            drawUsageRow(),
            createElement("div", ui.at("mode-switch"),
              createElement(Button, {
                label: ["只是自己使用？切换到个人空间", "Working alone? Switch to personal workspace"],
                tone: "quiet",
                onPress: () => { mode.value = "personal"; stepIndex.value = 0; },
              }))),
        },
        {
          id: "team-sync",
          title: ["同步与通知", "Sync and notifications"],
          nextLabel: ["进入团队空间", "Start"],
          draw: () => createElement("div", ui.at("panel"),
            createElement(Segmented, {
              label: ["同步方式", "Sync method"],
              value: sync,
              along: "column",
              options: syncOptions,
            }),
            platform === "phone" && createElement("p", ui.at("hint"), ui.say("phoneNoGit")),
            onTestBanner && createElement("div", ui.at("mode-switch"),
              createElement(Button, { label: ["测试系统通知", "Test system banner"], tone: "quiet", icon: "bell", onPress: onTestBanner }))),
        },
      ];
    }

    return createElement("div", ui.at(undefined, { mode: activeMode, platform }),
      createElement(Wizard, {
        label: ["首次启动设置", "First start setup"],
        steps,
        step: stepIndex,
        finishLabel: activeMode === "takeover" ? ["切换到 Orbit", "Switch to Orbit"] : ["开始使用", "Open vault"],
        onFinish: finish,
        onCancel: onSkip,
      }));
  };
});
