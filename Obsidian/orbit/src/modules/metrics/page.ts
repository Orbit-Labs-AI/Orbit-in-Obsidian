import { counted, listMetrics, openStatistics, periods, recounted, type Answer, type Asked, type Metric, type MetricId, type Part } from "../../contracts/metrics.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { Refusal, settings, type Day, type Draw, type Of } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import { addDays, daysBetween, isDay } from "../../shared/day.ts";
import { ActionRow, toast, AlertBar, Button, ChartGrid, copyChartRows, menu, uncopiedRows, UnfoldingAction, DateSlip, derived, EditableWord, fill, h, LoadingState, mount, Page, sentence, state, today, type ChartTile, type State, type Words } from "../../ui/index.ts";
import { alone } from "./alone.ts";
import { byMemberAllowed } from "./population.ts";
import { team } from "./team.ts";
import { front, inFront } from "./front.ts";
import { isFigure } from "./widgets/figures.ts";
import { metricsOf, type Source } from "./sources.ts";
import type { Seen, Widget } from "./widget.ts";
import { dayOf, spanOf } from "./words.ts";

const YEAR = 371, advanced: Words = ["高级", "Advanced"];
const words = {
  more: ["更多", "More"], grid: ["全部数字", "All numbers"], return: ["返回", "Back"], copy: ["复制为 CSV", "Copy as CSV"],
  title: ["统计", "Statistics"], days: ["时段", "Period"], day: ["日期", "Day"], metric: ["指标", "Metric"], arrange: ["自定义", "Customize"], done: ["完成", "Done"], again: ["重试", "Try again"],
  failed: ["暂时读不到统计数字。", "The numbers can’t be read right now."], back: ["最近 {days}", "the last {days}"],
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
    surface.title(words.title);
    const { life, ground } = surface, { language } = ground.host, look = lookOf(screen.look, screen.input as Of<typeof openStatistics.input> | undefined), now = today(ground, life);
    const centre = state(look.centre), grid = state(look.all), uncopied = state<State<string> | null>(null);
    const days = state(String(look.days)), day = state<Day | null>(null), again = state(0), arranging = state(false), shown = state<readonly string[] | null>(null), chosen = new Map<string, State<string>>();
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
    const roster = surface.answer<Answer, Asked>(listMetrics, () => allowed.value ? { who: "everyone", to: now.value as Day, days: Number(days.value), metrics: [], also: ["people"] } : null);
    const current = (answer: Answer | undefined) => answer?.who === who.value ? answer : undefined;
    const period = surface.answer<Answer, Asked>(listMetrics, () => ask(Number(days.value), now.value as Day, some.value, also.value));
    const single = surface.answer<Answer, Asked>(listMetrics, () => day.value && ask(1, day.value, some.value, also.value));
    const year = surface.answer<Answer, Asked>(listMetrics, () => some371.value ? ask(YEAR, now.value as Day, some371.value, "days") : null);
    stay.on(recounted, () => { again.value += 1; });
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

    const metricOf = (widget: Widget): Metric => { const ids = widget.choice ? known(widget.choice) : known(widget.needs.metrics); return metrics.value.get(widget.choice && ids.includes(pickOf(widget).value as MetricId) ? pickOf(widget).value : ids[0] ?? "metrics.words")!; };
    /** What was asked before a widget was added doesn't hold its numbers yet. */
    const holds = ({ needs }: Widget, answer: Answer) => known(needs.metrics).every(id => metrics.value.get(id)!.now || answer.figures.some(one => one.metric === id)) && needs.also.every(part => part === "people" || answer[part] !== undefined);
    const seenBy = (widget: Widget): Seen | null => {
      const all = current(period.value.value), { day, answer } = focus.value;
      if (!all || !answer || !holds(widget, all) || !holds(widget, answer)) return null;
      const metric = metricOf(widget), options = known(widget.choice ?? []).map(id => ({ id, label: nameOf(metrics.value.get(id)!) }));
      return {
        period: all, shown: answer, year: current(year.value.value) ?? null, day, choose, openFolder, metric, define: id => metrics.value.get(id),
        choice: options.length > 0 && h(EditableWord, { name: words.metric, value: nameOf(metric), change: { options, value: pickOf(widget) } }),
      };
    };
    const nameOf = ({ name }: Metric): Words => [name.zh, name.en];
    const tileOf = (widget: Widget): ChartTile => {
      const seen = seenBy(widget), metric = metricOf(widget), about = widget.about ?? [metric.how.zh, metric.how.en];
      return {
        id: widget.id, title: widget.title ?? nameOf(metric), wide: widget.wide, ...widget.advanced && { starts: "hidden", group: advanced },
        about: widget.choice ? [`${about[0]}\n${metric.name.zh}：${metric.how.zh}`, `${about[1]}\n${metric.name.en}: ${metric.how.en}`] : about,
        ...widget.heading && (seen || !widget.choice) && { heading: widget.heading(seen!) },
        ...seen && widget.rows && { rows: () => widget.rows!(seen).map(row => row.map(cell => Array.isArray(cell) ? cell[language.value === "zh" ? 0 : 1] : cell as string | number | null)) },
        draw: () => seen ? widget.draw(seen) : h(LoadingState, { kind: "inline" }),
      };
    };

    const more = menu(() => {
      const daily = standing.peek().find(one => one.id === "daily");
      const rows = daily && tileOf(daily).rows;
      return [
        { id: "metrics.grid", label: words.grid, onPress: () => { grid.value = true; } },
        ...rows ? [{ id: "metrics.copy", label: words.copy, icon: "copy", onPress: async () => { uncopied.value = await copyChartRows(ground, place.peek(), rows()); } }] : [],
      ];
    });
    const tools = () => grid.value ? h(ActionRow, { label: words.grid },
      !arranging.value && h(UnfoldingAction, { label: words.return, icon: "arrow-left", words: "icon", onPress: () => { grid.value = false; } }),
      h(Button, { label: arranging.value ? words.done : words.arrange, icon: arranging.value ? "check" : "settings-2", onPress: () => { arranging.value = !arranging.peek(); } }))
      : h(UnfoldingAction, { label: words.more, icon: "ellipsis", words: "icon", onPress: more });
    const say = () => {
      const { day } = focus.value, span = Number(days.value), answer = current(period.value.value);
      const people = allowed.value ? roster.value.value?.people ?? [] : [];
      const choices = [...new Set(["everyone", "me", ...people.map(row => row.person).filter(person => person !== stay.me)])];
      const subject = together && h(EditableWord, { name: ["统计范围", "Whose figures"], value: label(who.value), change: { options: choices.map(id => ({ id, label: label(id) })), value: who } });
      const options = [...new Set<number>([...periods, look.days])].sort((a, b) => a - b).map(one => ({ id: String(one), label: spanOf(one) })), word = h(EditableWord, { name: words.days, change: { options, value: days } });
      if (day) return sentence(together ? ["{who}在{day}这一天。重新看{period}。", "{who} on {day}. Show {period} again."] : ["{day}这一天。重新看{period}。", "On {day}. Show {period} again."], {
        who: subject,
        day: h(EditableWord, { name: words.day, value: dayOf(day), change: { slip: close => h(DateSlip, { spec: {
          label: words.day, savedDate: day, savedTime: "", savedRepeat: "", today: now.value, withTime: false, withRepeat: false, clearable: false, chineseHolidays: false, cues: [], onCommit: to => { if (to !== day) choose(to as Day); close(); }, onClear: () => {}, onClose: () => close(),
        } }) } }),
        period: h(EditableWord, { name: words.days, value: fill(words.back, { days: spanOf(span) }), change: { turn: () => choose(null) } }),
      });
      if (together) return sentence(answer?.before ? ["{who}最近{days}的情况，与之前的{before}对比。", "{who} over the last {days}, compared with the {before} before."] : ["{who}最近{days}的情况。", "{who} over the last {days}."], { who: subject, days: word, before: spanOf(span) });
      return answer?.before ? sentence(["最近{days}，与之前的{before}对比。", "The last {days}, compared with the {before} before."], { days: word, before: spanOf(span) }) : sentence(["最近{days}。", "The last {days}."], { days: word });
    };
    return () => {
      const { coverage } = focus.value.answer ?? {}, error = period.error.value ?? single.error.value ?? year.error.value, tiles = standing.value.filter(({ offered }) => !offered || (period.value.value && offered(period.value.value)));
      const retry = () => { again.value += 1; };
      return h(Page, {
        title: words.title, tools: tools(),
        says: [say(), !!coverage?.says.length && sentence([coverage.says.map(one => one.zh).join(""), coverage.says.map(one => one.en).join(" ")], {}, "side"), coverage?.history === "failed" && h(Button, { label: words.again, icon: "refresh-cw", onPress: retry })],
      },
        !!error && h(AlertBar, { tone: "crit", text: error instanceof Refusal ? [error.says.zh, error.says.en] : words.failed, exits: [{ label: words.again, onPress: retry }] }),
        uncopied.value && uncopiedRows(uncopied.value),
        sources.value && (grid.value
          ? h(ChartGrid, { key: place.value, label: words.title, place: place.value, tiles: tiles.map(tileOf), arranging, onShown: ids => { shown.value = ids; } })
          : front(place.value, tiles, seenBy, centre, days.value === "365")));
    };
  });
};
