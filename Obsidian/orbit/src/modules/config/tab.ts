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
import { derived, modOf, state, type Host, type Language, type Line, type State } from "../../ui/index.ts";
import { levelOf } from "./finder.ts";
import { PAGES } from "./pages.ts";
import { drawFoldRow, drawHeadRow, drawPartRow, drawSettingRow, drawWhenOpen, isRestartPending } from "./rows.ts";
import { featureRows, listed, switchable, switchOn } from "./switches.ts";
import { drawSearch, type Search } from "./search.ts";
import {
  aliasesOf,
  lineOf,
  matchesWhen,
  pendingShortValueOf,
  SCOPES,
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
  /** Which pages show what is rarely needed. */
  readonly folds?: Folds | undefined;
  /** Optional observer called whenever a page's groups are materialized on open, for work-counting tests. */
  readonly onPageBuilt?: ((pageId: PageId) => void) | undefined;
}

const PAGE_SECTIONS: readonly { readonly id: string; readonly heading: Name; readonly pages: readonly PageId[] }[] = [
  { id: "orbit.pages.everyday", heading: { zh: "日常", en: "Everyday" }, pages: ["general", "sync", "features", "notify"] },
  { id: "orbit.pages.notes", heading: { zh: "笔记", en: "Notes" }, pages: ["files", "writing"] },
  { id: "orbit.pages.together", heading: { zh: "协作", en: "Working together" }, pages: ["team", "github"] },
  { id: "orbit.pages.agent", heading: { zh: "模型与自动化", en: "Models and automation" }, pages: ["agents"] },
  { id: "orbit.pages.system", heading: { zh: "系统", en: "System" }, pages: ["identity", "maintenance"] },
];

/** Whether the advanced part of a page is open, for as long as the settings have not been left. */
export type Folds = Map<string, State<boolean>>;
export function foldOf(folds: Folds, page: string): State<boolean> {
  let one = folds.get(page);
  if (!one) folds.set(page, one = state(false));
  return one;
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
    draw: rows.draw(setting.id, [setting, feature.zh, feature.en], () => drawSettingRow(options.host, options.stay, setting, feature, options.mod ?? modOf(options.host), options.onChanged, options.onEditing)),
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

  const pageById = new Map<PageId, TabPage>();
  const folds = options.folds ?? new Map<string, State<boolean>>();

  for (const page of PAGES) {
    if (!matchesWhen(page.when, env)) continue;

    const topParts: SettingsPartItem[] = [];
    const seenTop = new Set<string>();
    for (const partId of page.parts ?? []) {
      const part = partsById.get(partId);
      if (part && matchesWhen(part.data.when, env)) {
        seenTop.add(part.id);
        topParts.push(part);
      }
    }
    for (const part of partsByPlace.get(page.id) ?? []) {
      if (!seenTop.has(part.id) && matchesWhen(part.data.when, env)) {
        seenTop.add(part.id);
        topParts.push(part);
      }
    }
    const offHere = offByPage.get(page.id) ?? [];
    const hasFeatures = page.id === "features" && listed(options.modules).length > 0;
    const hasGroupContent = page.groups.some(group => {
      const place = `${page.id}/${group.id}`;
      if ((settingsByPlace.get(place) ?? []).some(s => matchesWhen(s.when, env))) return true;
      if ((partsByPlace.get(place) ?? []).some(p => matchesWhen(p.data.when, env))) return true;
      return (group.parts ?? []).some(ref => {
        const part = partsById.get(ref.part);
        return Boolean(part && matchesWhen(part.data.when, env));
      });
    });

    if (topParts.length === 0 && !hasFeatures && offHere.length === 0 && !hasGroupContent) continue;

    const partsHere = [
      ...(page.parts ?? []).map(id => partsById.get(id)).filter((p): p is SettingsPartItem => Boolean(p)),
      ...(partsByPlace.get(page.id) ?? []),
      ...page.groups.flatMap(g => [
        ...(g.parts ?? []).map(ref => partsById.get(ref.part)).filter((p): p is SettingsPartItem => Boolean(p)),
        ...(partsByPlace.get(`${page.id}/${g.id}`) ?? []),
      ]),
    ];
    const here = [
      ...allSettings.filter(one => one.at?.split("/")[0] === page.id && matchesWhen(one.when, env)).map(({ id }) => id),
      ...partsHere.filter(({ data }) => matchesWhen(data.when, env)).map(({ id }) => id),
    ];
    const what = lineOf(page.what, here);

    let builtGroups: readonly TabGroup[] | undefined;
    const buildPageGroups = (): readonly TabGroup[] => {
      if (builtGroups) return builtGroups;
      options.onPageBuilt?.(page.id);
      const pageTopParts: TabRow[] = topParts.map(part => makePartRow(part, options, env, drawn));
      if (page.id === "features") pageTopParts.push(...featureRows(options.modules, options.host, options.stay, language, (id, make) => drawn.draw(id, [options.stay], make)));
      for (const off of offHere) pageTopParts.push(offRow(off, options, drawn));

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
          ...(group.name && groupFeatures.length ? { features: groupFeatures } : {}),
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

      const bare = (id: string, draw: Draw): TabRow => ({ id, name: "", desc: "", aliases: [], searchable: false, shown: () => true, draw });
      const groups: TabGroup[] = [
        { id: `${page.id}.head`, look: "plain", rows: [bare(`${page.id}.lead`, drawn.draw(`${page.id}.lead`, [page, what.zh], () => drawHeadRow(options.host, toWords(page.name), toWords(page.lead ?? what))))] },
        ...(pageTopParts.length > 0 ? [{ id: `${page.id}.top`, rows: pageTopParts }] : []),
        ...mainGroups,
      ];

      if (advancedGroups.length > 0) {
        if (pageTopParts.length === 0 && mainGroups.length === 0) {
          groups.push(...advancedGroups);
        } else {
          const open = foldOf(folds, page.id), says = lineOf(page.advanced ?? [], here);
          const wrapRow = (row: TabRow | TabPage): TabRow | TabPage => "groups" in row ? row : {
            ...row,
            draw: drawn.draw(`fold:${row.id}`, [open, row.draw], () => drawWhenOpen(open, row.draw)),
          };
          groups.push({ id: `${page.id}.fold`, look: "advanced", rows: [bare(`${page.id}.advanced`, drawn.draw(`${page.id}.advanced`, [page, open, says.zh, options.stay], () => drawFoldRow(options.host, options.stay, advancedSettings, open, toWords(says))))] });
          for (const group of advancedGroups) groups.push({ ...group, rows: group.rows.map(wrapRow) });
        }
      }
      builtGroups = groups;
      return groups;
    };

    const tellsPart = page.tells ? partsById.get(page.tells) : undefined;
    const tellsSetting = (page.tells ? settingsById.get(page.tells) : undefined)
      ?? (page.id === "general" && !tellsPart ? settingsById.get("ui.language") : undefined)
      ?? (page.id === "sync" && !tellsPart ? settingsById.get("sync.git") : undefined);
    const entry: TabPage = {
      id: page.id,
      ...(page.icon ? { icon: page.icon } : {}),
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
      get groups() { return buildPageGroups(); },
    };
    pageEntries.push(entry);
    pageById.set(page.id, entry);
  }

  const grouped: TabGroup[] = [];
  const placed = new Set<PageId>();
  for (const section of PAGE_SECTIONS) {
    const rows = section.pages.map(id => pageById.get(id)).filter((p): p is TabPage => Boolean(p));
    if (rows.length === 0) continue;
    for (const p of rows) placed.add(p.id as PageId);
    grouped.push({ id: section.id, heading: sayName(section.heading, language), rows });
  }
  const extra = pageEntries.filter(p => !placed.has(p.id as PageId));
  if (extra.length > 0) grouped.push({ id: "orbit.pages.more", rows: extra });

  return { groups: grouped, drawn: drawn.now };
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

/** Ends the connection. `leadTo`: somebody is about to be shown this setting, so the part of its page in which it stands is open. */
export type Connected = Stop & { leadTo(setting: string): void };

export function connectSettingsTab(options: ConnectSettingsTabOptions): Connected {
  let latestModules: readonly ModuleState[] = [];
  let latestParts: readonly SettingsPartItem[] = [];
  let active = true;
  const catalog = state({ modules: latestModules, parts: latestParts, pages: new Map<string, string>(), paths: new Map<string, readonly string[]>() });
  const { finds, stay, tab, host, mod = modOf(host), folds = new Map<string, State<boolean>>() } = options;
  const searches = finds && drawSearch(host, {
    stay, tab, mod, ...finds,
    env: () => envOf(stay, catalog.value.modules),
    modules: () => catalog.value.modules,
    parts: () => catalog.value.parts,
    pages: () => catalog.value.pages,
    unfold: page => { foldOf(folds, page).value = true; },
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
      else if (page.id === "general" && byId.has("ui.language")) watched.set("ui.language", byId.get("ui.language")!);
      else if (page.id === "sync" && byId.has("sync.git")) watched.set("sync.git", byId.get("sync.git")!);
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
      folds,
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
          const next = rows.find(row => row.kind === "state" && row.tone === "warn" || row.kind === "item" && row.waits) as { readonly name: Name } | undefined;
          if (warning?.zh === next?.name.zh && warning?.en === next?.name.en) return;
          warning = next?.name;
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

  return Object.assign(() => {
    active = false;
    stopResume?.();
    stopTells?.();
    stopTells = undefined;
    stopEnvironment();
    stopParts();
    disconnectParts?.();
    stopModules();
  }, {
    leadTo(id: string) {
      const setting = latestModules.flatMap(({ settings = [] }) => settings).find(one => one.id === id && one.at);
      if (!setting) return;
      const { page, advanced } = levelOf(setting);
      if (advanced) foldOf(folds, page.id).value = true;
    },
  });
}
