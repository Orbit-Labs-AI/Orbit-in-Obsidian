import { groupings, happened, here, listActivity, markSeen, origins, periods, thisDevice, type Grouping, type HappenedSource, type Listed, type openActivity, type Period } from "../../contracts/activity.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { notifyModule } from "../../contracts/notify.ts";
import { preference, reason, setSubscription, subscriptions, subscriptionSubject, type SubscriptionSubject } from "../../contracts/subscriptions.ts";
import { files, Refusal, undo, type Context, type Draw, type Item, type Name, type Of } from "../../kernel/index.ts";
import { authorLabel, nameAuthor, OTHER_DEVICE_WORDS } from "../../shared/author.ts";
import { localDay } from "../../shared/day.ts";
import {
  AlertBar, asWritten, Button, derived, EmptyState, fill, FilterChip, FootLine, h, headings, list, LoadingState, choiceMenu, menu, mount, Page, pair, screens, sentence, state, toast,
  type Child, type Fact, type Group, type Line, type ToolbarAction, type Words,
} from "../../ui/index.ts";
import { gathered, Reel, weigh, whoOf, type Answer, type Together } from "./merge.ts";
import { GIT, type Things } from "./things.ts";

type Filters = Of<typeof openActivity.input>;
/** One line of the list: what has happened, or one of several that make a line. */
interface Row { readonly id: string; readonly whole: string | null; readonly line: Listed; readonly parts: number }

/** So long he has to have looked before the marks go by themselves. */
const LOOKED = 5_000, REST = 1_000, STEP = 100, FULL = 30, FILLS = 4, NEAR = 900;
const words = {
  title: ["动态", "Activity"], search: ["搜索动态", "Search activity"], seen: ["全部标为已看", "Mark everything as seen"], filter: ["筛选", "Filter"], again: ["重新读取", "Read again"], retry: ["重试", "Try again"],
  when: ["时间", "Time"], who: ["谁做的", "Who did it"], what: ["哪种事", "What happened"], where: ["在哪里", "Where"], group: ["分组", "Group"], shut: ["全部收起", "Collapse all"], unfold: ["全部展开", "Expand all"], everybody: ["不限", "Anybody"], anything: ["不限", "Anything"], anywhere: ["不限", "Anywhere"],
  concerns: ["只看与我有关的", "Only what concerns me"], own: ["也列出我自己做的", "Include what I did"], noOthers: ["其他人和 Agent 还没有新动态", "Nobody else has done anything yet"], onlyWho: ["只看{who}", "Only by {who}"], onlyMine: ["只看我自己做的", "Only what I did"], onlyWhat: ["只看“{what}”", "Only “{what}”"], onlyWhere: ["只看“{where}”里的", "Only in “{where}”"], onlyItem: ["打开", "Open"],
  me: ["我", "Me"], mine: ["我的其他设备", "My other devices"], agents: ["所有 Agent", "All agents"], others: ["其他人", "Other people"], outside: ["Orbit 之外", "Outside Orbit"],
  many: ["“{title}”及其他 {more} 项", "{title} and {more} more"], times: ["{says}，{from} 起共 {n} 次", "{says}, {n} changes since {from}"], hidden: ["{says}，仅自己可见", "{says}, only you can see it"], did: ["{who}：{what}", "{who}: {what}"], untitled: ["没有标题", "Untitled"],
  at: ["时间", "Time"], today: ["今天", "Today"], yesterday: ["昨天", "Yesterday"], nowhere: ["其他", "Elsewhere"], unknown: ["来源不详", "Not known"],
  none: ["还没有动态", "Nothing has happened yet"], first: ["修改一篇笔记、新建一项任务或写一条评论，这里就会出现第一行。", "Edit a note, create a task or write a comment, and the first line appears here."],
  noneNew: ["上次查看之后没有新变化", "Nothing new since your last visit"], noFit: ["没有符合的动态", "Nothing fits"], all: ["显示全部动态", "Show everything"],
  reading: ["正在往前读取…", "Reading further back…"], further: ["再往前找", "Search further back"], late: ["{name}还在读取，其余已经列出。", "{name} is still being read; everything else is here."],
  missing: ["{name}没能读取，其余都在这里：{why}", "{name} could not be read, everything else is here: {why}"], failed: ["没能读取动态：{why}", "Activity could not be read: {why}"], undone: ["没有完成：{why}", "That did not work: {why}"],
  gaps: ["有些改动还没到达这台设备，或无法读取，所以这里不完整。", "Some changes haven’t reached this device or can’t be read, so this is not complete."],
  before: ["{day}之前的记录不完整", "Before {day}, not everything is recorded"],
} as const satisfies Record<string, Words>;

const gone = { zh: "这篇笔记已经不在仓库里了。", en: "This note is no longer in the vault." };
const why = (template: Words, error: unknown): Words => fill(template, { why: error instanceof Refusal ? pair(error.says) : String(error) });
const listed = (all: readonly Words[]): Words => [all.map(one => one[0]).join("，"), all.map(one => one[1]).join(", ")];
const isPeriod = (id: unknown): id is Period => typeof id === "string" && Object.hasOwn(periods, id);
const isGrouping = (id: unknown): id is Grouping => typeof id === "string" && Object.hasOwn(groupings, id);
/** In a team he sees what the others and the agents did, and his own hands only when he asks for them. Alone there is nobody to tell them from. */
export const asksFor = ({ own, ...filters }: Filters, team: boolean): Filters => team && !own && !filters.who?.length ? { ...filters, own: false } : filters;
export const cleanFilters = (kept: Filters | undefined): Filters => {
  if (!kept || kept.period === undefined || isPeriod(kept.period)) return kept ?? {};
  const { period: _, ...rest } = kept;
  return rest;
};

export const page = (context: Context, things: Things): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { life, ground } = surface, { language } = ground.host, { el } = screen, team = stay.workspace.kind === "team";
    surface.title(words.title);
    const kept = (screen.look ?? {}) as { readonly filters?: Filters; readonly group?: unknown }, given = (screen.input ?? {}) as Filters;
    const filters = state<Filters>(cleanFilters(Object.keys(given).length ? given : kept.filters)), search = state(filters.peek().search ?? ""), group = state<Grouping>(isGrouping(kept.group) ? kept.group : "day");
    const problem = state<Words | null>(null), turn = state(0), tick = state(0), identity = state<IdentityReads | undefined>(undefined);
    /** Without reading them, so that an effect which draws anew doesn't wait for itself. */
    const redraw = () => { tick.value = tick.peek() + 1; }, askAgain = () => { turn.value = turn.peek() + 1; };
    const sources = surface.items<Item<{ readonly name: Name }, HappenedSource>>(happened);
    life.own(stay.items(identityReads, all => {
      const one = all[0];
      if (!one || one.code) identity.value = one?.code;
      else void one.load().then(code => { if (!life.ended) identity.value = code; }, error => { problem.value = why(words.undone, error); });
    }));
    /** Whom a line names hangs on whose devices are known, and that is no act for which the list would be asked anew. */
    stay.on(identityChanged, () => { redraw(); askAgain(); });
    if (team) life.own(stay.live(subscriptions, {}, redraw));

    // What is asked, and what has been read of it

    const chosen = derived((): Filters => { const { search: _, ...others } = filters.value, typed = search.value.trim(); return typed ? { ...others, search: typed } : others; });
    const asked = derived(() => asksFor(chosen.value, team));
    const question = () => ({ ...asked.peek(), each: true, git: true, limit: STEP });
    const ask = async (more: { readonly before?: string; readonly soon?: boolean }) => (await stay.call(listActivity, { ...question(), ...more })).out;
    const result = surface.answer<Answer>(listActivity, () => { turn.value; sources.value; return { ...asked.value, each: true, git: true, soon: true, limit: STEP }; });
    const begin = () => new Reel(before => ask({ before, soon: true }), () => { redraw(); }, () => new Promise<void>(done => { life.after(REST, done); }));
    let reel = begin(), waiting: Reel | null = null, fills = 0;
    life.effect(() => { asked.value; reel.end(); reel = begin(); fills = 0; });
    life.effect(() => () => { reel.end(); });
    /** What is slow is asked for once more, and this time waited for. */
    const patient = async (mine: Reel) => {
      if (waiting === mine) return;
      waiting = mine;
      try { const answer = await ask({}); if (mine === reel && !life.ended) mine.top(answer); }
      catch (error) { if (mine === reel && !life.ended) problem.value = why(words.failed, error); }
      finally { if (waiting === mine) waiting = null; }
    };
    life.effect(() => {
      const answer = result.value.value;
      if (!answer || !result.ready.value) return;
      reel.top(answer);
      if (answer.missing.some(one => one.late)) void patient(reel);
    });

    // The visit: what he has looked at for a while counts as seen once he leaves

    let looking = 0, since = 0, seen: string | null = null;
    const whole = () => { const { period = "all", own: _, ...others } = asked.peek(); return (period === "all" || period === "fresh") && Object.values(others).every(one => one === undefined || Array.isArray(one) && !one.length); };
    const note = () => { if (looking && context.now() - since + spent >= LOOKED && whole() && reel.answer) seen = reel.answer.arrived; };
    let spent = 0, stop: (() => void) | null = null, inSight = false;
    const look = () => {
      const now = Number(inSight && !el.ownerDocument.hidden);
      if (now === looking) return;
      if (looking) { note(); spent += context.now() - since; stop?.(); stop = null; }
      looking = now;
      since = context.now();
      if (looking) stop = life.after(Math.max(0, LOOKED - spent), note);
    };
    life.own(life.seen(el, one => { inSight = one; look(); }));
    life.on(el.ownerDocument, "visibilitychange", look);
    stay.leaving(async () => { note(); if (seen !== null && (!stay.get(here, thisDevice) || reel.lines.some(one => one.fresh))) await stay.call(markSeen, { arrived: seen }); });
    const guarded = async (work: () => PromiseLike<unknown>) => { problem.value = null; try { await work(); } catch (error) { if (!stay.signal.aborted) problem.value = why(words.undone, error); } };
    const markAll = () => guarded(async () => { if (reel.answer) await stay.call(markSeen, { arrived: reel.answer.arrived }); });

    // What a line says

    const zh = () => language.value === "zh", format = (at: string | Date, how: Intl.DateTimeFormatOptions): Words => [new Intl.DateTimeFormat("zh-CN", how).format(new Date(at)), new Intl.DateTimeFormat("en", how).format(new Date(at))];
    const clock = (at: string) => format(at, { hour: "2-digit", minute: "2-digit", hour12: false });
    const dayWords = (day: string): Words => {
      const now = context.now(), today = localDay(now);
      return day === today ? words.today : day === localDay(now - 86_400_000) ? words.yesterday : format(`${day}T12:00:00`, { month: "long", day: "numeric", weekday: "long", ...day.slice(0, 4) !== today.slice(0, 4) && { year: "numeric" } });
    };
    const nameOf = (by: Listed["by"]): Words => {
      if (by?.person.startsWith(GIT)) return asWritten(by.person.slice(GIT.length));
      return authorLabel(nameAuthor(by, { me: stay.me, workspace: stay.workspace.kind, device: context.device, identity: identity.value, nameOf: id => stay.nameOf(id) }));
    };
    /** In a team a line of somebody that names nobody is one whose author nobody has proven. */
    const unproven = ({ by, from }: Listed): boolean => team && !by && from === "others";
    const who = (line: Listed): Words | null => line.by ? line.from === "mine" && !line.by.agent ? OTHER_DEVICE_WORDS : nameOf(line.by) : unproven(line) ? nameOf(null) : line.from === "outside" ? words.outside : line.from === "away" && team ? pair(origins.away) : null;
    const placeOf = (place: string | null): Words => { const name = place && (place.includes(":") ? stay.nameOf(place) : place); return name && name !== place || name && !name.includes(":") ? asWritten(name) : words.nowhere; };
    const name = ({ line, parts }: Row): string => { const title = line.title || words.untitled[zh() ? 0 : 1]; return line.item || line.path && !parts || !parts ? title : fill(words.many, { title, more: line.times - 1 })[zh() ? 0 : 1]; };
    const subject = (line: Listed) => team && stay.isOn(notifyModule) ? subscriptionSubject(stay, line, things.register) : undefined;
    const newsReason = (line: Listed) => {
      if (line.by?.person === stay.me && !line.by.agent) return;
      const current = subject(line);
      return current && reason(stay, line, current);
    };
    /** Who did what stands behind the name. Alone his own hand goes without saying. */
    const says = ({ line, parts }: Row): Words => {
      const what = parts && line.item && line.first ? fill(words.times, { says: pair(line.says), n: line.times, from: clock(line.first) }) : pair(line.says), by = !team && line.by && !line.by.agent && line.from !== "mine" ? null : who(line);
      const did = by ? fill(newsReason(line) ? ["{what} · {who}", "{what} · {who}"] : words.did, { who: by, what }) : what;
      return line.private ? fill(words.hidden, { says: did }) : did;
    };
    const facts: readonly Fact<Row>[] = [
      { id: "where", name: words.where, width: 200, draw: ({ line }) => line.under && asWritten(line.under) },
      { id: "at", name: words.at, width: team && stay.isOn(notifyModule) ? 192 : 104, end: true, draw: ({ line }) => {
        const time = group.value === "day" ? clock(line.at) : listed([format(line.at, { month: "short", day: "numeric" }), clock(line.at)]);
        const why = newsReason(line);
        return why ? listed([time, pair(why)]) : time;
      } },
    ];
    const idOf = (row: Row) => row.id, wholeOf = (row: Row) => row.whole, shut = (row: Row) => !row.parts ? false : row.line.item ? true : "press" as const, unread = ({ line }: Row) => line.fresh;
    const headOf = ({ line }: Row): string => group.value === "day" ? localDay(line.at) : group.value === "who" ? line.by ? whoOf(line) : line.from : line.place ?? "";

    // Choosing

    type Set = { readonly [K in keyof Filters]?: Filters[K] | null };
    const change = (more: Set) => { filters.value = Object.fromEntries(Object.entries({ ...filters.peek(), ...more }).filter(([, one]) => one !== null)) as Filters; };
    const clear = () => { filters.value = {}; search.value = ""; };
    const choice = (id: string, label: Words, on: boolean, set: Set): Line => ({ id: `activity.${id}`, label, current: on, onPress: () => change(set) });
    const people = (): readonly { readonly id: string; readonly label: Words }[] => {
      const all: readonly Listed["by"][] = [...reel.lines.map(one => one.by), ...(reel.answer?.who ?? []).flatMap(({ person, agent }) => person ? [{ person, agent }] : [])], met = [...new Map(all.flatMap(by => by ? [[whoOf({ by, from: "here" }), by] as const] : []))], agents = met.filter(([, by]) => by.agent);
      return [
        { id: "me", label: words.me }, { id: "mine", label: words.mine }, ...agents.length > 1 ? [{ id: "agents", label: words.agents }] : [], ...agents.map(([id, by]) => ({ id, label: nameOf(by) })),
        ...team ? [{ id: "others", label: words.others }, ...met.filter(([, by]) => !by.agent && by.person !== stay.me).map(([id, by]) => ({ id, label: nameOf(by) }))] : [],
      ];
    };
    const kinds = (): readonly { readonly id: string; readonly label: Words }[] => [...new Map([...reel.lines.map(one => [one.event, one.says] as const), ...(reel.answer?.what ?? []).map(one => [one.event, one.name] as const)])].map(([id, said]) => ({ id, label: pair(said) }));
    const places = () => [...new Set(reel.lines.flatMap(one => one.place ?? []))].map(id => ({ id, label: placeOf(id) }));
    const labelOf = (all: readonly { readonly id: string; readonly label: Words }[], id: string): Words => all.find(one => one.id === id)?.label ?? asWritten(id);
    const sub = (id: string, label: Words, none: Words, now: readonly string[], all: readonly { readonly id: string; readonly label: Words }[], set: (id: string | null) => Set): Line => ({
      id: `activity.${id}`, label, note: now.length ? listed(now.map(one => labelOf(all, one))) : none, section: "change",
      onPress: choiceMenu(label, [null, ...all], one => one
        ? choice(`${id}.${one.id}`, one.label, now.includes(one.id), set(now.includes(one.id) ? null : one.id))
        : choice(`${id}.any`, none, !now.length, set(null))),
    });
    const narrowing = (): readonly Line[] => {
      const { period = "all", who: by = [], what = [], where, concerns, own } = filters.peek();
      return [
        { id: "activity.when", label: words.when, note: pair(periods[period]), section: "change", onPress: menu(() => (Object.keys(periods) as Period[]).map(id => choice(`when.${id}`, pair(periods[id]), id === period, { period: id }))) },
        sub("who", words.who, words.everybody, by, people(), id => ({ who: id ? [id] : [] })), sub("what", words.what, words.anything, what, kinds(), id => ({ what: id ? [id] : [] })),
        sub("where", words.where, words.anywhere, where ? [where] : [], places(), id => ({ where: id })),
        { id: "activity.concerns", label: words.concerns, checked: Boolean(concerns), section: "change", onPress: () => change({ concerns: !concerns }) },
        ...team ? [{ id: "activity.own", label: words.own, checked: Boolean(own), section: "change" as const, onPress: () => change({ own: !own }) }] : [],
      ];
    };
    /** Under a finger the page has one menu, so what narrows it stands there at once and not a menu deeper. */
    const byFinger = () => ground.host.hands.value.form === "phone";
    const more = (): readonly Line[] => {
      return [
        ...byFinger() ? narrowing() : [],
        { id: "activity.group", label: words.group, note: pair(groupings[group.peek()]), section: "change", onPress: menu(() => (Object.keys(groupings) as Grouping[]).map((id): Line => ({ id: `activity.group.${id}`, label: pair(groupings[id]), current: id === group.peek(), onPress: () => { group.value = id; } }))) },
        ...heads.length > 1 ? [folds()] : [],
        { id: "activity.again", label: words.again, section: "other", onPress: () => { problem.value = null; askAgain(); } },
      ];
    };
    const placeNow = () => `activity.${group.peek()}`;
    const folds = (): Line => { const all = headings(ground.host, placeNow(), heads.map(one => one.id)); return { id: "activity.fold", label: all.shut ? words.unfold : words.shut, section: "change", onPress: () => { all.turn(all.shut); } }; };
    const narrowed = (): Words | null => {
      const { period = "all", who: by = [], what = [], where, concerns } = filters.value;
      const parts: Words[] = [
        ...period === "all" ? [] : [pair(periods[period])], ...by.map(id => labelOf(people(), id)), ...what.map(id => labelOf(kinds(), id)), ...where ? [placeOf(where)] : [], ...concerns ? [words.concerns] : [],
      ];
      return parts.length ? listed(parts) : null;
    };
    const muteItem = (current: SubscriptionSubject): ToolbarAction => ({
      id: "activity.mute", icon: "pause", label: ({
        note: ["静音这篇笔记", "Mute this note"], task: ["静音这个任务", "Mute this task"],
        project: ["静音这个项目", "Mute this project"], decision: ["静音这项决策", "Mute this decision"],
      } as const)[current.kind],
      onPress: ({ event }) => guarded(async () => {
        const { act } = await stay.call(setSubscription, { ...current.input, mode: "mute" }, { press: screen.pressed(event) });
        if (act) toast(ground, {
          text: fill(["《{title}》已静音", "Muted “{title}”"], { title: current.title }),
          action: { label: ["撤销", "Undo"], onPress: async from => { await stay.call(undo, { act }, { press: screen.pressed(from.event) }); } },
        });
      }),
    });
    const actions = ({ line }: Row): readonly ToolbarAction[] => {
      const by = who(line), { place } = line, current = subject(line);
      return [
        ...by && !unproven(line) ? [{ id: "only-who", icon: "user", label: line.from !== "mine" && line.by?.person === stay.me && !line.by.agent ? words.onlyMine : fill(words.onlyWho, { who: by }), onPress: () => change({ who: [line.from === "mine" && !line.by?.agent ? "mine" : line.by ? whoOf(line) : line.from] }) }] : [],
        { id: "only-what", icon: "shapes", label: fill(words.onlyWhat, { what: pair(line.says) }), onPress: () => change({ what: [line.event] }) },
        ...current && preference(stay, line, things.register)?.mode !== "mute" ? [muteItem(current)] : [],
        ...place ? [{ id: "only-where", icon: "folder", label: fill(words.onlyWhere, { where: placeOf(place) }), onPress: () => change({ where: place }) }] : [],
      ];
    };

    const open = ({ line }: Row) => {
      const press = sources.peek().find(one => one.id === line.source)?.code?.opens?.(line, stay);
      if (press) return guarded(() => stay.call(press.by, press.input));
      const { path } = line;
      if (path && !line.item) return guarded(async () => { if (!context.use(files).get(path)) throw new Refusal("gone", gone); await context.use(screens).notes.show(path); });
    };
    life.effect(() => { screen.keep?.({ filters: chosen.value, group: group.value } as never); });
    life.on(el, "scroll", event => { const at = event.target as HTMLElement; if (at.scrollHeight - at.scrollTop - at.clientHeight < NEAR) reel.older(); }, { capture: true, passive: true });

    let rows: readonly Row[] = [], drawn: readonly Listed[] | null = null, heads: readonly Group[] = [], under: Grouping | null = null;
    const settle = () => {
      if (reel.answer && (drawn !== reel.lines || under !== group.value)) {
        drawn = reel.lines;
        under = group.value;
        const all: readonly Together[] = gathered(drawn, weigh(things.events, stay));
        rows = all.flatMap((line): Row[] => [{ id: line.key, whole: null, line, parts: line.parts.length }, ...line.parts.map(part => ({ id: `${line.key} ${part.line}`, whole: line.key, line: part, parts: 0 }))]);
        heads = [...new Map(rows.filter(row => !row.whole).map(row => [headOf(row), row.line]))].map(([id, line]) => ({
          id, more: "", name: under === "day" ? dayWords(id) : under === "who" ? line.by ? nameOf(line.by) : who(line) ?? words.unknown : placeOf(id || null),
        }));
      }
      if (reel.answer && reel.more && !reel.reading && rows.length < FULL && fills < FILLS) { fills++; life.frame(() => { reel.older(); }); }
    };
    const again = { label: words.retry, onPress: () => { problem.value = null; askAgain(); } };

    return () => {
      tick.value;
      settle();
      const failed = result.error.value ?? reel.failed, { answer } = reel, narrow = narrowed(), fresh = rows.some(row => row.line.fresh), oldest = reel.lines.at(-1)?.at;
      const gap = reel.since, partial = Boolean(answer?.partial), begins = gap !== null && !partial && (!reel.more || oldest !== undefined && oldest < gap);
      const nameOfSource = (id: string): Words => { const one = sources.value.find(source => source.id === id); return one ? pair(one.data.name) : asWritten(id); };
      const nothing = (): Child => narrow || search.value.trim()
        ? h(EmptyState, { reason: filters.value.period === "fresh" ? words.noneNew : words.noFit, kind: "filtered", primary: { label: words.all, onPress: clear } })
        : asked.value.own === false && answer?.who.some(one => !one.agent && one.person === stay.me) ? h(EmptyState, { reason: words.noOthers, icon: "activity", primary: { label: words.own, onPress: () => change({ own: true }) } })
        : h(EmptyState, { reason: words.none, detail: words.first, icon: "activity" });
      return h(Page, {
        title: words.title,
        tools: [
          ...fresh ? [{ id: "activity.seen", label: words.seen, icon: "check-check", onPress: markAll }] : [],
          ...!byFinger() && (rows.length || narrow) ? [{ id: "activity.filter", label: words.filter, icon: "list-filter", onPress: menu(narrowing) }] : [],
        ],
        find: { label: words.search, value: search }, more,
        ...narrow && { counts: h(FilterChip, { label: narrow, onRemove: clear }) },
        news: [
          problem.value && h(AlertBar, { tone: "crit", text: problem.value, onDismiss: () => { problem.value = null; } }),
          !!failed && h(AlertBar, { tone: "crit", text: why(words.failed, failed), exits: [again] }),
          ...(answer?.missing ?? []).map(({ source, why: reason, late }) => late ? sentence(fill(words.late, { name: nameOfSource(source) }), {}) : h(AlertBar, { tone: "warn", text: fill(words.missing, { name: nameOfSource(source), why: reason }), exits: [again] })),
          partial && sentence(words.gaps, {}),
        ],
        foot: answer && (reel.reading || reel.more && rows.length < FULL || begins) && h(FootLine, {}, [
          reel.reading ? sentence(words.reading, {}) : begins && sentence(fill(words.before, { day: format(gap!, { month: "long", day: "numeric" }) }), {}),
          reel.more && !reel.reading && rows.length < FULL && h(Button, { label: words.further, onPress: () => { reel.older(); } }),
        ]),
      }, !answer && !rows.length ? !failed && h(LoadingState, { shape: "rows", count: 8 }) : !rows.length ? !reel.more && nothing() : list<Row>({
        label: words.title, place: `activity.${group.value}`, rows, id: idOf, name, after: says, unread, facts, actions, parent: wholeOf, shut, group: headOf, groups: heads, empty: words.none, onOpen: open,
      }));
    };
  });
};
