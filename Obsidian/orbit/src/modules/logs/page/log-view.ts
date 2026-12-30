import {
  clearIncidents, clearRuns, exportReport, listEntries, logKinds, type LogEntry, type LogKind, type openLogs, type RunKey,
} from "../../../contracts/logs.ts";
import { identityChanged } from "../../../contracts/identity.ts";
import type { Day, Key, Of, Operation, Revision } from "../../../kernel/index.ts";
import { localDay } from "../../../shared/day.ts";
import { foldText } from "../../../shared/match/fold.ts";
import {
  AlertBar, asWritten, LogBeside, Button, dateSlip, dayWords, EmptyState, fill, FilterChip, FootLine, h, list, LoadingState, choiceMenu, menu, Page, pair, popover, sentence, state, StateMark, together,
  type Child, type Fact, type Line, type ToolbarAction, type Words,
} from "../../../ui/index.ts";
import { why, type Here } from "./here.ts";
import type { Head } from "./index.ts";
import { reportDialog } from "./report-dialog.ts";
import { runDetail } from "./run-detail.ts";

type Answer = Of<typeof listEntries.output>;
type Author = NonNullable<LogEntry["by"]>;
type Filter = { readonly kind?: LogKind; readonly person?: string; readonly agent?: string; readonly item?: Key };

const PAGE = 100;
const words = {
  label: ["日志", "Log"], who: ["谁", "Who"], when: ["时间", "Time"], failed: ["失败", "Failed"], day: ["哪一天", "Which day"],
  search: ["搜索这一天", "Search this day"], filter: ["筛选", "Filter"], undo: ["撤销", "Undo"], again: ["重试", "Try again"], clear: ["全部清除", "Clear all"],
  elsewhere: ["来自其他设备和同步", "From other devices and sync"],
  oneWho: ["只看某人或某个 Agent", "Only one person or agent"], mineOrAgent: ["只看自己或某个 Agent", "Only me or one agent"], oneItem: ["只看某个条目", "Only one item"],
  report: ["复制报告…", "Copy report…"],
  empty: ["清空这台设备的记录", "Empty this device's logs"], errors: ["错误与拒绝", "Errors and refusals"], agentRuns: ["Agent 运行", "Agent runs"], forGood: ["不能撤销", "It can't be undone"],
  none: ["这一天没有记录", "Nothing was logged on this day"], seeDay: ["看{day}", "See {day}"], noFit: ["没有符合的记录", "No entry fits"],
  missing: ["有些记录现在读不到，所以这里不完整。{why}", "Some of it can't be read now, so this is not complete. {why}"],
  dropped: ["这一天太多错误，最早的 {n} 条没有保留。", "There were too many errors on this day; the oldest {n} were not kept."],
  earlier: ["更早的", "Earlier"], newest: ["回到最新", "Back to the newest"],
} as const satisfies Record<string, Words>;

const id = (one: LogEntry) => one.id, title = (one: LogEntry) => pair(one.title);
const more = (one: LogEntry) => one.reason && asWritten(one.reason);

export function logView(here: Here, head: () => Head, asked: Of<typeof openLogs.input>, el: HTMLElement, revisions: (of: "incidents" | "runs") => readonly Revision[]): () => Child {
  const { stay, surface, problem, send, tried, attempt, undoing, open, who } = here, { life, ground } = surface, alone = stay.workspace.kind === "solo";
  const today = () => localDay(Date.now()), { day: askedDay, run: askedRun, tab: _, ...askedFilter } = asked;
  const day = state<Day | null>(askedDay ?? null), before = state<string | null>(null), search = state(""), turn = state(0);
  const filter = state<Filter>(askedFilter), run = state<RunKey | null>(askedRun ?? null);
  let opener: string | null = null;
  const again = () => { turn.value++; };
  stay.on(identityChanged, again);
  const found = surface.answer<Answer>(listEntries, () => {
    void turn.value;
    return { limit: PAGE, ...filter.value, ...day.value && { day: day.value }, ...before.value && { before: before.value } };
  });

  const go = (next: string) => together(() => { day.value = next === today() ? null : next as Day; before.value = null; run.value = null; });
  const narrow = (next: Filter) => together(() => { filter.value = next; before.value = null; });
  const clearAll = () => together(() => { narrow({}); search.value = ""; });
  const kindWords = (kind: LogKind): Words => kind === "incoming" && alone ? words.elsewhere : pair(logKinds[kind]);
  const itemName = (item: Key) => asWritten(stay.nameOf(item));

  const show = (one: LogEntry) => {
    opener = one.id;
    run.value = one.run;
    life.frame(() => { if (!el.querySelector(".orbit-logs-beside-list")?.getClientRects().length) el.querySelector<HTMLElement>(".orbit-logs-opened-title")?.focus(); });
  };
  const close = () => {
    run.value = null;
    life.frame(() => { if (opener) el.querySelector<HTMLElement>(`[data-id=${CSS.escape(opener)}]`)?.focus(); });
  };
  const onOpen = (one: LogEntry) => one.run ? show(one) : one.item ? tried(() => open(one.item!)) : undefined;
  const undo = (one: LogEntry) => one.canUndo && one.act ? undoing(one.act, title(one), again) : null;
  const actions = (one: LogEntry): readonly ToolbarAction[] => { const back = undo(one); return back ? [{ id: "undo", icon: "undo-2", label: words.undo, onPress: back }] : []; };
  const name = (one: LogEntry) => title(one)[here.zh() ? 0 : 1];
  const clock = (at: string) => new Intl.DateTimeFormat(here.zh() ? "zh-CN" : "en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(at));
  const byFinger = () => ground.host.hands.value.form === "phone";
  const failedFact: Fact<LogEntry> = { id: "failed", name: words.failed, width: 88, draw: one => one.kind === "failed" ? h(StateMark, { state: "failed", label: words.failed }) : null };
  /** Somebody did every act, also one that nobody has proven to be his. */
  const author = (one: LogEntry): Words | null => one.by || one.source === "act" ? who(one.by) : null;
  const whoFact: Fact<LogEntry> = { id: "who", name: words.who, width: 132, draw: author };
  const whenFact: Fact<LogEntry> = { id: "when", name: words.when, width: 56, end: true, draw: one => clock(one.at) };
  const facts: readonly Fact<LogEntry>[] = byFinger() ? [whoFact, failedFact, whenFact] : [failedFact, whoFact, whenFact];

  life.on(el, "keydown", event => {
    const at = event.target as HTMLElement;
    if (event.isComposing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || at.closest("input, textarea, [contenteditable='true']")) return;
    const taken = () => { event.preventDefault(); event.stopPropagation(); };
    if (event.key === "Escape" && run.peek()) { taken(); close(); return; }
    const row = at.closest<HTMLElement>("[data-id]")?.dataset["id"], one = found.value.peek()?.entries.find(entry => entry.id === row), key = event.key.toLowerCase();
    if (!one) return;
    const back = key === "u" ? undo(one) : null;
    if (back) { taken(); void back({ at, ground, life, event }); }
    else if (key === "r" && one.run) { taken(); show(one); }
  });

  const pickDay = popover({ title: words.day, head: "heard", draw: closed => dateSlip({
    label: words.day, value: day.peek() ?? today(), today: today(), clearable: false, onCommit: next => { closed(); go(next); }, onClose: () => closed(),
  }) });
  const empties = (of: "incidents" | "runs", by: Operation, label: Words): Line => ({
    id: by.id, label, note: words.forGood, icon: "trash-2", section: "danger", onPress: attempt(async ({ event }) => { await send({ by, input: {}, expect: revisions(of) }, event); again(); }),
  });
  const narrowing = (): readonly Line[] => {
    const now = filter.peek(), entries = found.value.peek()?.entries ?? [];
    const { kind: _, ...others } = now, authors = new Map<string, Author>(), items = new Map<Key, Words>();
    for (const { by, item } of entries) {
      if (by) authors.set(`${by.person}/${by.agent ?? ""}`, by);
      if (item) items.set(item, itemName(item));
    }
    return [
      ...(Object.keys(logKinds) as LogKind[]).map((kind, order): Line => ({
        id: `logs.kind-${kind}`, label: kindWords(kind), section: "open", order, checked: now.kind === kind, onPress: () => narrow(now.kind === kind ? others : { ...now, kind }),
      })),
      ...authors.size > 1 ? [{ id: "logs.who", label: alone ? words.mineOrAgent : words.oneWho, icon: "user", section: "open" as const, order: 10, onPress: choiceMenu(alone ? words.mineOrAgent : words.oneWho, [...authors], ([key, by]) => ({
        id: `logs.who-${key}`, label: who(by), onPress: () => narrow({ ...now, person: by.person, ...by.agent && { agent: by.agent } }),
      })) }] : [],
      ...items.size > 1 ? [{ id: "logs.item", label: words.oneItem, icon: "file-text", section: "open" as const, order: 11, onPress: choiceMenu(words.oneItem, [...items], ([item, label]) => ({
        id: `logs.item-${item}`, label, onPress: () => narrow({ ...now, item }),
      })) }] : [],
    ];
  };
  /** Under a finger the page has one menu, so what narrows it stands there at once and not a menu deeper. */
  const lines = (): readonly Line[] => {
    const now = filter.peek();
    return [
      ...byFinger() ? narrowing() : [],
      ...stay.may(exportReport, {}).yes ? [{ id: "logs.report", label: words.report, icon: "clipboard-copy", section: "share" as const, onPress: reportDialog(here, { ...now, ...day.peek() && { day: day.peek()! }, ...run.peek() && { runs: [run.peek()!] } }) }] : [],
      { id: "logs.empty", label: words.empty, icon: "trash-2", section: "danger", onPress: menu([empties("incidents", clearIncidents, words.errors), empties("runs", clearRuns, words.agentRuns)]) },
    ];
  };

  const narrowedTo = (): Words | null => {
    const { kind, person, agent, item } = filter.value;
    const all = [kind && kindWords(kind), person ? who({ person, agent: agent ?? null }) : agent && asWritten(agent), item && itemName(item)].filter(one => !!one) as Words[];
    return all.length ? [all.map(one => one[0]).join(" · "), all.map(one => one[1]).join(" · ")] : null;
  };
  const nothing = (answer: Answer, narrowed: boolean): Child => {
    const last = answer.daysAvailable.filter(one => one < answer.day).sort().at(-1);
    return narrowed ? h(EmptyState, { kind: "filtered", reason: words.noFit, primary: { label: words.clear, onPress: clearAll } })
      : h(EmptyState, { reason: words.none, icon: "scroll-text", ...last && { primary: { label: fill(words.seeDay, { day: dayWords(last, today()) }), onPress: () => go(last) } } });
  };
  const detail = runDetail(here, run, close);

  return () => {
    const answer = found.value.value, failed = found.error.value, narrowed = narrowedTo(), typed = foldText(search.value).trim(), missing = answer?.missing ?? [];
    const rows = (answer?.entries ?? []).filter(one => !typed || [...title(one), one.reason, ...author(one) ?? []].some(text => text && foldText(text).includes(typed)));
    const body = !answer ? !failed && h(LoadingState, { shape: "rows", count: 8 })
      : rows.length === 0 ? nothing(answer, narrowed !== null || !!typed)
      : list<LogEntry>({ label: words.label, place: "logs.log", rows, id, name, title, more, facts, actions, onOpen, empty: null });
    return h(Page, {
      ...head(),
      act: { label: dayWords(day.value ?? today(), today()), icon: "calendar", tone: "quiet", onPress: pickDay },
      find: { label: words.search, value: search }, more: lines,
      ...!byFinger() && { tools: [{ id: "logs.filter", label: words.filter, icon: "list-filter", onPress: menu(narrowing) }] },
      counts: narrowed && h(FilterChip, { label: narrowed, onRemove: () => narrow({}) }),
      news: [
        problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value, onDismiss: () => { problem.value = null; } }),
        !!failed && h(AlertBar, { key: "failed", tone: "crit", text: why(failed), exits: [{ label: words.again, onPress: again }] }),
        !!answer && (answer.incomplete || missing.length > 0) && h(AlertBar, { key: "missing", tone: "warn", text: fill(words.missing, { why: missing.map(one => one.why).join(" ") }), exits: [{ label: words.again, onPress: again }] }),
      ],
      ...answer && (answer.next || before.value || answer.droppedOnDay > 0) && { foot: h(FootLine, {}, [
        answer.droppedOnDay > 0 && sentence(fill(words.dropped, { n: answer.droppedOnDay }), {}),
        before.value !== null && h(Button, { label: words.newest, onPress: () => { before.value = null; } }),
        answer.next !== null && h(Button, { label: words.earlier, onPress: () => { before.value = answer.next; } }),
      ]) },
    }, h(LogBeside, { list: body, ...run.value && { opened: detail() } }));
  };
}
