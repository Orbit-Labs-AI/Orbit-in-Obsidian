import type { Answer, MetricId } from "../../../contracts/metrics.ts";
import { fill, h, Metric, type Words } from "../../../ui/index.ts";
import { beforeOf, byAgents, together, valueOf, type Seen, type Widget } from "../widget.ts";
import { amountOf, changeOf, lineOf, numberOf } from "../words.ts";

interface Figure {
  /** More than one add up. */
  readonly of: readonly [MetricId, ...MetricId[]];
  readonly title?: Words;
  /** What is taken from it for the net change. */
  readonly less?: MetricId;
  /** A second number beside it: `{n}` is the number, `{some}` the number with its unit. */
  readonly beside?: readonly [metric: MetricId, words: Words];
  /** Agents do it as well, so their part is told. */
  readonly shared?: true;
  readonly advanced?: true;
  readonly offered?: (period: Answer) => boolean;
}

interface Summary {
  label: Words;
  value?: Words;
  unit: Words;
  how: Words;
  change?: Words;
}

export interface FigureWidget extends Widget {
  readonly of: readonly MetricId[];
  summary(seen: Seen): Summary;
}

export const isFigure = (widget: Widget): widget is FigureWidget => "summary" in widget;

function widget(id: string, { of, title, less, beside, shared, advanced, offered }: Figure): FigureWidget {
  const summary = ({ shown, day, define }: Seen): Summary => {
    const metrics = of.flatMap(metric => define(metric) ?? []), unit = metrics[0]!.unit;
    const value = together(metrics.map(one => valueOf(shown, one.id))), before = day ? null : together(metrics.map(one => beforeOf(shown, one.id))), more: Words[] = [];
    if (value !== null) {
      if (before !== null) more.push(changeOf(value, before, shown));
      const cut = less ? valueOf(shown, less) : null, second = beside && define(beside[0]), n = second ? valueOf(shown, second.id) : null, agents = shared ? metrics.reduce((sum, one) => sum + byAgents(shown, one.id), 0) : 0;
      if (cut) more.push(fill(value >= cut ? ["净增 {some}", "net {some}"] : ["净减 {some}", "{some} fewer in all"], { some: amountOf(Math.abs(value - cut), unit) }));
      if (second && n && !(day && second.id === "metrics.active-days")) more.push(fill(beside[1], { n: numberOf(n), some: amountOf(n, second.unit) }));
      if (agents) more.push(fill(["其中 Agent {n}", "{n} by agents"], { n: numberOf(agents) }));
    }
    return {
      label: title ?? [metrics[0]!.name.zh, metrics[0]!.name.en], unit: [unit.zh, value === 1 ? unit.one : unit.en], how: [metrics.map(one => one.how.zh).join(""), metrics.map(one => one.how.en).join(" ")],
      ...value !== null && { value: numberOf(value) }, ...more.length > 0 && { change: lineOf(more) },
    };
  };
  return {
    id, of, summary, wide: 1, heading: () => false, ...title && { title }, ...advanced && { advanced }, ...offered && { offered },
    needs: { also: [], metrics: [...of, ...less ? [less] : [], ...beside ? [beside[0]] : []] },
    draw: seen => h(Metric, summary(seen)),
  };
}

const inNotes: Words = ["涉及 {some}", "in {some}"], onDays: Words = ["活跃 {some}", "on {some}"];
export const figures = {
  words: widget("words", { of: ["metrics.words"], less: "metrics.words-cut" }),
  notes: widget("notes", { of: ["metrics.notes"], beside: ["metrics.new-notes", ["新建 {n} 篇", "{n} new"]] }),
  changes: widget("changes", { of: ["metrics.changes"], beside: ["metrics.active-days", onDays] }),
  agents: widget("agents", { of: ["metrics.agent-words"], beside: ["metrics.agent-notes", inNotes] }),
  outside: widget("outside", { of: ["metrics.outside-words"], beside: ["metrics.outside-notes", inNotes] }),
  tasks: widget("tasks", { of: ["task.done"], beside: ["task.created", ["新建 {n} 项", "{n} created"]], shared: true }),
  comments: widget("comments", { of: ["comment.written"], beside: ["comment.resolved", ["解决 {some}讨论", "{some} resolved"]], shared: true }),
  decisions: widget("decisions", { of: ["decision.decided"], beside: ["decision.started", ["提出 {n} 项", "{n} started"]], shared: true }),
  votes: widget("votes", { of: ["decision.voted"] }),
  reviews: widget("reviews", { title: ["审阅", "Reviews"], of: ["review.approved", "review.sent-back"], beside: ["review.requested", ["提交 {n} 次", "{n} requested"]] }),
  bulk: widget("bulk", { of: ["metrics.bulk-words"], beside: ["metrics.bulk-notes", inNotes], advanced: true }),
  attachments: widget("attachments", { of: ["metrics.attachments"], advanced: true }),
  commits: widget("commits", { of: ["metrics.commits"], beside: ["metrics.active-days", onDays], advanced: true, offered: ({ coverage }) => coverage.history !== "none" }),
  requests: widget("requests", { of: ["metrics.requests"], advanced: true }),
} as const satisfies Record<string, Widget>;
