import { switchModule } from "../../kernel/index.ts";
import type {
  Group,
  Lines,
  ModuleState,
  Page,
  PageId,
  Setting,
  SettingsPartItem,
  SettingsStay,
  SettingsTab,
  Stop,
  TabGroup,
  TabPage,
  TabRow,
} from "../../contracts/config.ts";
import type { Host, Language, Line, Words } from "../../ui/index.ts";
import { PAGES } from "./pages.ts";
import { drawIntroRow, drawPartRow, drawSettingRow, isRestartPending, readExplain } from "./rows.ts";
import { featureRows, features } from "./features.ts";
import { drawSearch, type Search } from "./search.ts";
import {
  aliasesOf,
  isChanged,
  matchesWhen,
  pendingShortValueOf,
  sayName,
  shortValueOf,
  toWords,
  type SettingEnv,
} from "./sentence.ts";

export interface BuildTabOptions {
  readonly host: Host;
  readonly stay: SettingsStay;
  readonly modules: readonly ModuleState[];
  readonly parts?: readonly SettingsPartItem[] | undefined;
  readonly language?: Language | undefined;
  readonly hiddenPages?: ReadonlySet<PageId> | undefined;
  readonly mod?: string | undefined;
  readonly onChanged?: (() => void) | undefined;
  /** The feature whose switch was pressed last, which keeps the focus when the page is drawn again. */
  readonly focus?: { on: string | null } | undefined;
}

const DEFAULT_HIDDEN_PAGES: ReadonlySet<PageId> = new Set<PageId>(["agents"]);

function envOf(stay: SettingsStay, modules: readonly ModuleState[]): SettingEnv {
  return {
    workspace: stay.workspace,
    form: stay.form,
    carrier: stay.carrier,
    activeModules: new Set(modules.filter(m => m.state !== "off").map(m => m.id)),
  };
}

function advancedIntro(page: Page): Words {
  return [
    `“${page.name.zh}”里少数人会改的设置。不确定时保持原样即可。`,
    `What few people change in “${page.name.en}”. When in doubt, leave it as it is.`,
  ];
}

function changedSummary(count: number, language: Language): string {
  if (count <= 0) return "";
  return language === "zh" ? `改过 ${count} 项` : `${count} changed`;
}

function makeSettingRow(
  setting: Setting,
  as: Group["as"],
  options: BuildTabOptions,
  env: SettingEnv,
  language: Language,
): TabRow {
  return {
    id: setting.id,
    name: sayName(setting.name, language),
    desc: sayName(setting.what, language),
    aliases: aliasesOf(setting),
    searchable: true,
    shown: () => matchesWhen(setting.when, env),
    draw: drawSettingRow(options.host, options.stay, setting, as ?? "sentences", options.mod ?? "⌘", options.onChanged),
  };
}

function makePartRow(
  part: SettingsPartItem,
  options: BuildTabOptions,
  env: SettingEnv,
): TabRow {
  return {
    id: `part:${part.id}`,
    name: "",
    desc: "",
    aliases: [],
    searchable: false,
    shown: () => matchesWhen(part.data.when, env),
    draw: drawPartRow(options.host, options.stay, part),
  };
}

function buildGroupRows(
  page: Page,
  group: Group,
  settingsByPlace: ReadonlyMap<string, readonly Setting[]>,
  partsById: ReadonlyMap<string, SettingsPartItem>,
  partsByPlace: ReadonlyMap<string, readonly SettingsPartItem[]>,
  options: BuildTabOptions,
  env: SettingEnv,
  language: Language,
): TabRow[] {
  const place = `${page.id}/${group.id}`;
  const settings = [...(settingsByPlace.get(place) ?? [])]
    .filter(s => matchesWhen(s.when, env))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id));

  const rows: TabRow[] = [];
  const emittedParts = new Set<string>();
  const emitPartsAfter = (afterId: string) => {
    for (const ref of group.parts ?? []) {
      if (ref.after !== afterId || emittedParts.has(ref.part)) continue;
      const part = partsById.get(ref.part);
      if (part && matchesWhen(part.data.when, env)) {
        emittedParts.add(ref.part);
        rows.push(makePartRow(part, options, env));
        emitPartsAfter(ref.part);
      }
    }
  };

  for (const s of settings) {
    rows.push(makeSettingRow(s, group.as, options, env, language));
    emitPartsAfter(s.id);
  }

  for (const ref of group.parts ?? []) {
    if (emittedParts.has(ref.part)) continue;
    const part = partsById.get(ref.part);
    if (part && matchesWhen(part.data.when, env)) {
      emittedParts.add(ref.part);
      rows.push(makePartRow(part, options, env));
    }
  }

  const extraParts = [...(partsByPlace.get(place) ?? [])]
    .filter(p => !emittedParts.has(p.id) && matchesWhen(p.data.when, env))
    .sort((a, b) => (a.order ?? a.data.order) - (b.order ?? b.data.order) || a.id.localeCompare(b.id));
  for (const part of extraParts) {
    emittedParts.add(part.id);
    rows.push(makePartRow(part, options, env));
  }

  return rows;
}

/** What stands on a page in the place of the settings of a feature that is off. */
function offPart({ id, name }: ModuleState): SettingsPartItem {
  const lines: Lines = (_, show) => show([{
    kind: "todo", id,
    says: { zh: `“${name.zh}”已停用，它的设置在启用后出现。笔记和记录都还在。`, en: `${name.en} is off; its settings appear when it is on. Notes and records are still there.` },
    act: { by: switchModule, input: { module: id, on: true, for: "device" }, name: { zh: "启用", en: "Switch on" } },
  }]);
  return { id: `off:${id}`, module: id, data: { id: `off:${id}`, at: "features", order: 0 }, code: lines, load: async () => lines };
}

export function buildTabGroups(options: BuildTabOptions): readonly TabGroup[] {
  const language: Language = options.language ?? options.host.language.peek();
  const hidden = options.hiddenPages ?? DEFAULT_HIDDEN_PAGES;
  const env = envOf(options.stay, options.modules);
  const mod = options.mod ?? "⌘";

  const allSettings: Setting[] = [];
  const settingsById = new Map<string, Setting>();
  const settingsByPlace = new Map<string, Setting[]>();
  const offByPage = new Map<string, ModuleState[]>();
  for (const modState of options.modules) {
    for (const s of modState.settings ?? []) {
      if (!s.at) continue;
      if (modState.state === "off") {
        const page = s.at.split("/")[0]!, off = offByPage.get(page) ?? [];
        if (!off.includes(modState) && matchesWhen(s.when, env)) offByPage.set(page, [...off, modState]);
        continue;
      }
      allSettings.push(s);
      settingsById.set(s.id, s);
      const list = settingsByPlace.get(s.at);
      if (list) list.push(s);
      else settingsByPlace.set(s.at, [s]);
    }
  }

  const parts = options.parts ?? [];
  const partsById = new Map<string, SettingsPartItem>(parts.map(p => [p.id, p]));
  const partsByPlace = new Map<string, SettingsPartItem[]>();
  for (const part of parts) {
    const list = partsByPlace.get(part.data.at);
    if (list) list.push(part);
    else partsByPlace.set(part.data.at, [part]);
  }

  const pageEntries: TabPage[] = [];

  for (const page of PAGES) {
    if (hidden.has(page.id)) continue;
    if (!matchesWhen(page.when, env)) continue;

    const pageTopParts: TabRow[] = [];
    const seenTop = new Set<string>();
    for (const partId of page.parts ?? []) {
      const part = partsById.get(partId);
      if (part && matchesWhen(part.data.when, env)) {
        seenTop.add(part.id);
        pageTopParts.push(makePartRow(part, options, env));
      }
    }
    for (const part of partsByPlace.get(page.id) ?? []) {
      if (!seenTop.has(part.id) && matchesWhen(part.data.when, env)) {
        seenTop.add(part.id);
        pageTopParts.push(makePartRow(part, options, env));
      }
    }

    if (page.id === "features") pageTopParts.push(...featureRows(options.modules, options.host, options.stay, language, options.focus ?? { on: null }));
    for (const off of offByPage.get(page.id) ?? []) pageTopParts.push(makePartRow(offPart(off), options, env));

    const mainGroups: TabGroup[] = [];
    const advancedGroups: TabGroup[] = [];
    const advancedSettings: Setting[] = [];

    for (const group of page.groups) {
      const rows = buildGroupRows(page, group, settingsByPlace, partsById, partsByPlace, options, env, language);
      if (rows.length === 0) continue;
      const tabGroup: TabGroup = {
        id: `${page.id}/${group.id}`,
        ...(group.name ? { heading: sayName(group.name, language) } : {}),
        rows,
      };
      if (group.level === "advanced") {
        advancedGroups.push(tabGroup);
        for (const s of settingsByPlace.get(`${page.id}/${group.id}`) ?? []) {
          if (matchesWhen(s.when, env)) advancedSettings.push(s);
        }
      } else {
        mainGroups.push(tabGroup);
      }
    }

    if (pageTopParts.length === 0 && mainGroups.length === 0 && advancedGroups.length === 0) continue;

    const groups: TabGroup[] = [
      {
        id: `${page.id}.intro`,
        rows: [
          {
            id: `${page.id}.what`,
            name: "",
            desc: "",
            aliases: [],
            searchable: false,
            shown: () => true,
            draw: drawIntroRow(options.host, toWords(page.what)),
          },
          ...pageTopParts,
        ],
      },
      ...mainGroups,
    ];

    if (advancedSettings.length === 1 && advancedGroups.length === 1 && advancedGroups[0]!.rows.length === 1) {
      groups.push({
        id: `${page.id}.advanced-inline`,
        heading: language === "zh" ? "高级" : "Advanced",
        rows: advancedGroups[0]!.rows,
      });
    } else if (advancedGroups.length > 0) {
      const advPage: TabPage = {
        id: `${page.id}.advanced`,
        name: language === "zh" ? "高级" : "Advanced",
        desc: page.advanced ? sayName(page.advanced, language) : "",
        value: () => {
          const count = advancedSettings.filter(s => isChanged(s, readExplain(options.stay, s))).length;
          return changedSummary(count, language);
        },
        warns: () => false,
        shown: () => true,
        groups: [
          {
            id: `${page.id}.advanced.intro`,
            rows: [{
              id: `${page.id}.advanced.what`,
              name: "",
              desc: "",
              aliases: [],
              searchable: false,
              shown: () => true,
              draw: drawIntroRow(options.host, advancedIntro(page)),
            }],
          },
          ...advancedGroups,
        ],
      };
      groups.push({
        id: `${page.id}.advanced-entry`,
        rows: [advPage],
      });
    }

    const tellsSetting = page.tells ? settingsById.get(page.tells) : undefined;
    const tellsPart = page.tells ? partsById.get(page.tells) : undefined;
    const pageParts = [
      ...(page.parts ?? []).map(id => partsById.get(id)).filter((p): p is SettingsPartItem => Boolean(p)),
      ...(partsByPlace.get(page.id) ?? []),
      ...page.groups.flatMap(g => (g.parts ?? []).map(ref => partsById.get(ref.part)).filter((p): p is SettingsPartItem => Boolean(p))),
    ];
    pageEntries.push({
      id: page.id,
      name: sayName(page.name, language),
      desc: sayName(page.what, language),
      value: () => {
        if (page.id === "features") {
          const off = features(options.modules).filter(({ state }) => state === "off").length;
          return off ? language === "zh" ? `停用了 ${off} 项` : `${off} off` : "";
        }
        if (tellsSetting) {
          const val = options.stay.setting(tellsSetting);
          const words = isRestartPending(options.stay, tellsSetting, val)
            ? pendingShortValueOf(tellsSetting, val, mod)
            : shortValueOf(tellsSetting, val, mod);
          return words[language === "zh" ? 0 : 1];
        }
        if (tellsPart?.data.tells) return sayName(tellsPart.data.tells(), language);
        return "";
      },
      warns: () => pageParts.some(p => Boolean(p.data.warns?.())),
      shown: () => matchesWhen(page.when, env),
      groups,
    });
  }

  return pageEntries.length > 0 ? [{ id: "orbit.pages", rows: pageEntries }] : [];
}

export interface ConnectSettingsTabOptions {
  readonly host: Host;
  readonly stay: SettingsStay;
  readonly tab: SettingsTab;
  readonly hiddenPages?: ReadonlySet<PageId> | undefined;
  readonly mod?: string | undefined;
  /** The search above the list of pages, and what the palette offers now, which it finds too. */
  readonly finds?: { readonly now: Search; commands(): readonly Line[] } | undefined;
}

export function connectSettingsTab(options: ConnectSettingsTabOptions): Stop {
  let latestModules: readonly ModuleState[] = [];
  let latestParts: readonly SettingsPartItem[] = [];
  let active = true;
  const focus = { on: null as string | null };

  /** The list of pages makes room for the results. */
  const withSearch = (groups: readonly TabGroup[]): readonly TabGroup[] => {
    const { finds, stay, tab, host, mod = "⌘" } = options, pages = groups.flatMap(({ rows }) => rows);
    if (!finds || !pages.length) return groups;
    const { now, commands } = finds;
    const draw = drawSearch(host, { stay, tab, now, mod, env: () => envOf(stay, latestModules), modules: latestModules, pages: new Set(pages.map(({ id }) => id)), commands });
    const idle = () => !now.query.peek().trim();
    return [
      { id: "orbit.find", rows: [{ id: "orbit.find", name: "", desc: "", aliases: [], searchable: false, shown: () => true, draw }] },
      ...groups.map(group => ({ ...group, rows: group.rows.map(row => ({ ...row, shown: () => idle() && row.shown() })) })),
    ];
  };

  const rebuild = () => {
    if (!active) return;
    const groups = buildTabGroups({
      host: options.host,
      stay: options.stay,
      modules: latestModules,
      parts: latestParts,
      language: options.host.language.peek(),
      hiddenPages: options.hiddenPages,
      mod: options.mod,
      onChanged: () => options.tab.refresh(),
      focus,
    });
    options.tab.fill(withSearch(groups));
  };

  const stopModules = options.stay.modules(next => {
    latestModules = next;
    rebuild();
  });
  const stopParts = options.stay.parts(next => {
    latestParts = next;
    rebuild();
  });
  const stopLang = options.host.language.subscribe(() => {
    rebuild();
  });

  return () => {
    active = false;
    stopLang();
    stopParts();
    stopModules();
  };
}
