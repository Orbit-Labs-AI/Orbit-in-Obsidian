import { counted, histories, listMetrics, openStatistics, periods, recounted, runCount, type Answer, type Asked, type Metric, type MetricId, type Part } from "../../contracts/metrics.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { Refusal, settings, type Day, type Draw, type Of } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import { addDays, daysBetween, isDay } from "../../shared/day.ts";
import { ActionRow, AlertBar, Button, ChartGrid, copyChartRows, DateSlip, derived, EditableWord, FilterChip, h, LoadingState, choiceMenu, mount, Page, pair, popover, sentence, state, toast, UnfoldingAction, today, uncopiedRows, type ChartTile, type Child, type Line, type State, type Tool, type Words } from "../../ui/index.ts";
import { alone } from "./alone.ts";
import { byMemberAllowed } from "./population.ts";
import { team } from "./team.ts";
import { figureChoices, front, hasCourse, inFront } from "./front.ts";
import { isFigure } from "./widgets/figures.ts";
import { metricsOf, type Source } from "./sources.ts";
import type { Seen, Widget } from "./widget.ts";
import { metricPages } from "./pages-view.ts";
import { dayOf, spanOf } from "./words.ts";

const YEAR = 371, advanced: Words = ["高级", "Advanced"];
const words = {
  grid: ["全部数字", "All numbers"], return: ["返回", "Back"], copy: ["复制为 CSV", "Copy as CSV"],
  title: ["统计", "Statistics"], days: ["时段", "Period"], day: ["日期", "Day"], choose: ["查看某一天…", "Look at one day…"], whose: ["统计范围", "Whose figures"], metric: ["指标", "Metric"], arrange: ["自定义", "Customize"], done: ["完成", "Done"], again: ["重试", "Try again"],
  failed: ["暂时读不到统计数字。", "The numbers can’t be read right now."], history: ["Git 历史", "Git history"], table: ["查看数据表", "View data table"], chart: ["查看趋势图", "View as chart"],
} as const satisfies Record<string, Words>;

export interface Subject {
  readonly version: string | null;
  readonly openFolder: (path: string) => void;
}

interface Look { readonly who?: string; readonly centre: string; readonly all: boolean; readonly days: number; readonly day: Day | null; readonly metrics: Readonly<Record<string, string>>; readonly from: string }
/** What the tab showed last, unless it was opened with something else since. */
function lookOf(kept: unknown, input: Of<typeof openStatistics.input> | undefined): Look {
  const from = JSON.stringify(input ?? {}), { centre, all, days, day, metrics, who, from: was } = (kept ?? {}) as { readonly [part in keyof Look]?: unknown }, asked = was !== from ? input : undefined;
  return {
    ...typeof who === "string" && { who }, ...asked?.who && { who: asked.who },
    centre: typeof centre === "string" ? centre : "words", all: all === true,
    days: asked?.days ?? (typeof days === "number" ? days : 30), day: asked?.day ?? (asked?.days === undefined && isDay(day) ? day as Day : null),
    metrics: Object.fromEntries(Object.entries(metrics ?? {}).filter((one): one is [string, string] => typeof one[1] === "string")), from,
  };
}

export const page = ({ version, openFolder }: Subject): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { life, ground } = surface, { language } = ground.host, look = lookOf(screen.look, screen.input as Of<typeof openStatistics.input> | undefined), now = today(ground, life);
    const layer = metricPages({ surface, stay, screen, today: () => now.peek() as Day });
    surface.title(derived(() => layer.isOpen() ? layer.title() : words.title));
    const centre = state(look.centre), grid = state(look.all), uncopied = state<State<string> | null>(null);
    const days = state(String(look.days)), day = state<Day | null>(null), again = state(0), arranging = state(false), table = state(false), shown = state<readonly string[] | null>(null), chosen = new Map<string, State<string>>();
    const together = stay.workspace.kind === "team";
    const allowed = state(together && byMemberAllowed(stay));
    const initial = look.who === stay.me ? "me" : look.who;
    const who = state(!together || initial === "me" ? "me" : allowed.peek() && initial ? initial : "everyone");
    const own = derived(() => who.value === "me");
    const identity = state<IdentityReads | undefined>(undefined), revision = state(0);
    if (together) {
      life.own(stay.items(identityReads, ([item]) => {
        identity.value = item?.code;
        if (item && !item.code) void item.load().then(code => { if (!life.ended) identity.value = code; }, error => ground.report(error));
      }));
      stay.on(identityChanged, () => { revision.value++; });
    }
    if (together) life.own(stay.live(settings, { where: row => row.id === "metrics" }, () => {
      allowed.value = byMemberAllowed(stay);
      if (!allowed.peek() && who.peek() !== "me") who.value = "everyone";
    }));
    const label = (person: string): Words => {
      revision.value;
      if (person === "everyone") return ["全体", "Everyone"];
      if (person === "me" || person === stay.me) return ["我", "Me"];
      return authorLabel(nameAuthor({ person }, { workspace: "team", me: stay.me, identity: identity.value, nameOf: key => stay.nameOf(key) }));
    };
    const inspect = (person: string) => { if (allowed.peek()) who.value = person === stay.me ? "me" : person; };
    const personal = alone(version, together);
    const widgets = derived(() => own.value ? personal : team(version, who.value === "everyone", label, allowed.value ? inspect : null, text => toast(ground, { key: "metrics.pair", text })));
    const place = derived(() => own.value ? "metrics" : "metrics.team");
    const sources = surface.watch<readonly Source[] | null>(show => stay.items(counted, all => show(all)), null);
    const metrics = derived(() => new Map<string, Metric>(sources.value ? metricsOf(sources.value, stay.workspace.kind, own.value).map(one => [one.id, one]) : []));
    const known = (ids: readonly MetricId[]) => ids.filter(id => metrics.value.has(id));
    const standing = derived(() => widgets.value.filter(({ needs }) => !needs.metrics.length || known(needs.metrics).length > 0));
    /** Nothing is asked for what is hidden. As text, so that the same needs are the same question. */
    const selected = derived(() => standing.value.filter(one => grid.value ? shown.value?.includes(one.id) : inFront(one)));
    const needed = (of: (widget: Widget) => readonly string[]) => derived(() => [...new Set(selected.value.flatMap(of))].join(" "));
    const some = needed(({ needs }) => known(needs.metrics)), also = needed(({ needs }) => needs.also);
    const some371 = needed(one => grid.value ? one.needs.year ? known(one.needs.metrics) : []
      : days.value === "365" && isFigure(one) ? known([...one.of, "metrics.notes", "metrics.active-days"]) : []);
    const listOf = <T extends string>(text: string) => text ? text.split(" ") as T[] : [];
    const ask = (span: number, to: Day, metrics: string, also: string): Asked | null => { again.value; return metrics || also ? { ...together && { who: who.value }, days: span, to, metrics: listOf<MetricId>(metrics), also: listOf<Part>(also) } : null; };
    const answer = (input: () => Asked | null) => surface.answer<Answer, Asked>(listMetrics, () => {
      identity.value;
      revision.value;
      return input();
    });
    const roster = answer(() => allowed.value ? { who: "everyone", to: now.value as Day, days: Number(days.value), metrics: [], also: ["people"] } : null);
    const current = (answer: Answer | undefined) => answer?.who === who.value ? answer : undefined;
    const period = answer(() => ask(Number(days.value), now.value as Day, some.value, also.value));
    const single = answer(() => day.value && ask(1, day.value, some.value, also.value));
    const year = answer(() => some371.value ? ask(YEAR, now.value as Day, some371.value, "days") : null);
    stay.on(recounted, () => { again.value += 1; });
    const count = () => {
      if (stay.may(runCount, {}).yes) void stay.call(runCount, {}).then(undefined, error => {
        if (!life.ended && !(error instanceof Refusal && error.code === "unread")) ground.report(error);
      });
    };
    life.after(0, count);
    /** The day and its numbers change together: until they are there, everything stays as it was. */
    let last: { readonly day: Day | null; readonly answer: Answer | undefined } = { day: null, answer: undefined };
    const focus = derived(() => {
      const wanted = day.value, found = current(single.value.value);
      if (last.answer && !current(last.answer)) last = { day: null, answer: undefined };
      return last = wanted === null ? { day: null, answer: current(period.value.value) } : found?.to === wanted ? { day: wanted, answer: found } : last;
    });

    const choose = (to: Day | null) => {
      if (to === null || to === day.peek() || daysBetween(to, now.peek()) < 0) { day.value = null; return; }
      const span = daysBetween(to, now.peek()) + 1, wider = span > Number(days.peek()) ? periods.find(one => one >= span) : undefined;
      if (wider) days.value = String(wider);
      day.value = to;
    };
    if (look.day) choose(look.day);
    const pickOf = ({ id, choice = [] }: Widget) => { let one = chosen.get(id); if (!one) chosen.set(id, one = state(look.metrics[id] ?? choice[0] ?? "")); return one; };
    life.effect(() => { screen.keep?.({ who: who.value, centre: centre.value, all: grid.value, days: Number(days.value), day: day.value, metrics: Object.fromEntries(widgets.value.filter(one => one.choice).map(one => [one.id, pickOf(one).value])), from: look.from }); });
    life.on(screen.el, "keydown", event => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || !(arranging.peek() || day.peek() || grid.peek())) return;
      event.preventDefault();
      if (arranging.peek()) arranging.value = false; else if (day.peek()) day.value = null; else grid.value = false;
    });

    const metricOf = (widget: Widget): Metric => { const ids = known(widget.choice ?? widget.needs.metrics); return metrics.value.get(widget.choice && ids.includes(pickOf(widget).value as MetricId) ? pickOf(widget).value : ids[0] ?? "metrics.words")!; };
    /** What was asked before a widget was added doesn't hold its numbers yet. */
    const holds = ({ needs }: Widget, answer: Answer) => known(needs.metrics).every(id => metrics.value.get(id)!.now || answer.figures.some(one => one.metric === id)) && needs.also.every(part => part === "people" || answer[part] !== undefined);
    const seenBy = (widget: Widget): Seen | null => {
      const all = current(period.value.value), { day, answer } = focus.value;
      if (!all || !answer || !holds(widget, all) || !holds(widget, answer)) return null;
      const metric = metricOf(widget), options = known(widget.choice ?? []).map(id => ({ id, label: nameOf(metrics.value.get(id)!) }));
      return {
        period: all, today: now.value as Day, shown: answer, year: current(year.value.value) ?? null, day, choose, openFolder, metric, define: id => metrics.value.get(id),
        choice: options.length > 0 && h(EditableWord, { name: words.metric, value: nameOf(metric), change: { options, value: pickOf(widget) } }),
      };
    };
    const nameOf = ({ name }: Metric): Words => pair(name);
    const tileOf = (widget: Widget): ChartTile => {
      const seen = seenBy(widget), metric = seen?.metric ?? metricOf(widget), about = widget.about ?? pair(metric.how);
      return {
        id: widget.id, title: widget.title ?? nameOf(metric), wide: widget.wide, ...widget.advanced && { starts: "hidden", group: advanced },
        about: widget.choice ? [`${about[0]}\n${metric.name.zh}：${metric.how.zh}`, `${about[1]}\n${metric.name.en}: ${metric.how.en}`] : about,
        ...widget.heading && (seen || !widget.choice) && { heading: widget.heading(seen!) },
        ...seen && widget.rows && { rows: () => widget.rows!(seen).map(row => row.map(cell => Array.isArray(cell) ? cell[language.value === "zh" ? 0 : 1] : cell as string | number | null)) },
        draw: () => seen ? widget.draw(seen) : h(LoadingState, { kind: "inline" }),
      };
    };

    /** A day that the period no longer holds goes with it. */
    life.effect(() => { const span = Number(days.value), at = day.peek(); if (at && daysBetween(at, now.peek()) >= span) day.value = null; });
    const spans = [...new Set<number>([...periods, look.days])].sort((a, b) => a - b).map(one => { const [zh, en] = spanOf(one); return { id: String(one), label: [zh, en.charAt(0).toUpperCase() + en.slice(1)] as Words }; });
    const scopeTool = derived((): readonly Tool[] => {
      if (!together) return [];
      const people = allowed.value ? roster.value.value?.people ?? [] : [];
      const choices = new Set(["everyone", "me", ...people.map(row => row.person).filter(person => person !== stay.me)]);
      return [{ id: "metrics.who", label: words.whose, icon: "users", onPress: choiceMenu(words.whose, [...choices], id => ({
        id: `metrics.who.${id}`, label: label(id), current: who.value === id, onPress: () => { who.value = id; },
      })) }];
    });
    const shownTiles = () => standing.value.filter(({ offered }) => !offered || (period.value.value && offered(period.value.value)));
    const tableTool = () => !grid.value && hasCourse(shownTiles(), seenBy, centre) ? { label: table.value ? words.chart : words.table, icon: table.value ? "chart-column" : "table-2", onPress: () => { table.value = !table.peek(); } } : null;
    const more = (): readonly Line[] => {
      const daily = standing.peek().find(one => one.id === "daily"), rows = daily && tileOf(daily).rows;
      const others = grid.peek() ? [] : figureChoices(shownTiles(), seenBy, centre), tabled = tableTool();
      return [
        ...others.map(choice => ({ id: `metrics.figure.${choice.id}`, label: choice.label, icon: "chart-column", onPress: () => { choice.onPress(); } })),
        ...tabled && ground.host.hands.value.form === "phone" ? [{ id: "metrics.table", ...tabled }] : [],
        ...grid.peek() ? [] : [{ id: "metrics.grid", label: words.grid, icon: "layout-dashboard", onPress: () => { grid.value = true; } }],
        { id: "metrics.day", label: words.choose, icon: "calendar", onPress: popover({ title: words.day, head: "heard", draw: close => h(DateSlip, { spec: {
          label: words.day, savedDate: day.peek() ?? "", savedTime: "", savedRepeat: "", today: now.value, withTime: false, withRepeat: false, clearable: false, chineseHolidays: false, cues: [],
          onCommit: to => { if (to && to !== day.peek()) choose(to as Day); close(); }, onClear: () => {}, onClose: () => close(),
        } }) }) },
        ...rows ? [{ id: "metrics.copy", label: words.copy, icon: "copy", onPress: async () => { uncopied.value = await copyChartRows(ground, place.peek(), rows()); } }] : [],
        layer.moreLine(),
      ];
    };
    const tools = (): readonly Tool[] => !grid.value ? scopeTool.value : [
      ...scopeTool.value,
      ...arranging.value ? [] : [{ id: "metrics.back", icon: "arrow-left", label: words.return, onPress: () => { grid.value = false; } }],
      { id: "metrics.arrange", icon: arranging.value ? "check" : "settings-2", label: arranging.value ? words.done : words.arrange, onPress: () => { arranging.value = !arranging.peek(); } },
    ];
    /** Whose numbers these are, and the one day that somebody looks at. */
    const narrowing = (): Child => {
      const { day } = focus.value, tabled = ground.host.hands.value.form === "phone" ? null : tableTool();
      return [
        day && h(FilterChip, { key: "day", label: dayOf(day), onRemove: () => { choose(null); } }),
        together && who.value !== "everyone" && h(FilterChip, { key: "who", label: label(who.value), onRemove: () => { who.value = "everyone"; } }),
        tabled && h(UnfoldingAction, { key: "table", ...tabled, words: "icon", pressed: table.value }),
      ];
    };
    return () => {
      if (layer.isOpen()) return layer.page();
      const { coverage } = focus.value.answer ?? {}, error = period.error.value ?? single.error.value ?? year.error.value, tiles = shownTiles();
      const problem = Boolean(error) && (error instanceof Refusal ? pair(error.says) : words.failed), unread = !error && coverage?.history === "failed";
      const says = coverage?.says.filter(one => one.zh !== histories.failed.zh) ?? [];
      const retry = () => { if (coverage?.history === "failed") count(); again.value += 1; };
      const coverageText: Words | undefined = says.length > 0 ? [says.map(one => one.zh).join(""), says.map(one => one.en).join(" ")] : undefined;
      const inTrend = coverageText && !grid.value && days.value !== "365" && hasCourse(tiles, seenBy, centre);
      return h(Page, {
        title: words.title, beside: inTrend ? undefined : coverageText, tools: tools(), more, wide: grid.value, views: { label: words.days, value: days, options: spans }, counts: narrowing(),
        news: problem && h(AlertBar, { tone: "crit", text: problem, exits: [{ label: words.again, onPress: retry }] }),
        foot: unread && h(ActionRow, { label: words.history, end: h(Button, { label: words.again, onPress: retry }) }, sentence(pair(histories.failed), {}, "side")),
      },
        uncopied.value && uncopiedRows(uncopied.value),
        sources.value && (grid.value
          ? h(ChartGrid, { key: place.value, label: words.title, place: place.value, tiles: tiles.map(tileOf), arranging, onShown: ids => { shown.value = ids; } })
          : front(place.value, tiles, seenBy, centre, days.value === "365", table, inTrend ? coverageText : undefined)));
    };
  });
};
