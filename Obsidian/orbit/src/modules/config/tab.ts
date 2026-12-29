import { switchModule } from "../../kernel/index.ts";
import type {
  Group,
  Lines,
  ModuleState,
  Name,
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
import { derived, modOf, state, type Host, type Language, type Line, type State } from "../../ui/index.ts";
import { PAGES } from "./pages.ts";
import { drawFoldRow, drawHeadRow, drawPartHead, drawPartRow, drawSettingRow, isRestartPending, readExplain } from "./rows.ts";
import { featureRows, switchable, switchOn } from "./switches.ts";
import { drawSearch, type Search } from "./search.ts";
import {
  aliasesOf,
  isChanged,
  lineOf,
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
  readonly mod?: string | undefined;
  readonly onChanged?: (() => void) | undefined;
  /** What was drawn for the rows before. A row that is still the same keeps its `draw`, and so its slip and what is typed in it. */
  readonly before?: Drawn | undefined;
  /** Which pages show what is rarely needed. */
  readonly folds?: Folds | undefined;
}

/** Whether the advanced part of a page is open, for as long as the settings have not been left. */
export type Folds = Map<string, State<boolean>>;
export function foldOf(folds: Folds, page: string): State<boolean> {
  let one = folds.get(page);
  if (!one) folds.set(page, one = state(false));
  return one;
}

const SCOPES: Readonly<Record<"device" | "person" | "team", Name>> = {
  device: { zh: "仅这台设备", en: "This device" }, person: { zh: "你的所有设备", en: "All your devices" }, team: { zh: "整个团队", en: "The whole team" },
};

type Draw = TabRow["draw"];
export type Drawn = Map<string, { readonly from: readonly unknown[]; readonly draw: Draw }>;

/** Two builds in a row share it: the rows of the first are looked up, those of the second are written down. */
class Rows {
  readonly now: Drawn = new Map();
  readonly #before: Drawn;
  constructor(before: Drawn = new Map()) { this.#before = before; }
  draw(id: string, from: readonly unknown[], make: () => Draw): Draw {
    const old = this.#before.get(id), same = old && old.from.length === from.length && old.from.every((one, at) => Object.is(one, from[at]));
    const draw = same ? old.draw : make();
    this.now.set(id, { from: same ? old.from : from, draw });
    return draw;
  }
}

function envOf(stay: SettingsStay, modules: readonly ModuleState[]): SettingEnv {
  return {
    workspace: stay.workspace,
    form: stay.form,
    carrier: stay.carrier,
    activeModules: new Set(modules.filter(m => m.state !== "off").map(m => m.id)),
  };
}

function makeSettingRow(
  setting: Setting,
  options: BuildTabOptions,
  env: SettingEnv,
  language: Language,
  rows: Rows,
  feature: Name,
): TabRow {
  return {
    id: setting.id,
    name: sayName(setting.name, language),
    desc: sayName(setting.what, language),
    aliases: aliasesOf(setting),
    searchable: true,
    shown: () => matchesWhen(setting.when, env),
    draw: rows.draw(setting.id, [setting, feature.zh, feature.en], () => drawSettingRow(options.host, options.stay, setting, feature, options.mod ?? modOf(options.host), options.onChanged)),
  };
}

function makePartRow(
  part: SettingsPartItem,
  options: BuildTabOptions,
  env: SettingEnv,
  rows: Rows,
): TabRow {
  return {
    id: `part:${part.id}`,
    name: "",
    desc: "",
    aliases: [],
    searchable: false,
    shown: () => matchesWhen(part.data.when, env),
    draw: rows.draw(`part:${part.id}`, [part.data, part.module, options.stay], () => drawPartRow(options.host, options.stay, part)),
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
  drawn: Rows,
  features: ReadonlyMap<string, Name>,
): TabRow[] {
  const place = `${page.id}/${group.id}`;
  const settings = (settingsByPlace.get(place) ?? []).filter(s => matchesWhen(s.when, env));

  const rows: TabRow[] = [];
  const emittedParts = new Set<string>();
  const emitPartsAfter = (afterId: string) => {
    for (const ref of group.parts ?? []) {
      if (ref.after !== afterId || emittedParts.has(ref.part)) continue;
      const part = partsById.get(ref.part);
      if (part && matchesWhen(part.data.when, env)) {
        emittedParts.add(ref.part);
        rows.push(makePartRow(part, options, env, drawn));
        emitPartsAfter(ref.part);
      }
    }
  };

  const anchored = new Set((group.parts ?? []).filter(({ after }) => settings.some(({ id }) => id === after) || partsById.has(after ?? "")).map(({ part }) => part));
  const line = [
    ...settings.map(of => ({ id: of.id, order: of.order ?? 0, add: () => { rows.push(makeSettingRow(of, options, env, language, drawn, features.get(of.id) ?? of.name)); emitPartsAfter(of.id); } })),
    ...(partsByPlace.get(place) ?? []).filter(({ id, data }) => !anchored.has(id) && matchesWhen(data.when, env)).map(part => ({ id: part.id, order: part.order ?? part.data.order, add: () => { emittedParts.add(part.id); rows.push(makePartRow(part, options, env, drawn)); } })),
  ].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  for (const { add } of line) add();

  for (const ref of group.parts ?? []) {
    if (emittedParts.has(ref.part)) continue;
    const part = partsById.get(ref.part);
    if (part && matchesWhen(part.data.when, env)) {
      emittedParts.add(ref.part);
      rows.push(makePartRow(part, options, env, drawn));
    }
  }

  return rows;
}

/** What stands on a page in the place of the settings of a feature that is off. */
function offRow(one: ModuleState, options: BuildTabOptions, rows: Rows): TabRow {
  const { id, name } = one, start = switchOn(options.modules, one);
  const lines: Lines = (_, show) => show([{
    kind: "todo", id,
    says: { zh: `“${name.zh}”已停用，它的设置在启用后出现。笔记和记录都还在。`, en: `${name.en} is off; its settings appear when it is on. Notes and records are still there.` },
    act: { by: switchModule, input: { module: start.module, on: true, for: "device" }, name: start.name },
  }]);
  const part: SettingsPartItem = { id: `off:${id}`, module: id, data: { id: `off:${id}`, at: "features", order: 0 }, code: lines, load: async () => lines };
  return {
    id: `off:${id}`, name: "", desc: "", aliases: [], searchable: false, shown: () => true,
    draw: rows.draw(`off:${id}`, [options.stay, start.module], () => drawPartRow(options.host, options.stay, part)),
  };
}

export function buildTabGroups(options: BuildTabOptions): readonly TabGroup[] {
  return buildTab(options).groups;
}

function buildTab(options: BuildTabOptions): { readonly groups: readonly TabGroup[]; readonly drawn: Drawn } {
  const drawn = new Rows(options.before);
  const features = new Map<string, Name>();
  const language: Language = options.language ?? options.host.language.peek();
  const env = envOf(options.stay, options.modules);
  const mod = options.mod ?? modOf(options.host);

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
      features.set(s.id, modState.name);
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
    if (!matchesWhen(page.when, env)) continue;

    const pageTopParts: TabRow[] = [];
    const seenTop = new Set<string>();
    for (const partId of page.parts ?? []) {
      const part = partsById.get(partId);
      if (part && matchesWhen(part.data.when, env)) {
        seenTop.add(part.id);
        pageTopParts.push(makePartRow(part, options, env, drawn));
      }
    }
    for (const part of partsByPlace.get(page.id) ?? []) {
      if (!seenTop.has(part.id) && matchesWhen(part.data.when, env)) {
        seenTop.add(part.id);
        pageTopParts.push(makePartRow(part, options, env, drawn));
      }
    }

    if (page.id === "features") pageTopParts.push(...featureRows(options.modules, options.host, options.stay, language, (id, make) => drawn.draw(id, [options.stay], make)));
    for (const off of offByPage.get(page.id) ?? []) pageTopParts.push(offRow(off, options, drawn));

    const mainGroups: TabGroup[] = [];
    const advancedGroups: TabGroup[] = [];
    const advancedSettings: Setting[] = [];

    for (const group of page.groups) {
      const rows = buildGroupRows(page, group, settingsByPlace, partsById, partsByPlace, options, env, language, drawn, features);
      if (rows.length === 0) continue;
      const tabGroup: TabGroup = {
        id: `${page.id}/${group.id}`,
        ...(group.name ? { heading: sayName(group.name, language) } : {}),
        ...(group.says ? { says: sayName(group.says, language) } : {}),
        ...(group.scope && (group.scope !== "team" || options.stay.workspace.kind === "team") ? { scope: sayName(SCOPES[group.scope], language) } : {}),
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

    const partsHere = [
      ...(page.parts ?? []).map(id => partsById.get(id)).filter((p): p is SettingsPartItem => Boolean(p)),
      ...(partsByPlace.get(page.id) ?? []),
      ...page.groups.flatMap(g => [
        ...(g.parts ?? []).map(ref => partsById.get(ref.part)).filter((p): p is SettingsPartItem => Boolean(p)),
        ...(partsByPlace.get(`${page.id}/${g.id}`) ?? []),
      ]),
    ];
    const here = [
      ...options.modules.flatMap(({ settings = [] }) => settings).filter(one => one.at?.split("/")[0] === page.id && matchesWhen(one.when, env)).map(({ id }) => id),
      ...partsHere.filter(({ data }) => matchesWhen(data.when, env)).map(({ id }) => id),
    ];
    const what = lineOf(page.what, here);

    const bare = (id: string, draw: Draw): TabRow => ({ id, name: "", desc: "", aliases: [], searchable: false, shown: () => true, draw });
    const groups: TabGroup[] = [
      { id: `${page.id}.head`, look: "plain", rows: [bare(`${page.id}.lead`, drawn.draw(`${page.id}.lead`, [page, what.zh], () => drawHeadRow(options.host, toWords(page.name), toWords(page.lead ?? what))))] },
      ...(pageTopParts.length > 0 ? [{ id: `${page.id}.top`, rows: pageTopParts }] : []),
      ...mainGroups,
    ];

    if (advancedGroups.length > 0) {
      const count = () => advancedSettings.filter(s => isChanged(s, readExplain(options.stay, s))).length, open = foldOf(options.folds ?? new Map(), page.id), says = lineOf(page.advanced ?? [], here);
      const inside = advancedGroups.flatMap(({ id, heading, says: about, scope, rows }) => [
        ...advancedGroups.length > 1 && heading ? [bare(`${id}.heading`, drawn.draw(`${id}.heading`, [heading, about, scope], () => drawPartHead(options.host, heading, about, scope)))] : [],
        ...rows,
      ]);
      groups.push({ id: `${page.id}.fold`, look: "advanced", rows: [bare(`${page.id}.advanced`, drawn.draw(`${page.id}.advanced`, [page, open, says.zh, count()], () => drawFoldRow(options.host, open, toWords(says), count()))), ...inside] });
    }

    const tellsPart = page.tells ? partsById.get(page.tells) : undefined;
    const tellsSetting = (page.tells ? settingsById.get(page.tells) : undefined)
      ?? (page.id === "general" && !tellsPart ? settingsById.get("ui.language") : undefined);
    pageEntries.push({
      id: page.id,
      name: sayName(page.name, language),
      desc: sayName(what, language),
      value: () => {
        if (page.id === "features") {
          const off = switchable(options.modules).filter(({ state }) => state === "off").length;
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
      warns: () => partsHere.some(p => Boolean(p.data.warns?.())),
      shown: () => matchesWhen(page.when, env),
      groups,
    });
  }

  return { groups: pageEntries.length > 0 ? [{ id: "orbit.pages", rows: pageEntries }] : [], drawn: drawn.now };
}

export interface ConnectSettingsTabOptions {
  readonly host: Host;
  readonly stay: SettingsStay;
  readonly tab: SettingsTab;
  readonly mod?: string | undefined;
  readonly folds?: Folds | undefined;
  /** The search above the list of pages, and what the palette offers now, which it finds too. */
  readonly finds?: { readonly now: Search; commands(): readonly Line[] } | undefined;
}

export function connectSettingsTab(options: ConnectSettingsTabOptions): Stop {
  let latestModules: readonly ModuleState[] = [];
  let latestParts: readonly SettingsPartItem[] = [];
  let active = true;
  const catalog = state({ modules: latestModules, pages: new Map<string, string>() });
  const { finds, stay, tab, host, mod = modOf(host), folds = new Map<string, State<boolean>>() } = options;
  const searches = finds && drawSearch(host, { stay, tab, mod, ...finds, env: () => envOf(stay, catalog.value.modules), modules: () => catalog.value.modules, pages: () => catalog.value.pages, unfold: page => { foldOf(folds, page).value = true; } });

  /** The list of pages makes room for the results. */
  const withSearch = (groups: readonly TabGroup[]): readonly TabGroup[] => {
    const pages = new Map(groups.flatMap(({ rows }) => rows.map(({ id, desc }) => [id, desc] as const)));
    catalog.value = { modules: latestModules, pages };
    if (!searches || !pages.size) return groups;
    const idle = () => !finds.now.query.peek().trim();
    return [
      { id: "orbit.find", rows: [{ id: "orbit.find", name: "", desc: "", aliases: [], searchable: false, shown: () => true, draw: searches }] },
      ...groups.map(group => ({ ...group, rows: group.rows.map(row => ({ ...row, shown: () => idle() && row.shown() })) })),
    ];
  };

  let before: Drawn | undefined;
  let stopTells: Stop | undefined;
  const onChanged = () => options.tab.refresh();

  const watchListValues = () => {
    stopTells?.();
    stopTells = undefined;
    const byId = new Map<string, Setting>();
    for (const modState of latestModules) {
      for (const s of modState.settings ?? []) byId.set(s.id, s);
    }
    const watched = new Map<string, Setting>();
    for (const page of PAGES) {
      if (page.tells && byId.has(page.tells)) watched.set(page.tells, byId.get(page.tells)!);
      else if (page.id === "general" && byId.has("ui.language")) watched.set("ui.language", byId.get("ui.language")!);
      for (const group of page.groups) {
        if (group.level !== "advanced") continue;
        for (const s of byId.values()) {
          if (s.at === `${page.id}/${group.id}`) watched.set(s.id, s);
        }
      }
    }
    if (watched.size > 0) stopTells = options.stay.settings([...watched.values()], onChanged);
  };

  const rebuild = () => {
    if (!active) return;
    watchListValues();
    const { groups, drawn } = buildTab({
      host: options.host,
      stay: options.stay,
      modules: latestModules,
      parts: latestParts,
      language: options.host.language.peek(),
      mod,
      onChanged,
      before,
      folds,
    });
    before = drawn;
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
  const stopEnvironment = derived(() => [host.language.value, stay.carrier]).subscribe(rebuild);

  return () => {
    active = false;
    stopTells?.();
    stopTells = undefined;
    stopEnvironment();
    stopParts();
    stopModules();
  };
}
