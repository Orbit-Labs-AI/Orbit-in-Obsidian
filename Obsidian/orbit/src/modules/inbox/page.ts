import { watchPoint } from "../../shared/points.ts";
import { openItem, sends, type Act } from "../../contracts/detail.ts";
import { fields } from "../../contracts/editor.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { limits, listWaiting, waiting, type Kind, type Listed, type WaitingSource } from "../../contracts/inbox.ts";
import { Refusal, type Context, type Draw, type Item } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import {
  AlertBar, asWritten, Button, dateSlip, derived, EmptyState, fill, find, FootLine, h, list, LoadingState, menu, mount, Native, Page, popover, sentence, state, Time,
  type Child, type Fact, type From, type Life, type Line, type ToolbarAction, type Words,
} from "../../ui/index.ts";
import { MentionProblems, mentionView, readOnOpen } from "./mentions.ts";
import { createLeavingFlush, markEntries, markShownRead, readCachedSnapshot, type Answer, type MarkChange } from "./entries.ts";

const HOUR = 3_600_000;
const words = {
  title: ["收件箱", "Inbox"], which: ["显示哪些", "What is shown"], waiting: ["等你处理", "Waiting"], away: ["已收起", "Put away"], search: ["搜索收件箱", "Search the inbox"],
  all: ["全部标为已读", "Mark all as read"], unreadCount: ["{n} 条未读", "{n} unread"], reply: ["回复", "Reply"], answer: ["回复“{title}”", "Reply to “{title}”"],
  setDue: ["设置截止日期", "Set due date"], changeDue: ["修改截止日期", "Change due date"],
  read: ["标为已读", "Mark as read"], unread: ["标为未读", "Mark as unread"], put: ["收起", "Put away"], back: ["放回收件箱", "Put back"], later: ["稍后提醒", "Remind me later"],
  hour: ["1 小时后", "In 1 hour"], tomorrow: ["明天这个时候", "Tomorrow at this time"], until: ["推迟到 {time}", "Put off until {time}"], late: ["推迟", "Put off"],
  renewing: ["正在更新…", "Updating…"],
  none: ["没有等你处理的事", "Nothing waits for you"], what: ["等你验收的任务、等你回复的评论和快到期的任务会出现在这里。", "Tasks to accept, comments to answer and tasks that are due soon appear here."],
  noneAway: ["没有收起或推迟的条目", "Nothing is put away or put off"], noFit: ["没有符合的条目", "No entry fits"], clear: ["清除搜索", "Clear the search"],
  more: ["再显示一些", "Show more"], some: ["显示前 {n} 条，共 {all} 条", "The first {n} of {all}"],
  missing: ["有些内容没能读取，列表不完整：{why}", "Some of it could not be read, so this list is not complete: {why}"], failed: ["没有完成：{why}", "That did not work: {why}"], again: ["重试", "Try again"],
  since: ["等待时间", "Waiting since"], where: ["在哪里", "Where"],
} as const satisfies Record<string, Words>;

/** What is asked, who asks it where that is somebody else, and the place where words are the question themselves. A task that is due says so by its date. */
const asks: Record<Exclude<Kind, "due">, readonly [alone: Words, by: Words, at?: Words]> = {
  settle: [["等你选定", "Waits for your choice"], ["{who} 请你选定", "{who} asks you to choose"]],
  accept: [["等你验收", "Waits for you to accept it"], ["{who} 请你验收", "{who} handed it in"]],
  review: [["等你审阅", "Waits for your review"], ["{who} 请你审阅", "{who} asks for your review"]],
  revise: [["等你修改", "Waits for your changes"], ["{who} 请你修改", "{who} asks for changes"]],
  decide: [["等你决定", "Waits for your decision"], ["{who} 请你决定", "{who} asks you to decide"]],
  mention: [["提到了你", "Mentions you"], ["{who} 提到了你", "{who} mentions you"], ["{who} 提到了你，{where}", "{who} mentions you in {where}"]],
  answer: [["等你回复", "Waits for your reply"], ["{who} 等你回复", "{who} waits for your reply"], ["{who}，{where}", "{who} in {where}"]],
  message: [["留言", "A message"], ["{who} 的留言", "A message from {who}"]],
  assigned: [["交给你的任务", "Given to you"], ["{who} 交给你的任务", "{who} gave it to you"]],
  update: [["有更新", "Something new"], ["{who} 更新了它", "{who} changed it"]],
};

const pair = ({ zh, en }: { readonly zh: string; readonly en: string }): Words => [zh, en];
const why = (error: unknown): Words => fill(words.failed, { why: error instanceof Refusal ? pair(error.says) : String(error) });

export const page = (context: Context, issues = new MentionProblems(context)): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { life, ground } = surface, { language } = ground.host, { el } = screen;
    surface.title(words.title);
    const view = mentionView(stay.workspace.kind === "team", issues), { of, mentions } = view;
    const search = state(""), limit = state<number>(limits.page), problem = state<Words | null>(null), replying = state<Listed | null>(null), turn = state(0);
    const identityNow = state<IdentityReads | undefined>(undefined), identityTick = state(0);
    if (typeof stay.items === "function") {
      life.own(watchPoint(stay, identityReads, code => { identityNow.value = code; }).dispose);
    }
    if (typeof stay.on === "function") stay.on(identityChanged, () => { identityTick.value += 1; });
    const send = sends(stay, screen.pressed), sources = surface.items<Item<Record<never, never>, WaitingSource>>(waiting);
    const leavingFlush = createLeavingFlush(stay);
    const asked = () => ({ of: of.value, ...view.filter.value, ...search.value.trim() && { search: search.value.trim() } });
    const result = surface.answer<Answer>(listWaiting, () => { turn.value; return { ...asked(), limit: limit.value }; });
    const sourceOf = (one: Listed) => sources.peek().find(source => source.id === one.source)?.code;
    const shownAnswer = (): Answer | undefined => result.value.peek() ?? (!mentions.peek() && !search.peek().trim() ? readCachedSnapshot(stay, of.peek()) ?? undefined : undefined);

    life.effect(() => { of.value; view.filter.value; search.value; limit.value = limits.page; });
    life.effect(() => {
      const fresh = result.value.value;
      if (!fresh || mentions.value || search.value.trim() || limit.value !== limits.page) return;
      leavingFlush.saveSnapshot(of.value, fresh);
    });

    const guarded = async (work: () => PromiseLike<unknown>) => {
      problem.value = null;
      try { await work(); return true; } catch (error) { if (!stay.signal.aborted) problem.value = why(error); return false; }
    };
    const set = (which: readonly Listed[], change: MarkChange) => guarded(() => leavingFlush.track(markEntries(stay, which, change)));
    const readAll = () => {
      const shown = shownAnswer()?.entries.filter(one => !one.read) ?? [];
      if (!shown.length) return;
      return guarded(() => leavingFlush.track(markShownRead(stay, shown)));
    };
    const open = async (one: Listed) => {
      const act = sourceOf(one)?.opens?.(one);
      if (await guarded(() => act ? stay.call(act.by, act.input) : stay.call(openItem, { item: one.item })) && readOnOpen(one)) await set([one], { read: true });
    };
    const putOff = (one: Listed, ms: number) => set([one], { until: new Date(context.now() + ms).toISOString() });
    const later = (one: Listed) => menu((): readonly Line[] => [
      { id: "inbox.hour", label: words.hour, icon: "alarm-clock", onPress: () => putOff(one, HOUR) },
      { id: "inbox.tomorrow", label: words.tomorrow, icon: "sunrise", onPress: () => putOff(one, 24 * HOUR) },
    ]);
    const pickDue = (one: Listed) => {
      const label = one.due ? words.changeDue : words.setDue;
      return popover({
        title: label,
        head: "heard",
        draw: close => {
          const dl = sourceOf(one)?.deadline?.(one, stay);
          if (!dl) { close(); return null; }
          return dateSlip({
            label,
            value: dl.value,
            today: dl.today,
            clearable: dl.clearable ?? true,
            onCommit: day => { close(); void guarded(() => leavingFlush.track(dl.set(day))); },
            onClose: () => close(),
          });
        },
      });
    };
    const isAway = () => of.peek() === "away";
    const actions = (one: Listed): readonly ToolbarAction[] => {
      const source = sourceOf(one), read: ToolbarAction = { id: "read", icon: one.read ? "circle-dot" : "check", label: one.read ? words.unread : words.read, onPress: () => set([one], { read: !one.read }) };
      const steps = (source?.steps?.(one, stay) ?? []).map((step): ToolbarAction => ({ id: step.id, icon: step.icon, label: pair(step.name), onPress: ({ event }) => guarded(() => leavingFlush.track(send(step.act({ words: "", along: [] }) as Act, event))) }));
      const deadline = !isAway() && source?.deadline?.(one, stay) ? [{ id: "deadline", icon: "calendar", label: one.due ? words.changeDue : words.setDue, onPress: pickDue(one) }] : [];
      return [
        ...source?.reply ? [{ id: "reply", icon: "reply", label: words.reply, onPress: () => { replying.value = one; } }] : [],
        ...issues.actions(one),
        ...steps,
        ...deadline,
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
      if (event.key === "/") { take(); find(el); return; }
      const id = at.closest<HTMLElement>("[data-id]")?.dataset["id"], one = shownAnswer()?.entries.find(row => row.entry === id);
      if (!one) return;
      const from: From = { at, ground, life, event }, key = event.key.toLowerCase();
      if (key === "r" && sourceOf(one)?.reply) { take(); replying.value = one; }
      else if (key === "d" && !isAway() && sourceOf(one)?.deadline?.(one, stay)) { take(); pickDue(one)(from); }
      else if (key === "e") { take(); void set([one], { away: !isAway() }); }
      else if (key === "u" && !isAway()) { take(); void set([one], { read: !one.read }); }
      else if (key === "s" && !isAway()) { take(); later(one)(from); }
    });

    const time = (at: string) => new Intl.DateTimeFormat(language.value === "zh" ? "zh-CN" : "en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(at));
    const whoOf = ({ from: who }: Listed): Words | null => {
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
    const ask = (one: Listed): Words | null => {
      if (one.until) return fill(words.until, { time: time(one.until) });
      if (one.kind === "due") return null;
      if (one.kind === "decide" && one.line) return asWritten(one.line);
      const who = whoOf(one), [alone, by, at] = asks[one.kind];
      return !who ? alone : at && one.where ? fill(at, { who, where: asWritten(one.where) }) : fill(by, { who });
    };
    const facts: readonly Fact<Listed>[] = [
      { id: "where", name: words.where, width: 200, draw: one => one.kind !== "due" && !(one.from && asks[one.kind][2]) && one.where && asWritten(one.where) },
      { id: "when", name: words.since, width: 104, end: true, draw: one => one.until ? null : one.kind === "due" && one.due ? h(Time, { at: one.due, as: "left" }) : one.since ? h(Time, { at: one.since }) : one.due && h(Time, { at: one.due, as: "left" }) },
    ];
    const options = derived(() => {
      const counts = (result.value.value ?? (!search.value.trim() ? readCachedSnapshot(stay, of.value) : null))?.counts;
      return [{ id: "waiting", label: words.waiting }, { id: "away", label: counts?.away ? [`${words.away[0]} ${counts.away}`, `${words.away[1]} ${counts.away}`] as Words : words.away }];
    });
    const name = (one: Listed) => one.title, idOf = (one: Listed) => one.entry, belongs = (one: Listed) => one.kind === "due" && one.where && asWritten(one.where);
    const unread = (one: Listed) => !one.read && !isAway(), more = (one: Listed) => view.more(one) ?? (one.kind !== "decide" && one.line && asWritten(one.line));
    const again = { label: words.again, onPress: () => { problem.value = null; turn.value++; } };

    const nothing = (): Child => search.value.trim()
      ? h(EmptyState, { reason: words.noFit, kind: "filtered", primary: { label: words.clear, onPress: () => { search.value = ""; } } })
      : mentions.value ? h(EmptyState, { reason: view.empty }) : of.value === "away" ? h(EmptyState, { reason: words.noneAway, icon: "archive" }) : h(EmptyState, { reason: words.none, detail: words.what, icon: "circle-check" });
    const foot = ({ entries, all }: Answer): Child => entries.length < all && h(FootLine, {}, [
      sentence(fill(words.some, { n: entries.length, all }), {}),
      h(Button, { label: words.more, onPress: () => { limit.value = Math.min(limits.most, limit.value + limits.atOnce); } }),
    ]);

    return () => {
      const fresh = result.value.value, failed = result.error.value, one = replying.value;
      const cached = !fresh && !mentions.value && !search.value.trim() ? readCachedSnapshot(stay, of.value) : null;
      const answer = fresh ?? cached ?? undefined, renewing = !fresh && !!cached && !failed;
      const some = mentions.value || !!answer && (answer.counts.waiting + answer.counts.away > 0 || search.value !== "");
      const unreadCount = answer && of.value === "waiting" ? answer.counts.unread : 0;
      return h(Page, {
        title: words.title,
        ...some && { more: [...view.lines(), ...unreadCount > 0 ? [{ id: "inbox.read-all", label: words.all, note: fill(words.unreadCount, { n: unreadCount }), icon: "check-check", onPress: () => readAll() }] : []] },
        ...some && { find: { label: words.search, value: search } },
        ...some && answer && (of.value === "away" || answer.counts.away > 0) && { views: { label: words.which, options: options.value, value: of } },
        ...search.value && { narrowed: { text: asWritten(search.value), clear: { label: words.clear, onPress: () => { search.value = ""; } } } },
        news: [
          view.narrowed(),
          renewing && sentence(words.renewing, {}),
          problem.value && h(AlertBar, { tone: "crit", text: problem.value, onDismiss: () => { problem.value = null; } }),
          !!failed && h(AlertBar, { tone: "crit", text: why(failed), exits: [again] }),
          answer && answer.missing.length > 0 && h(AlertBar, { tone: "warn", text: fill(words.missing, { why: answer.missing.map(part => part.why).join("; ") }), exits: [again] }),
        ],
        foot: one ? h(Native, { key: `${one.entry} ${language.value}`, mount: replyBox(one) }) : answer && foot(answer),
      },
      !answer ? !failed && h(LoadingState, { shape: "rows", count: 6 }) : !answer.entries.length ? nothing()
        : list<Listed>({ label: words.title, place: `inbox.${of.value}`, rows: answer.entries, id: idOf, name, after: ask, belongs, unread, more, facts, actions, empty: words.none, onOpen: open }));
    };
  });
};
