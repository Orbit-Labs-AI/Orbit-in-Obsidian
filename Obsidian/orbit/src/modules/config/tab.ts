import { Refusal, switchModule } from "../../kernel/index.ts";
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
import { derived, modOf, state, type Host, type Language, type Line } from "../../ui/index.ts";
import { PAGES } from "./pages.ts";
import { drawIntroRow, drawPartRow, drawSettingRow, isRestartPending, readExplain } from "./rows.ts";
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
  readonly onEditing?: ((open: boolean) => void) | undefined;
  /** What was drawn for the rows before. A row that is still the same keeps its `draw`, and so its slip and what is typed in it. */
  readonly before?: Drawn | undefined;
}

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
    draw: rows.draw(setting.id, [setting, as, feature.zh, feature.en], () => drawSettingRow(options.host, options.stay, setting, as ?? "sentences", feature, options.mod ?? modOf(options.host), options.onChanged, options.onEditing)),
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
        rows.push(makePartRow(part, options, env, drawn));
        emitPartsAfter(ref.part);
      }
    }
  };

  for (const s of settings) {
    rows.push(makeSettingRow(s, group.as, options, env, language, drawn, features.get(s.id) ?? s.name));
    emitPartsAfter(s.id);
  }

  for (const ref of group.parts ?? []) {
    if (emittedParts.has(ref.part)) continue;
    const part = partsById.get(ref.part);
    if (part && matchesWhen(part.data.when, env)) {
      emittedParts.add(ref.part);
      rows.push(makePartRow(part, options, env, drawn));
    }
  }

  const extraParts = [...(partsByPlace.get(place) ?? [])]
    .filter(p => !emittedParts.has(p.id) && matchesWhen(p.data.when, env))
    .sort((a, b) => (a.order ?? a.data.order) - (b.order ?? b.data.order) || a.id.localeCompare(b.id));
  for (const part of extraParts) {
    emittedParts.add(part.id);
    rows.push(makePartRow(part, options, env, drawn));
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
      const place = `${page.id}/${group.id}`;
      const partFeature = (part: SettingsPartItem): string | undefined => (part.data as { readonly feature?: string }).feature;
      const groupFeatures = [...new Set([
        ...(settingsByPlace.get(place) ?? []).filter(s => matchesWhen(s.when, env)).map(s => s.feature),
        ...(group.parts ?? []).map(ref => partsById.get(ref.part)).filter((p): p is SettingsPartItem => Boolean(p && matchesWhen(p.data.when, env))).map(partFeature),
        ...(partsByPlace.get(place) ?? []).filter(p => matchesWhen(p.data.when, env)).map(partFeature),
      ].filter((id): id is string => Boolean(id)))];
      const tabGroup: TabGroup = {
        id: place,
        ...(group.name ? { heading: sayName(group.name, language) } : {}),
        ...(group.name && groupFeatures.length ? { features: groupFeatures } : {}),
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

    const groups: TabGroup[] = [
      ...page.id === "general" ? [] : [{
        id: `${page.id}.intro`,
        rows: [
          {
            id: `${page.id}.what`,
            name: "",
            desc: "",
            aliases: [],
            searchable: false,
            shown: () => true,
            draw: drawn.draw(`${page.id}.what`, [what.zh], () => drawIntroRow(options.host, toWords(what))),
          },
        ],
      }],
      ...(pageTopParts.length > 0 ? [{ id: `${page.id}.top`, rows: pageTopParts }] : []),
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
        desc: sayName(lineOf(page.advanced ?? [], here), language),
        value: () => {
          const count = advancedSettings.filter(s => isChanged(s, readExplain(options.stay, s))).length;
          return changedSummary(count, language);
        },
        warns: () => false,
        shown: () => true,
        groups: advancedGroups,
      };
      groups.push({
        id: `${page.id}.advanced-entry`,
        rows: [advPage],
      });
    }

    const tellsPart = page.tells ? partsById.get(page.tells) : undefined;
    const tellsSetting = page.tells ? settingsById.get(page.tells) : undefined;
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
        if (tellsPart?.data.tells) return sayName(tellsPart.data.tells(options.stay.workspace), language);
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
  /** The search above the list of pages, and what the palette offers now, which it finds too. */
  readonly finds?: { readonly now: Search; commands(): readonly Line[] } | undefined;
}

export function connectSettingsTab(options: ConnectSettingsTabOptions): Stop {
  let latestModules: readonly ModuleState[] = [];
  let latestParts: readonly SettingsPartItem[] = [];
  let active = true;
  const catalog = state({ modules: latestModules, parts: latestParts, pages: new Map<string, string>(), paths: new Map<string, readonly string[]>() });
  const { finds, stay, tab, host, mod = modOf(host) } = options;
  const searches = finds && drawSearch(host, {
    stay, tab, mod, ...finds,
    env: () => envOf(stay, catalog.value.modules),
    modules: () => catalog.value.modules,
    parts: () => catalog.value.parts,
    pages: () => catalog.value.pages,
    pathOf: id => catalog.value.paths.get(id),
  });

  const pathsOf = (groups: readonly TabGroup[]): Map<string, readonly string[]> => {
    const map = new Map<string, readonly string[]>();
    const walk = (gs: readonly TabGroup[], trail: readonly string[]) => {
      for (const g of gs) {
        for (const row of g.rows) {
          if ("groups" in row) {
            const next = [...trail, row.id];
            map.set(row.id, next);
            walk(row.groups, next);
          } else {
            map.set(row.id, trail);
          }
        }
      }
    };
    walk(groups, []);
    return map;
  };

  /** The list of pages makes room for the results. */
  const withSearch = (groups: readonly TabGroup[]): readonly TabGroup[] => {
    const pages = new Map(groups.flatMap(({ rows }) => rows.map(({ id, desc }) => [id, desc] as const)));
    catalog.value = { modules: latestModules, parts: latestParts, pages, paths: pathsOf(groups) };
    if (!searches || !pages.size) return groups;
    const idle = () => !finds.now.query.peek().trim();
    return [
      { id: "orbit.find", rows: [{ id: "orbit.find", name: "", desc: "", aliases: [], searchable: false, shown: () => true, draw: searches }] },
      ...groups.map(group => ({ ...group, rows: group.rows.map(row => ({ ...row, shown: () => idle() && row.shown() })) })),
    ];
  };

  let before: Drawn | undefined;
  let stopTells: Stop | undefined;
  let fields = 0, pending: "refresh" | "rebuild" | undefined, stopResume: Stop | undefined;
  const onChanged = () => {
    if (fields) pending ??= "refresh";
    else if (active) tab.refresh();
  };
  const onEditing = (open: boolean) => {
    fields += open ? 1 : -1;
    if (!active || fields || !pending || stopResume) return;
    stopResume = host.clock.after(0, () => {
      stopResume = undefined;
      if (fields) return;
      const work = pending;
      pending = undefined;
      if (work === "rebuild") rebuild();
      else if (work === "refresh") onChanged();
    });
  };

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
    if (fields) { pending = "rebuild"; return; }
    pending = undefined;
    watchListValues();
    const { groups, drawn } = buildTab({
      host: options.host,
      stay: options.stay,
      modules: latestModules,
      parts: latestParts,
      language: options.host.language.peek(),
      mod,
      onChanged,
      onEditing,
      before,
    });
    before = drawn;
    options.tab.fill(withSearch(groups));
  };

  const stopModules = options.stay.modules(next => {
    latestModules = next;
    rebuild();
  });
  let disconnectParts: Stop | undefined;
  const stopParts = options.stay.parts(next => {
    disconnectParts?.();
    const stops: Stop[] = [];
    let connected = true;
    disconnectParts = () => {
      connected = false;
      for (const stop of stops) stop();
    };
    latestParts = next.map(part => {
      if (!part.data.warnsWhenWaiting) return part;
      let warning: Name | undefined;
      const listen = (lines: Lines) => {
        if (!connected) return;
        const stop = lines(stay, rows => {
          const item = rows.find(row => row.kind === "item" && row.waits);
          const next = item?.kind === "item" ? item.name : undefined;
          if (warning?.zh === next?.zh && warning?.en === next?.en) return;
          warning = next;
          onChanged();
        });
        if (stop) stops.push(stop);
      };
      if (part.code) listen(part.code);
      else void part.load().then(listen).catch(error => {
        if (error instanceof Refusal && error.reason === "off" && (!connected || stay.signal.aborted)) return;
        host.report(error);
      });
      return { ...part, data: { ...part.data, warns: () => !!warning, tells: () => warning ?? { zh: "", en: "" } } };
    });
    rebuild();
  });
  const stopEnvironment = derived(() => [host.language.value, stay.carrier]).subscribe(rebuild);

  return () => {
    active = false;
    stopResume?.();
    stopTells?.();
    stopTells = undefined;
    stopEnvironment();
    stopParts();
    disconnectParts?.();
    stopModules();
  };
}
