import {
  explainMetric, forecastMetric, getPage, listPages, myPages, pages, queryMetric, recounted, setPage,
  type MetricId, type PageItem,
} from "../../contracts/metrics.ts";
import { Refusal, type Day, type KeyOf, type Name, type Of, type Screen, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, Disclosure, EmptyState, h, LoadingState, Metric, Native, Page, PlainField, PropertyList, Segmented,
  TextField, derived, mount, pair, sentence, state, type Child, type Fold, type From, type Life, type Opened, type Property, type State, type Surface, type Tool, type Words,
} from "../../ui/index.ts";
import { metricById, metricCatalog } from "./catalog.ts";

const words = {
  title: ["指标页面", "Metric pages"],
  menu: ["指标页面", "Metric pages"],
  newPage: ["新建指标页面", "New metric page"],
  save: ["保存页面", "Save page"],
  edit: ["编辑页面", "Edit page"],
  backToStats: ["返回统计", "Back to statistics"],
  backToList: ["全部指标页面", "All metric pages"],
  me: ["我", "Me"],
  everyone: ["全体", "Everyone"],
  mineTag: ["个人", "Personal"],
  sharedTag: ["共享", "Shared"],
  personalOnly: ["个人页面只留在这台电脑上。", "Personal pages stay on this computer."],
  sharedByMaintainer: ["共享页面由维护者发布。", "Shared pages are published by a maintainer."],
  pageScope: ["页面归属", "Page ownership"],
  emptyReason: ["还没有保存的指标页面", "No saved metric pages yet"],
  emptyDetail: ["新建一页，把常看的指标放在一起。", "Compose a page of the figures you check often."],
  nameLabel: ["页面名称", "Page name"],
  namePlaceholder: ["例如：每周交付", "For example: Weekly delivery"],
  tilePeriod: ["新加指标的时段", "Period for added figures"],
  days7: ["7 天", "7 days"],
  days28: ["28 天", "28 days"],
  days30: ["30 天", "30 days"],
  days56: ["56 天", "56 days"],
  days90: ["90 天", "90 days"],
  chosenCount: ["已选 {count} 个指标", "{count} metrics chosen"],
  add: ["添加", "Add"],
  remove: ["移除", "Remove"],
  unnamed: ["请先填写页面名称。", "Give the page a name first."],
  saveFailed: ["页面没有保存，请稍后重试。", "The page could not be saved. Try again."],
  noItems: ["这一页还没有问题，点“编辑页面”添加。", "This page has no questions yet; use Edit page to add some."],
  explain: ["说明", "Explain"],
  explainTab: ["指标说明", "Explanation"],
  explainSays: ["算法、版本与计入的数字", "Formula, version and what was counted"],
  forecastTab: ["完工预测", "Forecast"],
  forecastSays: ["按交付吞吐模拟的完工日期", "Completion dates simulated from delivery throughput"],
  metric: ["指标", "Metric"],
  state: ["状态", "State"],
  value: ["数值", "Value"],
  version: ["口径版本", "Definition version"],
  formula: ["算法", "Formula"],
  aggregation: ["聚合方式", "Aggregation"],
  numerator: ["分子", "Numerator"],
  denominator: ["分母", "Denominator"],
  bounds: ["上下界", "Bounds"],
  unit: ["单位", "Unit"],
  sources: ["数据来源", "Sources"],
  p50: ["中位完工日", "P50 completion"],
  p85: ["八成五完工日", "P85 completion"],
  p90Value: ["P90", "P90"],
  samples: ["样本天数", "Sample days"],
  seed: ["随机种子", "Seed"],
  remaining: ["剩余事项", "Items remaining"],
  window: ["采样窗口", "Sample window"],
  days: ["{count} 天", "{count} days"],
  unavailable: ["暂时读不到这个指标。", "This figure cannot be read right now."],
  questions: ["{count} 个问题", "{count} questions"],
} as const satisfies Record<string, Words>;

const stateWords = {
  known: ["已知", "Known"],
  "no-denominator": ["没有可除的分母", "No denominator"],
  incomplete: ["数据不完整", "Incomplete"],
  "module-off": ["来源模块未开启", "Source module off"],
  unknown: ["暂时无法计算", "Unknown"],
} as const satisfies Record<string, Words>;

type QueryOut = Of<typeof queryMetric.output>;
type ExplainOut = Of<typeof explainMetric.output>;
type ForecastOut = Of<typeof forecastMetric.output>;
type ListOut = Of<typeof listPages.output>;
type PageBody = Of<typeof getPage.output>;
type ItemAnswer = { readonly out?: QueryOut; readonly error?: unknown };

interface EditDraft {
  readonly key: string | null;
  readonly scope: State<string>;
  readonly name: State<string>;
  readonly items: State<readonly PageItem[]>;
  readonly if: string | undefined;
}

export interface PagesContext {
  readonly surface: Surface;
  readonly stay: Stay;
  readonly screen: Screen;
  readonly today: () => Day;
}

const dash: Words = ["—", "—"];
const both = (text: string): Words => [text, text];
const formatNumber = (n: number) => String(Number.isInteger(n) ? n : Math.round(n * 100) / 100);
const displayValue = (value: number, unit: Name): Words => both(formatNumber(unit.en === "%" ? Math.round(value * 1000) / 10 : value));
const stateWordsOf = (key: string): Words => (key in stateWords ? stateWords[key as keyof typeof stateWords] : stateWords.unknown);
const namesText = (names: readonly Name[]): Words => [names.map(one => one.zh).join("、"), names.map(one => one.en).join(", ")];
const fill = (text: Words, values: Readonly<Record<string, string>>): Words => [
  text[0].replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all),
  text[1].replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all),
];

function shell(host: Surface["ground"]["host"], cls: string, draw: () => Child, key?: string, span?: number): Child {
  return h(Native, {
    ...(key === undefined ? {} : { key }),
    mount: (el: HTMLElement, life: Life) => {
      el.classList.add("orbit-metrics-shell", cls);
      if (span !== undefined) el.dataset.span = String(Math.min(12, Math.max(1, span)));
      const sub = mount(host, el, draw);
      life.own(() => sub.end());
    },
  });
}

export function metricPages(ctx: PagesContext) {
  const { surface, stay, screen } = ctx, { life, ground } = surface, host = ground.host;
  const open = state(false), pageId = state<string | null>(null), editing = state<EditDraft | null>(null);
  const inspectMetric = state(""), tab = state<Opened>("explain"), who = state("me");
  const refresh = state(0), problem = state<Words | null>(null), roleTick = state(0), draftDays = state("30");
  const fcDays = state("28"), fcRemaining = state("10");
  life.own(stay.rights(() => { roleTick.value += 1; }));
  stay.on(recounted, () => { refresh.value += 1; });

  const isMaintainer = derived(() => { roleTick.value; return stay.role() === "maintainer"; });
  const listed = surface.answer<ListOut, { scope: "all" }>(listPages, () => { refresh.value; return open.value ? { scope: "all" } : null; });
  const opened = surface.answer<PageBody, { page: string }>(getPage, () => {
    refresh.value;
    return open.value && pageId.value && !editing.value ? { page: pageId.value } : null;
  });
  const bodyNow = derived<PageBody | undefined>(() => opened.value.value);
  const listedNow = derived<ListOut | undefined>(() => listed.value.value);
  const pageItems = derived<readonly PageItem[]>(() => editing.value ? editing.value.items.value : bodyNow.value?.items ?? []);
  const answers = state<Readonly<Record<number, ItemAnswer>>>({});

  life.effect(() => {
    if (!open.value || editing.value || pageId.value === null) return;
    const list = bodyNow.value?.items ?? [];
    if (!list.some(one => one.metric === inspectMetric.value)) inspectMetric.value = list[0]?.metric ?? "";
  });

  life.effect(() => {
    if (!open.value || editing.value || pageId.value === null) { answers.value = {}; return; }
    const shown = pageItems.value, whoNow = who.value, at = ctx.today();
    refresh.value;
    const got = new Map<number, ItemAnswer>(), stops: (() => void)[] = [];
    answers.value = {};
    for (const [index, item] of shown.entries()) {
      stops.push(stay.answer(queryMetric, { metric: item.metric, metricVersion: item.version, days: item.days, who: whoNow, to: at },
        out => { got.set(index, { out }); answers.value = Object.fromEntries(got); },
        error => { got.set(index, { error }); answers.value = Object.fromEntries(got); }));
    }
    return () => { for (const stop of stops) stop(); };
  });

  const currentItem = derived<PageItem | undefined>(() => {
    if (!open.value || editing.value || pageId.value === null) return undefined;
    const list = bodyNow.value?.items ?? [];
    return list.find(one => one.metric === inspectMetric.value) ?? list[0];
  });

  const explained = surface.answer<ExplainOut, Of<typeof explainMetric.input>>(explainMetric, () => {
    const one = currentItem.value;
    return one ? { metric: one.metric, metricVersion: one.version, days: one.days, who: who.value, to: ctx.today() } : null;
  });
  const forecast = surface.answer<ForecastOut, Of<typeof forecastMetric.input>>(forecastMetric, () => {
    if (!open.value || editing.value || pageId.value === null) return null;
    const count = Math.max(1, Math.min(1000, Math.round(Number(fcRemaining.value) || 10)));
    return { metric: "flow.throughput" as MetricId, remaining: count, days: fcDays.value === "56" ? 56 : 28, seed: 42, who: who.value, to: ctx.today() };
  });

  const pagesList = derived(() => listedNow.value?.pages ?? []);
  const canEditCurrent = derived(() => {
    const body = bodyNow.value;
    if (!body) return false;
    return body.scope === "mine" || (body.scope === "shared" && stay.workspace.kind === "team" && isMaintainer.value);
  });

  function refText(error: unknown, fallback: Words): Words {
    return error instanceof Refusal && error.says ? pair(error.says) : fallback;
  }

  function showList() {
    open.value = true; pageId.value = null; editing.value = null; problem.value = null; refresh.value += 1;
  }

  function showStatistics() {
    open.value = false; pageId.value = null; editing.value = null; problem.value = null;
  }

  function openPage(id: string) {
    open.value = true; pageId.value = id; editing.value = null; inspectMetric.value = ""; tab.value = "explain"; problem.value = null; refresh.value += 1;
  }

  function reindex(list: readonly PageItem[]): PageItem[] {
    return list.map((one, i) => ({ ...one, col: (i % 3) * 4 + 1, row: Math.floor(i / 3), span: 4 }));
  }

  function startNew() {
    open.value = true; pageId.value = null; problem.value = null;
    editing.value = { key: null, scope: state("mine"), name: state(""), items: state([]), if: undefined };
  }

  function startEdit() {
    const body = bodyNow.value;
    if (!body || !canEditCurrent.peek()) return;
    const key = body.page as KeyOf<typeof pages>, row = body.scope === "shared" ? stay.get(pages, key) : stay.get(myPages, body.page as KeyOf<typeof myPages>);
    problem.value = null;
    editing.value = { key: body.page, scope: state(body.scope), name: state(body.name), items: state(body.items.map(one => ({ ...one }))), if: row ? String(row.$.revision) : undefined };
  }

  function goBack() {
    if (editing.value) {
      const backTo = editing.value.key;
      editing.value = null; problem.value = null;
      if (backTo) openPage(backTo); else showList();
      return;
    }
    if (pageId.value) showList(); else showStatistics();
  }

  async function saveDraft(event?: Event) {
    const draft = editing.value;
    if (!draft) return;
    const name = draft.name.value.trim(), scope = draft.scope.value === "shared" ? "shared" as const : "mine" as const;
    if (!name) { problem.value = words.unnamed; return; }
    if (scope === "shared" && (stay.workspace.kind !== "team" || !isMaintainer.peek())) {
      problem.value = pair(setPage.refuses!["not-maintainer"]!); return;
    }
    const pressed = event ? screen.pressed(event) : undefined;
    try {
      const { out } = await stay.call(setPage, {
        ...(draft.key ? { page: draft.key } : {}), name, scope, items: reindex(draft.items.value),
        ...(draft.if !== undefined ? { if: draft.if } : {}),
      }, pressed ? { press: pressed } : {});
      editing.value = null; problem.value = null; openPage(out.page);
    } catch (error) {
      problem.value = refText(error, words.saveFailed); refresh.value += 1;
    }
  }

  function toggleMetric(metric: MetricId) {
    const draft = editing.value;
    if (!draft) return;
    const held = draft.items.value, def = metricById.get(metric);
    if (held.some(one => one.metric === metric)) { draft.items.value = reindex(held.filter(one => one.metric !== metric)); return; }
    if (!def || held.length >= 40) return;
    const period = Number(draftDays.value);
    draft.items.value = reindex([...held, { widget: "figure", metric, version: def.version, days: period, col: 1, row: 0, span: 4 }]);
  }

  function stateSentence(q: { readonly state: string; readonly bounds?: { readonly min: number | null; readonly max: number | null } }): Words {
    const base = stateWordsOf(q.state);
    if (q.state !== "incomplete" || !q.bounds) return base;
    const min = q.bounds.min === null ? "—" : formatNumber(q.bounds.min), max = q.bounds.max === null ? "—" : formatNumber(q.bounds.max);
    return [base[0] + "（" + min + " – " + max + "）", base[1] + " (" + min + " – " + max + ")"];
  }

  function figureTile(index: number, item: PageItem): Child {
    const def = metricById.get(item.metric);
    const label = def ? pair(def.name) : both(item.metric), how = def ? pair(def.how) : label;
    const openExplain = () => { inspectMetric.value = item.metric; tab.value = "explain"; };
    const draw = (): Child => {
      const got = answers.value[index];
      if (!got) return h(LoadingState, { kind: "inline" });
      if (got.error) return h(AlertBar, { tone: "ink", text: refText(got.error, words.unavailable) });
      const q = got.out!, known = q.state === "known" && q.value !== null;
      const change: Words = q.state === "known"
        ? (q.percentiles?.p90 != null ? both("P90 " + formatNumber(q.percentiles.p90)) : [item.days + " 天", item.days + " days"])
        : stateSentence(q);
      return [
        h(Metric, {
          label, how, change,
          ...(known ? { value: displayValue(q.value!, q.unit), unit: pair(q.unit) } : {}),
          ...(known && q.unit.en === "%" ? { share: Math.max(0, Math.min(1, q.value!)) } : {}),
          onPress: openExplain,
        }),
        h(ActionRow, { label: words.explain }, h(Button, { label: words.explain, onPress: openExplain })),
      ];
    };
    return shell(host, "orbit-metrics-page-cell", draw, `tile-${index}-${item.metric}-${item.days}`, item.span);
  }

  function drawExplain(): Child {
    const ex = explained.value.value, err = explained.error.value;
    if (err) return h(AlertBar, { tone: "ink", text: refText(err, words.unavailable) });
    if (!ex) return h(LoadingState, { kind: "inline" });
    const known = ex.state === "known" && ex.value !== null;
    const props: Property[] = [
      { id: "metric", name: words.metric, draw: pair(ex.name) },
      { id: "state", name: words.state, draw: stateWordsOf(ex.state) },
      { id: "value", name: words.value, draw: known ? displayValue(ex.value!, ex.unit) : dash },
      { id: "version", name: words.version, draw: String(ex.version) },
      { id: "formula", name: words.formula, draw: pair(ex.formula) },
      { id: "aggregation", name: words.aggregation, draw: pair(ex.aggregation) },
      { id: "numerator", name: words.numerator, draw: ex.numerator === null ? dash : formatNumber(ex.numerator) },
      { id: "denominator", name: words.denominator, draw: ex.denominator === null ? dash : formatNumber(ex.denominator) },
      { id: "unit", name: words.unit, draw: pair(ex.unit) },
      { id: "sources", name: words.sources, draw: namesText(ex.sources) },
    ];
    if (ex.bounds) props.push({ id: "bounds", name: words.bounds, draw: stateSentence(ex) });
    if (ex.percentiles) props.push({ id: "p90", name: words.p90Value, draw: ex.percentiles.p90 === null ? dash : formatNumber(ex.percentiles.p90) });
    return [h(PropertyList, { label: words.explainTab, properties: props }), ...ex.missing.map(reason => sentence(pair(reason), {}, "side"))];
  }

  function drawForecast(): Child {
    const f = forecast.value.value, err = forecast.error.value;
    const controls = h(ActionRow, { label: words.window },
      h(Segmented, { label: words.window, value: fcDays, options: [{ id: "28", label: words.days28 }, { id: "56", label: words.days56 }] }),
      h(PlainField, { label: words.remaining, kind: "number", min: 1, max: 1000, steps: true, place: "cell", value: fcRemaining, onCommit: value => { fcRemaining.value = value; } }),
    );
    if (err) return [controls, h(AlertBar, { tone: "warn", text: refText(err, words.unavailable) })];
    if (!f) return [controls, h(LoadingState, { kind: "inline" })];
    const props: Property[] = [
      { id: "state", name: words.state, draw: stateWordsOf(f.state) },
      { id: "p50", name: words.p50, draw: f.p50 ?? dash },
      { id: "p85", name: words.p85, draw: f.p85 ?? dash },
      { id: "window", name: words.window, draw: fill(words.days, { count: String(f.days) }) },
      { id: "samples", name: words.samples, draw: String(f.samples) },
      { id: "seed", name: words.seed, draw: String(f.seed) },
    ];
    return [controls, h(PropertyList, { label: words.forecastTab, properties: props }), ...f.missing.map(reason => sentence(pair(reason), {}, "side"))];
  }

  function inspector(): Child {
    const body = bodyNow.value;
    if (!body) return null;
    if (!body.items.length) return sentence(words.noItems, {}, "side");
    const chosen = currentItem.value, def = chosen ? metricById.get(chosen.metric) : undefined;
    const folds: Fold[] = [
      { id: "explain", name: words.explainTab, says: words.explainSays, draw: drawExplain },
      { id: "forecast", name: words.forecastTab, says: words.forecastSays, draw: drawForecast },
    ];
    return shell(host, "orbit-metrics-inspector", () => h(Disclosure, {
      label: chosen && def ? pair(def.name) : words.explainTab, place: "metrics.layer-inspector", as: "tabs", folds, open: tab,
    }), "inspector-" + (pageId.value ?? "none"));
  }

  function drawList(): Child {
    const rows = pagesList.value, err = listed.error.value;
    if (err) return h(AlertBar, { tone: "warn", text: refText(err, words.unavailable) });
    if (!rows.length) return h(EmptyState, { reason: words.emptyReason, detail: words.emptyDetail, density: "page" });
    return shell(host, "orbit-metrics-page-list", () => rows.map(row => {
      const tag = row.scope === "shared" ? words.sharedTag : words.mineTag;
      const facts: Words = [tag[0] + " · " + fill(words.questions, { count: String(row.items) })[0], tag[1] + " · " + fill(words.questions, { count: String(row.items) })[1]];
      return h(ActionRow, { key: row.page, label: both(row.name), end: sentence(words.questions, { count: both(String(row.items)) }, "side") },
        h(Button, { label: both(row.name), onPress: () => openPage(row.page) }),
        sentence(facts, {}, "side"));
    }), "list-" + rows.map(row => row.page + ":" + row.name + ":" + row.items).join("|"));
  }

  function drawComposer(draft: EditDraft): Child {
    const available = metricCatalog.filter(one => one.available);
    return shell(host, "orbit-metrics-composer", () => [
      h(TextField, { label: words.nameLabel, value: draft.name, placeholder: words.namePlaceholder }),
      h(ActionRow, { label: words.pageScope }, h(Segmented, {
        label: words.pageScope, value: draft.scope,
        options: [{ id: "mine", label: words.mineTag }, ...stay.workspace.kind === "team" && isMaintainer.value ? [{ id: "shared", label: words.sharedTag }] : []],
      })),
      sentence(stay.workspace.kind === "team" ? (isMaintainer.value ? words.sharedByMaintainer : words.personalOnly) : words.personalOnly, {}, "side"),
      h(ActionRow, { label: words.tilePeriod },
        h(Segmented, { label: words.tilePeriod, value: draftDays, options: [{ id: "7", label: words.days7 }, { id: "30", label: words.days30 }, { id: "90", label: words.days90 }] })),
      sentence(words.chosenCount, { count: both(String(draft.items.value.length)) }, "side"),
      shell(host, "orbit-metrics-catalog", () => available.map(def => {
        const on = draft.items.value.some(one => one.metric === def.metric);
        return h(ActionRow, { key: def.metric, label: pair(def.name), end: h(Button, { label: on ? words.remove : words.add, icon: on ? "check" : "plus", onPress: () => toggleMetric(def.metric) }) },
          sentence(pair(def.name), {}));
      })),
    ], "composer-" + (draft.key ?? "new"));
  }

  function drawDetail(): Child {
    const body = bodyNow.value;
    if (!body) return h(LoadingState, { kind: "inline" });
    return [
      body.items.length ? shell(host, "orbit-metrics-page-grid", () => body.items.map((item, index) => figureTile(index, item)), "grid-" + body.page + "-" + body.items.map(one => one.metric + ":" + one.days).join("|")) : null,
      inspector(),
    ];
  }

  const titleNow = (): Words => editing.value ? (editing.value.key ? words.edit : words.newPage) : pageId.value && bodyNow.value ? both(bodyNow.value.name) : words.title;
  const backNow = (): { readonly label: Words; readonly onPress: () => void } => ({ label: editing.value && pageId.value && bodyNow.value ? both(bodyNow.value.name) : pageId.value || editing.value ? (editing.value ? words.backToList : words.backToList) : words.backToStats, onPress: goBack });

  const menuLine = () => ({ id: "metrics.pages.menu", label: words.menu, icon: "layout-dashboard", onPress: showList });

  return {
    isOpen: () => open.value,
    showList,
    title: titleNow,
    moreLine: menuLine,
    page: (): Child => {
      const views = stay.workspace.kind === "team" && !editing.value && pageId.value
        ? { label: ["统计范围", "Whose numbers"] as Words, value: who as State<string>, options: [{ id: "me", label: words.me }, { id: "everyone", label: words.everyone }] }
        : undefined;
      const tools: readonly Tool[] = !editing.value && pageId.value && canEditCurrent.value
        ? [{ id: "metrics.page-edit", label: words.edit, icon: "settings-2", onPress: () => startEdit() }] : [];
      const act = editing.value
        ? { label: words.save, icon: "check", tone: "main" as const, onPress: ({ event }: From) => saveDraft(event) }
        : !pageId.value ? { label: words.newPage, icon: "plus", tone: "main" as const, onPress: () => startNew() } : undefined;
      return h(Page, {
        title: titleNow(), back: backNow(), ...views ? { views } : {}, tools, ...act ? { act } : {},
        more: () => [menuLine()],
        news: problem.value ? h(AlertBar, { tone: "crit", text: problem.value }) : null,
      }, editing.value ? drawComposer(editing.value) : pageId.value ? drawDetail() : drawList());
    },
  };
}
