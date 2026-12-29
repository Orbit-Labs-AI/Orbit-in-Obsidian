import { openItem, sends, type Act } from "../../contracts/detail.ts";
import { fields } from "../../contracts/editor.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { kinds, limits, listWaiting, updateEntries, waiting, type Kind, type Listed, type WaitingSource } from "../../contracts/inbox.ts";
import { Refusal, type Context, type Draw, type Item, type Of } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import {
  AlertBar, asWritten, Button, derived, EmptyState, fill, FootLine, h, list, LoadingState, menu, mount, Native, Page, PlainField, Segmented, sentence, state, Time,
  type Child, type Fact, type From, type Group, type Life, type Line, type ToolbarAction, type Words,
} from "../../ui/index.ts";

const HOUR = 3_600_000;
const words = {
  title: ["收件箱", "Inbox"], which: ["显示哪些", "What is shown"], waiting: ["等你处理", "Waiting"], away: ["已收起", "Put away"], search: ["搜索收件箱", "Search the inbox"],
  all: ["全部标为已读", "Mark all as read"], reply: ["回复", "Reply"], answer: ["回复“{title}”", "Reply to “{title}”"],
  read: ["标为已读", "Mark as read"], unread: ["标为未读", "Mark as unread"], put: ["收起", "Put away"], back: ["放回收件箱", "Put back"], later: ["稍后提醒", "Remind me later"],
  hour: ["1 小时后", "In 1 hour"], tomorrow: ["明天这个时候", "Tomorrow at this time"], until: ["推迟到 {time}", "Put off until {time}"], late: ["推迟的", "Put off"],
  none: ["没有等你处理的事", "Nothing waits for you"], what: ["等你验收的任务、等你回复的评论和快到期的任务会出现在这里。", "Tasks to accept, comments to answer and tasks that are due soon appear here."],
  noneAway: ["没有收起或推迟的条目", "Nothing is put away or put off"], noFit: ["没有符合的条目", "No entry fits"], clear: ["清除搜索", "Clear the search"],
  shown: ["共 {n} 条", "{n} in all"], shownUnread: ["共 {n} 条，{unread} 条未读", "{n} in all, {unread} unread"], more: ["再显示一些", "Show more"], some: ["显示前 {n} 条，共 {all} 条", "The first {n} of {all}"],
  missing: ["有些内容没能读取，列表不完整：{why}", "Some of it could not be read, so this list is not complete: {why}"], failed: ["没有完成：{why}", "That did not work: {why}"], again: ["重试", "Try again"],
  since: ["等待时间", "Waiting since"], due: ["截止日期", "Due date"], from: ["来自", "From"], where: ["位置", "Where"],
} as const satisfies Record<string, Words>;

const pair = ({ zh, en }: { readonly zh: string; readonly en: string }): Words => [zh, en];
const groups: readonly Group[] = [{ id: "later", name: words.late }, ...Object.entries(kinds).map(([id, name]) => ({ id, name: pair(name) }))];
const why = (error: unknown): Words => fill(words.failed, { why: error instanceof Refusal ? pair(error.says) : String(error) });
type Answer = Of<typeof listWaiting.output>;

export const page = (context: Context): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { life, ground } = surface, { language, clock } = ground.host, { el } = screen;
    surface.title(words.title);
    const of = state("waiting"), search = state(""), limit = state<number>(limits.page), problem = state<Words | null>(null), replying = state<Listed | null>(null), turn = state(0);
    const identityNow = state<IdentityReads | undefined>(undefined), identityTick = state(0);
    if (typeof stay.items === "function") {
      life.own(stay.items(identityReads, items => {
        const item = items[0];
        if (!item) { identityNow.value = undefined; return; }
        if (item.code) { identityNow.value = item.code; return; }
        void item.load().then(code => { if (!life.ended) identityNow.value = code; }, () => {});
      }));
    }
    if (typeof stay.on === "function") stay.on(identityChanged, () => { identityTick.value += 1; });
    const send = sends(stay, screen.pressed), sources = surface.items<Item<Record<never, never>, WaitingSource>>(waiting);
    const asked = () => ({ of: of.value as "waiting" | "away", ...search.value.trim() && { search: search.value.trim() } });
    const result = surface.answer<Answer>(listWaiting, () => { turn.value; return { ...asked(), limit: limit.value }; });
    const sourceOf = (one: Listed) => sources.peek().find(source => source.id === one.source)?.code;
    life.effect(() => { of.value; search.value; limit.value = limits.page; });

    const guarded = async (work: () => PromiseLike<unknown>) => {
      problem.value = null;
      try { await work(); return true; } catch (error) { if (!stay.signal.aborted) problem.value = why(error); return false; }
    };
    const mark = async (which: readonly Listed[], change: Of<typeof updateEntries.input>["set"]) => {
      for (const isPrivate of [false, true]) {
        const part = which.filter(one => Boolean(one.private) === isPrivate);
        for (let at = 0; at < part.length; at += limits.atOnce) {
          await stay.call(updateEntries, { entries: part.slice(at, at + limits.atOnce).map(({ entry, round }) => ({ entry, round })), set: change, ...(isPrivate && { private: true }) });
        }
      }
    };
    const set = (which: readonly Listed[], change: Of<typeof updateEntries.input>["set"]) => guarded(() => mark(which, change));
    const readAll = () => guarded(async () => { await mark((await stay.call(listWaiting, { ...asked(), limit: limits.most })).out.entries.filter(one => !one.read), { read: true }); });
    const open = async (one: Listed) => {
      const act = sourceOf(one)?.opens?.(one);
      if (await guarded(() => act ? stay.call(act.by, act.input) : stay.call(openItem, { item: one.item })) && !one.read) await set([one], { read: true });
    };
    const putOff = (one: Listed, ms: number) => set([one], { until: new Date(context.now() + ms).toISOString() });
    const later = (one: Listed) => menu((): readonly Line[] => [
      { id: "inbox.hour", label: words.hour, icon: "alarm-clock", onPress: () => putOff(one, HOUR) },
      { id: "inbox.tomorrow", label: words.tomorrow, icon: "sunrise", onPress: () => putOff(one, 24 * HOUR) },
    ]);
    const isAway = () => of.peek() === "away";
    const actions = (one: Listed): readonly ToolbarAction[] => {
      const source = sourceOf(one), read: ToolbarAction = { id: "read", icon: one.read ? "circle-dot" : "check", label: one.read ? words.unread : words.read, onPress: () => set([one], { read: !one.read }) };
      const steps = (source?.steps?.(one, stay) ?? []).map((step): ToolbarAction => ({ id: step.id, icon: step.icon, label: pair(step.name), onPress: ({ event }) => guarded(() => send(step.act({ words: "", along: [] }) as Act, event)) }));
      return [
        ...source?.reply ? [{ id: "reply", icon: "reply", label: words.reply, onPress: () => { replying.value = one; } }] : [], ...steps,
        ...isAway() ? [{ id: "back", icon: "archive-restore", label: words.back, onPress: () => set([one], { away: false }) }]
          : [{ id: "later", icon: "alarm-clock", label: words.later, onPress: later(one) }, read, { id: "put", icon: "archive", label: words.put, onPress: () => set([one], { away: true }) }],
      ];
    };

    const focusRow = (entry: string) => { life.frame(() => { (el.querySelector<HTMLElement>(`[data-id=${CSS.escape(entry)}]`) ?? el.querySelector<HTMLElement>("[data-id][tabindex='0']"))?.focus(); }); };
    const closeReply = () => { const one = replying.peek(); replying.value = null; if (one) focusRow(one.entry); };
    const replyBox = (one: Listed) => (element: HTMLElement, own: Life) => {
      const writes = sourceOf(one)!.reply!(one, stay), label = fill(words.answer, { title: one.title })[language.value === "zh" ? 0 : 1];
      const { field } = context.use(fields)(own).composer(element, {
        ...writes, shape: "short", label, hint: label, sendLabel: words.reply[language.value === "zh" ? 0 : 1], onCancel: closeReply,
        send: async (...said) => { const done = await writes.send(...said); if ("done" in done) closeReply(); return done; },
      });
      own.frame(() => { field.focus("end"); });
    };

    life.on(el, "keydown", event => {
      const at = event.target as HTMLElement;
      if (event.isComposing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || at.closest("input, textarea, [contenteditable='true']")) return;
      const take = () => { event.preventDefault(); event.stopPropagation(); };
      if (event.key === "/") { take(); el.querySelector("input")?.focus(); return; }
      const id = at.closest<HTMLElement>("[data-id]")?.dataset["id"], one = result.value.peek()?.entries.find(row => row.entry === id);
      if (!one) return;
      const from: From = { at, ground, life, event }, key = event.key.toLowerCase();
      if (key === "r" && sourceOf(one)?.reply) { take(); replying.value = one; }
      else if (key === "e") { take(); void set([one], { away: !isAway() }); }
      else if (key === "u" && !isAway()) { take(); void set([one], { read: !one.read }); }
      else if (key === "s" && !isAway()) { take(); later(one)(from); }
    });

    const time = (at: string) => new Intl.DateTimeFormat(language.value === "zh" ? "zh-CN" : "en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(at));
    const from = ({ from: who }: Listed) => {
      void identityTick.value;
      if (!who) return null;
      return authorLabel(nameAuthor({ person: who.person, agent: who.agent }, {
        me: stay.me,
        workspace: stay.workspace.kind,
        device: context.device,
        identity: identityNow.value,
        nameOf: id => stay.nameOf(id),
      }));
    };
    const facts: readonly Fact<Listed>[] = [
      { id: "where", name: words.where, width: 160, draw: one => one.where && asWritten(one.where) },
      { id: "from", name: words.from, width: 120, draw: from },
      { id: "when", name: words.since, width: 104, end: true, draw: one => one.until ? fill(words.until, { time: time(one.until) }) : one.due ? h(Time, { at: one.due, as: "due" }) : one.since && h(Time, { at: one.since }) },
    ];
    const options = derived(() => {
      const counts = result.value.value?.counts;
      return [{ id: "waiting", label: words.waiting }, { id: "away", label: counts?.away ? [`${words.away[0]} ${counts.away}`, `${words.away[1]} ${counts.away}`] as Words : words.away }];
    });
    const name = (one: Listed) => one.title, idOf = (one: Listed) => one.entry, group = (one: Listed) => one.until ? "later" : one.kind, unread = (one: Listed) => !one.read && !isAway(), more = (one: Listed) => one.line && asWritten(one.line);
    const again = { label: words.again, onPress: () => { problem.value = null; turn.value++; } };

    const nothing = (): Child => search.value.trim()
      ? h(EmptyState, { reason: words.noFit, kind: "filtered", primary: { label: words.clear, onPress: () => { search.value = ""; } } })
      : of.value === "away" ? h(EmptyState, { reason: words.noneAway, icon: "archive" }) : h(EmptyState, { reason: words.none, detail: words.what, icon: "circle-check" });
    const foot = (answer: Answer): Child => {
      const { entries, all, counts } = answer, unread = of.value === "waiting" ? counts.unread : 0;
      return h(FootLine, {}, [
        sentence(entries.length < all ? fill(words.some, { n: entries.length, all }) : unread > 0 ? fill(words.shownUnread, { n: all, unread }) : fill(words.shown, { n: all }), {}),
        entries.length < all && h(Button, { label: words.more, onPress: () => { limit.value = Math.min(limits.most, limit.value + limits.atOnce); } }),
      ]);
    };

    return () => {
      const answer = result.value.value, failed = result.error.value, one = replying.value;
      const some = !!answer && (answer.counts.waiting + answer.counts.away > 0 || search.value !== "");
      return h(Page, {
        title: words.title,
        tools: some && of.value === "waiting" && answer.counts.unread > 0 && h(Button, { label: words.all, icon: "check-check", onPress: readAll }),
        controls: some ? [h(Segmented, { label: words.which, options: options.value, value: of }), h(PlainField, { label: words.search, placeholder: words.search, value: search, place: "cell", icon: "search", kind: "words" })] : [],
        foot: one ? h(Native, { key: `${one.entry} ${language.value}`, mount: replyBox(one) }) : answer && answer.entries.length > 0 && foot(answer),
      },
      problem.value && h(AlertBar, { tone: "crit", text: problem.value, onDismiss: () => { problem.value = null; } }),
      !!failed && h(AlertBar, { tone: "crit", text: why(failed), exits: [again] }),
      answer && answer.missing.length > 0 && h(AlertBar, { tone: "warn", text: fill(words.missing, { why: answer.missing.map(part => part.why).join("; ") }), exits: [again] }),
      !answer ? !failed && h(LoadingState, { shape: "rows", count: 6 }) : !answer.entries.length ? nothing()
        : list<Listed>({ label: words.title, place: `inbox.${of.value}`, rows: answer.entries, id: idOf, name, group, groups, unread, more, facts, actions, empty: words.none, onOpen: open }));
    };
  });
};
