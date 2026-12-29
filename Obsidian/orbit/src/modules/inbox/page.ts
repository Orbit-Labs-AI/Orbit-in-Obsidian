import { watchPoint } from "../../shared/points.ts";
import { openItem, sends, type Act } from "../../contracts/detail.ts";
import { fields } from "../../contracts/editor.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { limits, listWaiting, progress, settledReasons, waiting, type Kind, type Listed, type WaitingSource } from "../../contracts/inbox.ts";
import { one, Refusal, shape, text, type Context, type Draw, type Item } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import {
  AlertBar, asWritten, Button, dateSlip, derived, EmptyState, fill, find, FootLine, h, list, LoadingState, menu, mount, Native, Page, popover, sentence, state, Time,
  type Child, type Fact, type From, type Life, type Line, type ToolbarAction, type Words,
} from "../../ui/index.ts";
import { MentionProblems, mentionView, readOnOpen } from "./mentions.ts";
import { createLeavingFlush, markEntries, markShownRead, readCachedSnapshot, type Answer, type InboxTab, type MarkChange } from "./entries.ts";

const HOUR = 3_600_000;
const EXCERPT_FOLD = 90;
const SCROLL_BANNER_PX = 24;

const words = {
  title: ["收件箱", "Inbox"], which: ["显示哪些", "What is shown"], waiting: ["等你处理", "Waiting"], progress: ["进度", "Progress"], away: ["已收起", "Put away"], search: ["搜索收件箱", "Search the inbox"],
  all: ["全部标为已读", "Mark all as read"], unreadCount: ["{n} 条未读", "{n} unread"], reply: ["回复", "Reply"], answer: ["回复“{title}”", "Reply to “{title}”"],
  setDue: ["设置截止日期", "Set due date"], changeDue: ["修改截止日期", "Change due date"],
  read: ["标为已读", "Mark as read"], unread: ["标为未读", "Mark as unread"], put: ["收起", "Put away"], back: ["放回收件箱", "Put back"], later: ["稍后提醒", "Snooze"],
  expand: ["展开原文", "Expand excerpt"], collapse: ["收起原文", "Collapse excerpt"],
  hour: ["1 小时后", "In 1 hour"], tomorrow: ["明天这个时候", "Tomorrow at this time"], until: ["稍后提醒至 {time}", "Snoozed until {time}"], late: ["稍后提醒", "Snooze"],
  renewing: ["正在更新…", "Updating…"],
  none: ["没有等你处理的事", "Nothing waits for you"], what: ["等你验收的任务、等你回复的评论和快到期的任务会出现在这里。", "Tasks to accept, comments to answer and tasks that are due soon appear here."],
  noneProgress: ["还没有进度动态", "No progress updates yet"], noneAway: ["没有已收起或稍后提醒的条目", "Nothing is put away or snoozed"], noFit: ["没有符合的条目", "No entry fits"], clear: ["清除搜索", "Clear the search"],
  shown: ["共 {n} 条", "{n} in all"], shownUnread: ["共 {n} 条，{unread} 条未读", "{n} in all, {unread} unread"], more: ["再显示一些", "Show more"], some: ["显示前 {n} 条，共 {all} 条", "The first {n} of {all}"],
  missing: ["有些内容没能读取，列表不完整：{why}", "Some of it could not be read, so this list is not complete: {why}"], failed: ["没有完成：{why}", "That did not work: {why}"], again: ["重试", "Try again"],
  newRows: ["上方有 {n} 条新内容", "{n} new items above"], jumpNew: ["查看新内容", "Jump to new"],
  settledNote: ["近期已结清 {n} 条：{summary}", "{n} recently settled: {summary}"],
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
  message: [["消息", "A message"], ["{who} 的消息", "A message from {who}"]],
  assigned: [["交给你的任务", "Given to you"], ["{who} 交给你的任务", "{who} gave it to you"]],
  update: [["有更新", "Something new"], ["{who} 更新了它", "{who} changed it"]],
};

const pair = ({ zh, en }: { readonly zh: string; readonly en: string }): Words => [zh, en];
const why = (error: unknown): Words => fill(words.failed, { why: error instanceof Refusal ? pair(error.says) : String(error) });
const isLongExcerpt = (line: string | null): boolean => Boolean(line && (Array.from(line).length > EXCERPT_FOLD || line.includes("\n")));
const foldedExcerpt = (line: string): string => {
  const flat = line.replace(/\s+/gu, " ").trim();
  const chars = Array.from(flat);
  return chars.length > EXCERPT_FOLD ? chars.slice(0, EXCERPT_FOLD - 1).join("") + "…" : flat;
};

const look = shape({ of: one("waiting", "progress", "away"), search: text(200) });

export const page = (context: Context, issues = new MentionProblems(context)): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { life, ground } = surface, { language } = ground.host, { el } = screen;
    surface.title(words.title);
    const view = mentionView(stay.workspace.kind === "team", issues), { of, mentions } = view;
    const kept = surface.keeps(look, { of: "waiting", search: "" });
    of.value = kept.peek().of;
    const search = state(kept.peek().search), limit = state<number>(limits.page), problem = state<Words | null>(null), replying = state<Listed | null>(null), turn = state(0);
    const dismissedMissing = state<string | null>(null);
    const expanded = state<ReadonlySet<string>>(new Set());
    const newArrivals = state(0);
    let knownKeys: ReadonlySet<string> | null = null;
    let knownTab: InboxTab = of.peek();
    let sendingReply = false;
    const identityNow = state<IdentityReads | undefined>(undefined), identityTick = state(0);
    if (typeof stay.items === "function") {
      life.own(watchPoint(stay, identityReads, code => { identityNow.value = code; }).dispose);
    }
    if (typeof stay.on === "function") stay.on(identityChanged, () => { identityTick.value += 1; });
    const send = sends(stay, screen.pressed);
    const sources = surface.items<Item<Record<never, never>, WaitingSource>>(waiting);
    const progressSources = surface.items<Item<Record<never, never>, WaitingSource>>(progress);
    const leavingFlush = createLeavingFlush(stay);
    const asked = () => ({ of: of.value, ...view.filter.value, ...search.value.trim() && { search: search.value.trim() } });
    const result = surface.answer<Answer>(listWaiting, () => { turn.value; return { ...asked(), limit: limit.value }; });
    const sourceOf = (one: Listed) => [...sources.peek(), ...progressSources.peek()].find(source => source.id === one.source)?.code;
    const shownAnswer = (): Answer | undefined => result.value.peek() ?? (!mentions.peek() && !search.peek().trim() ? readCachedSnapshot(stay, of.peek()) ?? undefined : undefined);

    const scrollerOf = (): HTMLElement | null => el.querySelector<HTMLElement>(".orbit-page-body") ?? el;
    const scrollToTop = () => {
      const box = scrollerOf();
      if (!box) return;
      const win = box.ownerDocument?.defaultView;
      const reduced = Boolean(win?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
      if (typeof box.scrollTo === "function") box.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
      else box.scrollTop = 0;
      newArrivals.value = 0;
    };

    const rowById = (entry: string) => [...el.querySelectorAll<HTMLElement>("[data-id]")].find(node => node.dataset["id"] === entry) ?? null;
    const focusRow = (entry?: string) => {
      life.frame(() => {
        const target = (entry ? rowById(entry) : null)
          ?? el.querySelector<HTMLElement>("[data-id][tabindex='0']")
          ?? el.querySelector<HTMLElement>("[data-id]")
          ?? el;
        target?.focus();
      });
    };

    life.effect(() => { kept.value = { of: of.value, search: search.value }; view.filter.value; limit.value = limits.page; newArrivals.value = 0; });
    life.effect(() => {
      const fresh = result.value.value;
      if (!fresh) return;
      const tab = of.value;
      if (knownTab !== tab) {
        knownTab = tab;
        knownKeys = new Set(fresh.entries.map(one => one.entry));
        newArrivals.value = 0;
      } else if (knownKeys) {
        const added = fresh.entries.filter(one => !knownKeys!.has(one.entry)).length;
        const box = scrollerOf();
        if (added > 0 && box && box.scrollTop > SCROLL_BANNER_PX) newArrivals.value += added;
        knownKeys = new Set(fresh.entries.map(one => one.entry));
      } else {
        knownKeys = new Set(fresh.entries.map(one => one.entry));
      }
      if (!mentions.value && !search.value.trim() && limit.value === limits.page) leavingFlush.saveSnapshot(tab, fresh, context.now());
    });

    life.on(el, "scroll", () => {
      const box = scrollerOf();
      if (box && box.scrollTop <= SCROLL_BANNER_PX && newArrivals.peek() > 0) newArrivals.value = 0;
    }, { capture: true });

    const guarded = async (work: () => PromiseLike<unknown>, keepFocusEntry?: string) => {
      problem.value = null;
      try { await work(); return true; }
      catch (error) {
        if (!stay.signal.aborted) {
          problem.value = why(error);
          focusRow(keepFocusEntry);
        }
        return false;
      }
    };
    const set = (which: readonly Listed[], change: MarkChange) => guarded(() => leavingFlush.track(markEntries(stay, which, change)), which[0]?.entry);
    const readAll = () => {
      const shown = shownAnswer()?.entries.filter(one => !one.read) ?? [];
      if (!shown.length) return;
      return guarded(() => leavingFlush.track(markShownRead(stay, shown)), shown[0]?.entry);
    };
    const open = async (one: Listed) => {
      const act = sourceOf(one)?.opens?.(one);
      if (await guarded(() => act ? stay.call(act.by, act.input) : stay.call(openItem, { item: one.item }), one.entry) && readOnOpen(one)) await set([one], { read: true });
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
            onCommit: day => { close(); void guarded(() => leavingFlush.track(dl.set(day)), one.entry); },
            onClose: () => close(),
          });
        },
      });
    };
    const toggleExcerpt = (entry: string) => {
      const next = new Set(expanded.peek());
      if (next.has(entry)) next.delete(entry);
      else next.add(entry);
      expanded.value = next;
    };
    const isAway = () => of.peek() === "away";
    const isProgress = () => of.peek() === "progress";
    const actions = (one: Listed): readonly ToolbarAction[] => {
      const source = sourceOf(one), read: ToolbarAction = { id: "read", icon: one.read ? "circle-dot" : "check", label: one.read ? words.unread : words.read, onPress: () => set([one], { read: !one.read }) };
      const excerptAction: readonly ToolbarAction[] = isLongExcerpt(one.line)
        ? [{ id: "excerpt", icon: expanded.value.has(one.entry) ? "chevron-up" : "chevron-down", label: expanded.value.has(one.entry) ? words.collapse : words.expand, onPress: () => toggleExcerpt(one.entry) }]
        : [];
      if (one.hold) {
        return [...excerptAction, read];
      }
      if (isProgress()) {
        return [...excerptAction, read, { id: "put", icon: "archive", label: words.put, onPress: () => set([one], { away: true }) }];
      }
      const steps = (source?.steps?.(one, stay) ?? []).map((step): ToolbarAction => ({ id: step.id, icon: step.icon, label: pair(step.name), onPress: ({ event }) => guarded(() => leavingFlush.track(send(step.act({ words: "", along: [] }) as Act, event)), one.entry) }));
      const deadline = !isAway() && source?.deadline?.(one, stay) ? [{ id: "deadline", icon: "calendar", label: one.due ? words.changeDue : words.setDue, onPress: pickDue(one) }] : [];
      return [
        ...source?.reply ? [{ id: "reply", icon: "reply", label: words.reply, onPress: () => { replying.value = one; } }] : [],
        ...issues.actions(one),
        ...steps,
        ...deadline,
        ...excerptAction,
        ...isAway() ? [{ id: "back", icon: "archive-restore", label: words.back, onPress: () => set([one], { away: false }) }]
          : [{ id: "later", icon: "alarm-clock", label: words.later, onPress: later(one) }, read, { id: "put", icon: "archive", label: words.put, onPress: () => set([one], { away: true }) }],
      ];
    };

    const closeReply = () => { const one = replying.peek(); replying.value = null; sendingReply = false; if (one) focusRow(one.entry); };
    const replyBox = (one: Listed) => (element: HTMLElement, own: Life) => {
      const writes = sourceOf(one)!.reply!(one, stay), label = () => fill(words.answer, { title: one.title })[language.peek() === "zh" ? 0 : 1];
      const { field } = context.use(fields)(own).composer(element, {
        ...writes, shape: "short", get label() { return label(); }, get hint() { return label(); }, get sendLabel() { return words.reply[language.peek() === "zh" ? 0 : 1]; }, onCancel: closeReply,
        send: async (...said) => {
          if (sendingReply) return { failed: language.peek() === "zh" ? "正在发送，请稍候" : "Already sending" };
          if (!sourceOf(one)?.reply) return { failed: language.peek() === "zh" ? "回复目标暂不可用" : "Target unavailable" };
          sendingReply = true;
          try {
            const done = await writes.send(...said);
            if ("done" in done) closeReply();
            return done;
          } finally {
            sendingReply = false;
          }
        },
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
      if (key === "r" && !one.hold && sourceOf(one)?.reply) { take(); replying.value = one; }
      else if (key === "d" && !one.hold && !isAway() && !isProgress() && sourceOf(one)?.deadline?.(one, stay)) { take(); pickDue(one)(from); }
      else if (key === "e" && !one.hold) { take(); void set([one], { away: !isAway() }); }
      else if (key === "u" && !isAway()) { take(); void set([one], { read: !one.read }); }
      else if (key === "s" && !one.hold && !isAway() && !isProgress()) { take(); later(one)(from); }
    });

    const time = (at: string) => new Intl.DateTimeFormat(language.value === "zh" ? "zh-CN" : "en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(at));
    const whoOf = ({ from: who }: Listed): Words | null => {
      void identityTick.value;
      if (!who) return null;
      return authorLabel(nameAuthor({ person: who.person, agent: who.agent, model: who.model }, {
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
      const hasProgress = progressSources.value.length > 0 || of.value === "progress";
      return [
        { id: "waiting", label: words.waiting },
        ...(hasProgress ? [{ id: "progress", label: words.progress }] : []),
        { id: "away", label: counts?.away ? [`${words.away[0]} ${counts.away}`, `${words.away[1]} ${counts.away}`] as Words : words.away },
      ];
    });
    const name = (one: Listed) => one.title, idOf = (one: Listed) => one.entry;
    const belongs = (one: Listed) => one.kind === "due" && one.where && asWritten(one.where), unread = (one: Listed) => !one.read && !isAway();
    const more = (one: Listed) => {
      const issue = view.more(one);
      if (issue) return issue;
      if (!one.line) return null;
      if (!isLongExcerpt(one.line) || expanded.value.has(one.entry)) return asWritten(one.line);
      return asWritten(foldedExcerpt(one.line));
    };
    const again = { label: words.again, onPress: () => { problem.value = null; dismissedMissing.value = null; turn.value++; } };

    const nothing = (): Child => search.value.trim()
      ? h(EmptyState, { reason: words.noFit, kind: "filtered", primary: { label: words.clear, onPress: () => { search.value = ""; } } })
      : mentions.value ? h(EmptyState, { reason: view.empty }) : of.value === "progress" ? h(EmptyState, { reason: words.noneProgress, icon: "activity" })
      : of.value === "away" ? h(EmptyState, { reason: words.noneAway, icon: "archive" }) : h(EmptyState, { reason: words.none, detail: words.what, icon: "circle-check" });
    const foot = (answer: Answer): Child => {
      const { entries, all, counts } = answer, unreadCount = !mentions.value && of.value === "waiting" ? counts.unread : 0;
      return h(FootLine, {}, [
        sentence(entries.length < all ? fill(words.some, { n: entries.length, all }) : unreadCount > 0 ? fill(words.shownUnread, { n: all, unread: unreadCount }) : fill(words.shown, { n: all }), {}),
        entries.length < all && h(Button, { label: words.more, onPress: () => { limit.value = Math.min(limits.most, limit.value + limits.atOnce); } }),
      ]);
    };

    return () => {
      const fresh = result.value.value, failed = result.error.value, one = replying.value;
      const cached = !fresh && !mentions.value && !search.value.trim() ? readCachedSnapshot(stay, of.value) : null;
      const answer = fresh ?? cached ?? undefined, renewing = !fresh && !!cached && !failed;
      const some = mentions.value || !!answer && (answer.counts.waiting + answer.counts.away > 0 || answer.entries.length > 0 || search.value !== "");
      const unreadCount = answer && of.value !== "away" ? answer.entries.filter(one => !one.read).length : 0;
      const showControls = some || progressSources.value.length > 0 || of.value !== "waiting";
      const missingSig = answer?.missing.map(part => `${part.source}:${part.why}`).join("|") ?? "";
      const showMissing = Boolean(missingSig) && dismissedMissing.value !== missingSig;
      const settledList = !mentions.value && of.value === "away" ? answer?.settled ?? [] : [];
      const settledSummary = settledList.slice(0, 3).map(s => {
        const reasonText = language.value === "zh" ? settledReasons[s.reason].zh : settledReasons[s.reason].en;
        return `${s.title} (${reasonText})`;
      }).join(language.value === "zh" ? "、" : ", ");
      return h(Page, {
        title: words.title,
        ...some && { more: [...view.lines(), ...unreadCount > 0 ? [{ id: "inbox.read-all", label: words.all, note: fill(words.unreadCount, { n: unreadCount }), icon: "check-check", onPress: () => readAll() }] : []] },
        ...some && { find: { label: words.search, value: search } },
        ...showControls && { views: { label: words.which, options: options.value, value: of } },
        news: [
          view.narrowed(),
          renewing && sentence(words.renewing, {}),
          problem.value && h(AlertBar, { tone: "crit", text: problem.value, onDismiss: () => { problem.value = null; } }),
          !!failed && h(AlertBar, { tone: "crit", text: why(failed), exits: [again] }),
          showMissing && answer && h(AlertBar, { tone: "warn", text: fill(words.missing, { why: answer.missing.map(part => part.why).join("; ") }), exits: [again], onDismiss: () => { dismissedMissing.value = missingSig; } }),
          newArrivals.value > 0 && h(AlertBar, { tone: "ink", text: fill(words.newRows, { n: newArrivals.value }), exits: [{ label: words.jumpNew, onPress: scrollToTop }], onDismiss: () => { newArrivals.value = 0; } }),
          settledList.length > 0 && h(AlertBar, { tone: "ink", text: fill(words.settledNote, { n: settledList.length, summary: settledSummary }) }),
        ],
        foot: one ? h(Native, { key: `${one.entry} ${language.value}`, mount: replyBox(one) }) : answer && answer.entries.length > 0 && foot(answer),
      },
      !answer ? !failed && h(LoadingState, { shape: "rows", count: 6 }) : !answer.entries.length ? nothing()
        : list<Listed>({ label: words.title, place: `inbox.${of.value}`, rows: answer.entries, id: idOf, name, after: ask, belongs, unread, more, facts, actions, empty: words.none, onOpen: open }));
    };
  });
};
