import { belowAnswer, BUILT_IN, desk, requests, requestsView, stopRequest, type AnswerShown, type RequestRow, type RequestsShown } from "../../../contracts/agent.ts";
import {
  chats, chatView, createQuestion, draftOf, enterSends, inChat, listChats, memberChat, NEW, NEW_TEAM, nextOf, nexts, restoreChat, saveNext, teamTurnOf, turnOf, turns, updateChat,
  type alphainoModule, type Chat, type ChatKey, type Turn, type TurnKey,
} from "../../../contracts/alphaino.ts";
import { answers, type KeptAnswer } from "../../../contracts/answer.ts";
import { drafts, fields, type ComposerHandle, type ComposerOptions } from "../../../contracts/editor.ts";
import { asking, choiceOf, TRIGGER, type AskingField, type Handle, type Name as Named, type Recipient, type RequestKey, type Wish } from "../../../contracts/mention.ts";
import { privateFiles } from "../../../contracts/services.ts";
import { Refusal, type Context, type Draw, type Implementation, type Item, type Json, type Screen, type Stay } from "../../../kernel/index.ts";
import { holdsSecret } from "../../../shared/secret.ts";
import { given } from "../../../ui/given.ts";
import {
  AlertBar, asWritten, Contribution, derived, EmptyState, fill, h, LoadingState, mount, Native, Page, pair, screens as screenService, sentence, state, Thread, toast, together,
  type Child, type Life, type Live, type Screens, type State, type Surface, type ThreadEntry, type ThreadEntryAction, type Words,
} from "../../../ui/index.ts";
import { inOrder } from "../chats.ts";
import { subjectsOf, type Subjects } from "./about.ts";
import { drawAlong, isSame } from "./attach.ts";
import { askedOf, exchangesOf, type Asked } from "./exchange.ts";
import type { Around, Parts } from "./parts.ts";
import { renaming } from "./rename.ts";
import { words } from "./words.ts";

type Shown = ChatKey | typeof NEW | typeof NEW_TEAM;
const starting = (now: Shown | null): now is typeof NEW | typeof NEW_TEAM => now === NEW || now === NEW_TEAM;
/** Where the person is led: a chat, the last one where none is named, and words that wait in its field until he sends them. */
export interface Wanted { readonly chat: Shown | null; readonly turn?: TurnKey | null; readonly words?: string }
const NEWEST = 12;
const why = (error: unknown): Words => error instanceof Refusal ? pair(error.says) : asWritten(String(error instanceof Error ? error.message : error));
const lookOf = (look: unknown): { readonly chat: Shown | null; readonly view: string } => {
  const kept = typeof look === "object" && look !== null ? look as { readonly chat?: unknown; readonly view?: unknown } : {};
  const chat = kept.chat === NEW || kept.chat === NEW_TEAM ? kept.chat
    : typeof kept.chat === "string" && kept.chat.startsWith("chat:") ? kept.chat as ChatKey : null;
  return { chat, view: kept.view === "list" ? "list" : "chat" };
};
const asksSomebody = (value: string): boolean => { const choice = choiceOf(value); return choice?.target.to === "agent" && choice.ask; };

interface Ground {
  readonly context: Context;
  readonly screens: Screens;
  readonly subjects: Subjects;
  readonly box: Around["box"];
  readonly parts: Parts;
  readonly pages: Pages;
}

/** The open pages, the one the person was in last at the end. What nobody shows yet waits for the next page. */
class Pages {
  #open: readonly ((wanted: Wanted) => void)[] = [];
  #waits: Wanted | null = null;
  lead(wanted: Wanted): void { const page = this.#open.at(-1); if (page) page(wanted); else this.#waits = wanted; }
  enter(page: (wanted: Wanted) => void): { readonly first: Wanted | null; used(): void; leave(): void } {
    const first = this.#waits, others = () => this.#open.filter(one => one !== page);
    this.#waits = null;
    this.#open = [...this.#open, page];
    return { first, used: () => { this.#open = [...others(), page]; }, leave: () => { this.#open = others(); } };
  }
}

/** The words of turns, read once each: a turn never changes. */
function wordsOf(stay: Stay, life: Life) {
  const known = state<ReadonlyMap<TurnKey, string>>(new Map()), wanted = new Set<TurnKey>();
  let next: Promise<void> | null = null;
  const read = (keys: readonly TurnKey[]): Promise<void> => {
    for (const key of keys) if (!known.peek().has(key)) wanted.add(key);
    if (!wanted.size) return Promise.resolve();
    return next ??= Promise.resolve().then(async () => {
      const mine = [...wanted];
      wanted.clear();
      next = null;
      const found = await stay.texts(turns, mine, "words");
      if (!life.ended) known.value = new Map([...known.peek(), ...found]);
    });
  };
  return { known, read };
}

function pageOf({ context, screens, subjects, box, parts, pages }: Ground, surface: Surface<Screen, Stay>): () => Child {
  const { stay, screen, life, live, ground } = surface, { host } = ground, service = context.use(fields), say = (text: Words) => text[host.language.value === "zh" ? 0 : 1];
  const around: Around = { context, surface, screens, fields: service, box, subjects, ...(parts.probe ? { probe: parts.probe } : {}) };
  const shown = state<Shown | null>(null), at = state<TurnKey | null>(null), view = state<string>("chat"), listing = derived(() => view.value === "list"), problem = state<Words | null>(null), trouble = state<{ readonly on: TurnKey; readonly says: Words } | null>(null);
  /** Obsidian writes the title of a view into the layout of the vault, so the title of a private chat never stands there. */
  surface.title(words.name);

  const team = context.workspace.kind === "team";
  const key = derived(() => starting(shown.value) ? null : shown.value), rows = live<Turn>(turns, () => { const chat = key.value; return { where: (row: Turn) => chat !== null && row.chat === chat }; });
  const about = live<Chat>(chats, () => { const chat = key.value; return { where: (row: Chat) => row.chat === chat && (row.$.private || team && memberChat(row)) }; });
  const chat = derived(() => about.value.find(row => row.chat === key.value));
  const shared = derived(() => shown.value === NEW_TEAM || !!chat.value?.member);
  const readOnly = derived(() => !!chat.value?.member && chat.value.member !== stay.me);
  const next = live<{ readonly model: string | null; readonly thinking: string | null }>(nexts, { where: (row: { readonly next: string }) => row.next === nextOf(NEW) });
  const ordered = derived(() => {
    const parent = chat.value;
    return parent ? inOrder(rows.value.filter(row => inChat(row, parent))) : [];
  });
  const exchanges = derived(() => exchangesOf(ordered.value));
  const mine = derived(() => ordered.value.flatMap(turn => turn.after ? [] : [turn.turn]).join(" "));
  const asked = live<RequestRow>(requests, () => { const on = new Set<string>(mine.value.split(" ")); return { where: (row: RequestRow) => on.has(row.on[0] ?? "") }; });
  const kept = live<KeptAnswer>(answers, () => { const all = new Set(asked.value.map(row => row.request)); return { where: (row: KeptAnswer) => all.has(row.request) }; });
  const session = surface.watch<string | null | undefined>(show => stay.items(desk, ([here]) => { show(here?.code?.session ?? null); }), undefined);
  const askedOn = derived((): ReadonlyMap<TurnKey, Asked> => {
    const by = Map.groupBy(asked.value, row => row.on[0]), texts = new Map(kept.value.map(row => [row.request, row])), now = session.value;
    return now === undefined ? new Map() : new Map(exchanges.value.map(({ question, answers }) => [question.turn, askedOf(question, answers, by.get(question.turn) ?? [], texts, now, context.device)]));
  });
  const working = derived(() => asked.value.flatMap(row => row.state === "working" && row.session === session.value ? [row.request] : []));

  const texts = wordsOf(stay, life), ready = state<Shown | null>(null);
  life.effect(() => {
    const now = shown.value, newest = ordered.value.slice(-NEWEST).map(turn => turn.turn);
    if (now === null || ready.peek() === now) return;
    void texts.read(newest).catch(error => { host.report(error); }).then(() => { if (!life.ended && shown.peek() === now) ready.value = now; });
  });

  const attempt = async (work: () => PromiseLike<unknown>): Promise<void> => {
    problem.value = null;
    try { await work(); } catch (error) { if (!stay.signal.aborted) problem.value = fill(words.failed, { why: why(error) }); }
  };

  /** The field of one chat. While another chat is about to be shown it is still there, and neither the keyboard nor new words belong into it. */
  let mounted: { readonly of: Shown; readonly composer: ComposerHandle } | null = null, wantsFocus = false, waiting = "";
  const composerNow = (): ComposerHandle | null => mounted && mounted.of === shown.peek() ? mounted.composer : null;
  const byHand = (): boolean => !ground.win.peek().matchMedia("(hover: none)").matches;
  const focus = (): void => { const now = composerNow(); wantsFocus = byHand() && !now; if (now && byHand()) now.field.focus("end"); };
  const put = (text: string): void => { waiting = [waiting, text].filter(Boolean).join("\n\n"); void place(); };
  /** What is already written stays before the new words. */
  const place = async (): Promise<void> => {
    const now = composerNow();
    if (!now || !waiting || shared.peek()) return;
    await now.settle();
    if (composerNow() !== now || !waiting) return;
    const text = waiting;
    waiting = "";
    now.field.focus("end");
    now.field.insert(now.field.empty ? text : `\n\n${text}`);
  };
  const open = (chat: Shown, turn: TurnKey | null = null): void => {
    together(() => { shown.value = chat; at.value = turn; view.value = "chat"; trouble.value = null; problem.value = null; });
  };
  const last = async (): Promise<Shown> => {
    const row = (await stay.call(listChats, { limit: 1 })).out.chats[0];
    return row && !row.member ? row.chat : NEW;
  };
  const lead = ({ chat, turn = null, words: text }: Wanted): void => {
    if (chat) open(chat, turn);
    else if (shown.peek() === null) void last().then(found => { if (!life.ended && shown.peek() === null) open(found); }, error => { host.report(error); open(NEW); });
    if (text) put(text);
    focus();
  };
  const known = lookOf(screen.look), page = pages.enter(lead);
  life.own(page.leave);
  for (const type of ["focusin", "pointerdown"] as const) life.on(screen.el, type, page.used, { capture: true, passive: true });
  shown.value = known.chat;
  view.value = known.view;
  life.effect(() => { screen.keep?.({ chat: shown.value, view: view.value } satisfies Json); });
  if (page.first) lead(page.first); else if (!known.chat) void last().then(found => { if (!life.ended && shown.peek() === null) open(found); }, error => { host.report(error); open(NEW); });

  const wish = derived((): Wish => { const { model = null, thinking = null } = (shown.value === NEW ? next.value[0] : chat.value) ?? {}; return { model: model ?? null, thinking: thinking ?? null }; });
  const along = (parts.along ?? drawAlong)(around, key, derived(() => wish.value.model)), always = derived<readonly Handle[]>(() => chat.value?.about ?? []);
  if (parts.passages) {
    const rect = screen.el.getBoundingClientRect();
    const shownSize = state(rect.width > 0 && rect.height > 0);
    life.size(screen.el, ({ width, height }) => { shownSize.value = width > 0 && height > 0; });
    life.effect(() => {
      const now = shown.value;
      if (!shownSize.value || listing.value || shared.value || now === null || (now !== NEW && !chat.value)) return;
      const handles = [
        ...always.value,
        ...along.now.value.about.filter(one => !always.value.some(other => isSame(one, other))),
      ];
      const list = handles.flatMap(handle => {
        const passage = subjects.passage(handle);
        return passage ? [passage] : [];
      });
      if (!list.length) return;
      return parts.passages!.mark(list);
    });
  }
  const own = (): Recipient => ({ agent: { person: stay.me, agent: BUILT_IN }, wish: wish.peek() });
  const choose = ({ model, thinking }: Wish): void => {
    const now = shown.peek();
    if (now === NEW) void attempt(() => saveNext(stay, { chat: NEW, ...along.now.peek(), model, thinking }));
    else if (now && now !== NEW_TEAM) void attempt(() => stay.call(updateChat, { chat: now, model, thinking }));
  };
  const take = (handles: readonly Handle[]): Promise<void> => attempt(() => {
    const { about, files } = along.now.peek(), { model, thinking } = wish.peek();
    return saveNext(stay, { chat: NEW, about: [...about, ...handles.filter(one => !about.some(other => isSame(one, other)))], files, model, thinking });
  });

  const write = (now: Shown, onEnter: "send" | "line", published: boolean) => (element: HTMLElement, end: Life) => {
    const place_ = element.ownerDocument.createElement("div"), clip = element.ownerDocument.createElement("div"), others = state(false);
    let ask: ComposerOptions["send"] | null = null, made: ComposerHandle | null = null;
    const contextOf = (turn: TurnKey) => {
      const { about, files } = stay.get(turns, turn) ?? along.sendable.peek();
      return { about, files };
    };
    const asks: AskingField = {
      source: published ? sending => teamTurnOf(stay.me, sending) : turnOf,
      byMessage: !published && stay.workspace.kind === "team",
      busy: () => made?.state === "sending" || made?.state === "asking",
      about: () => published ? [] : [...always.peek(), ...along.sendable.peek().about.filter(one => !always.peek().some(other => isSame(one, other)))],
      otherwise: own,
      async write({ words: text, names, source }, sending) {
        const turn = source as TurnKey, chosen = wish.peek();
        const { out } = await stay.call(createQuestion, {
          words: text, ...!starting(now) && { chat: now },
          ...published ? { share: sending } : {
            turn, names: names as readonly Named[], ...contextOf(turn),
            ...now === NEW && { ...chosen.model && { model: chosen.model }, ...chosen.thinking && { thinking: chosen.thinking } },
          },
        }, { key: published ? turn : sending });
        if (starting(now) && shown.peek() === now) { open(out.chat); focus(); }
      },
    };
    /** Whoever asks may come later than the field, which keeps its words and the keyboard meanwhile. */
    end.effect(() => {
      const asker = box.value, own = end.child();
      ask = asker?.send(element, own, asks) ?? null;
      return () => { ask = null; own.end(); };
    });
    const currentMade = made = service(end).composer(element, {
      draft: draftOf(stay.me, now), shape: "short", enter: onEnter, withoutAsking: false, asksAgents: asks.byMessage ? "message" : false, label: say(words.field), hint: say(starting(now) ? words.hint : words.on), sendLabel: say(published ? words.teamSend : words.send), sendSign: true,
      note: () => { if (published) return ""; const [first] = asks.about(); return first && subjects.pathOf(first) || (screens.note.peek()?.path ?? ""); },
      onPicks: picks => { others.value = picks.some(({ trigger, value }) => trigger === TRIGGER && asksSomebody(value)); },
      async send(text, sending) {
        if (published && (sending.picks.length || sending.lapsed.length || holdsSecret(text))) return { failed: say(words.teamText) };
        const done = await ask?.(text, sending) ?? { failed: say(words.off) };
        if ("done" in done && !published && now !== NEW_TEAM) void saveNext(stay, { chat: now, about: [], files: [], model: null, thinking: null }).then(undefined, error => { host.report(error); });
        return done;
      },
    });
    mounted = { of: now, composer: currentMade };
    if (!published) along.hear(element, end);
    element.classList.add("orbit-chat-writing");
    place_.className = "orbit orbit-chat-line";
    clip.className = "orbit orbit-chat-clip";
    element.append(clip, place_);
    if (!published) end.own(mount(host, clip, along.clip).end);
    end.own(() => { if (mounted?.composer === currentMade) mounted = null; });
    end.effect(() => {
      const from = box.value, chosen = wish.value;
      if (!from || others.value) return;
      const line = place_.ownerDocument.createElement("div");
      place_.append(line);
      const stop = from.line({ ...own(), wish: chosen }, line, published ? undefined : choose);
      return () => { stop(); line.remove(); };
    });
    end.effect(() => { const all = working.value; currentMade.atWork(all.length ? { label: say(words.stop), stop: () => { void attempt(async () => { for (const request of all) await stay.call(stopRequest, { request }); }); } } : null); });
    void place();
    if (wantsFocus) end.frame(() => { wantsFocus = false; currentMade.field.focus("end"); });
    return () => { currentMade.field.focus("end"); };
  };

  const views = surface.items<Item<Record<never, never>, { readonly draw: Draw }>>(requestsView), belows = surface.items<Item<{ readonly order: number }, { readonly draw: Draw }>>(belowAnswer);
  const drawn = (item: Item<unknown, { readonly draw: Draw }>, at: string, input: RequestsShown | AnswerShown, cause: Words): Child =>
    h(Contribution, { key: `${item.id} ${at}`, of: { module: item.module, load: async () => (await item.load()).draw }, ui: screens, input, cause, density: "inline" });
  const again = (question: Turn, from: RequestKey, goesOn: boolean) => (press: Event): void => {
    const picked = question.names.find(({ target }) => target.to === "agent"), asker = box.peek();
    const to: Recipient = picked?.target.to === "agent" ? { agent: { person: picked.target.person, agent: picked.target.agent }, wish: wish.peek() } : own();
    trouble.value = null;
    void (asker ? asker.again(question.turn, to, press, goesOn ? [{ on: { to: "item", item: from }, seen: null, words: null, why: "chosen" }] : []) : Promise.resolve(pair2(words.off)))
      .then(says => { if (says && !life.ended) trouble.value = { on: question.turn, says: pair(says) }; }, error => { if (!life.ended) trouble.value = { on: question.turn, says: why(error) }; });
  };
  const standing = (question: Turn, asked: Asked | undefined, under: TurnKey): Child[] => asked?.shown.filter(one => one.under === under).flatMap(({ request }) => {
    const next = asked.next?.from === request && !shared.value ? asked.next : null, end = next && { name: pair2(next.how === "go-on" ? words.goOn : words.again), run: again(question, request, next!.how === "go-on") };
    return views.value.map(item => drawn(item, `${request} ${next?.how} ${under}`, { on: request, stops: true, ...under !== question.turn && { done: true }, ...end && { end } }, words.noProgress));
  }) ?? [];
  const beneath = (question: Turn): Child => {
    const now = askedOn.value.get(question.turn), says = trouble.value?.on === question.turn && trouble.value.says;
    return [
      ...standing(question, now, question.turn),
      now?.unasked === "elsewhere" && sentence(words.elsewhere, {}, "side"),
      now?.unasked === "here" && h(Native, { key: "unasked", mount: (element: HTMLElement, own: Life) => { own.effect(() => box.value?.under(question.turn, element)); } }),
      says && h(AlertBar, { key: "trouble", tone: "warn", text: fill(words.notAsked, { why: says }), onDismiss: () => { trouble.value = null; } }),
    ];
  };
  const body = (turn: Turn): ThreadEntry["body"] => ({ key: turn.turn, draw(element, own) {
    const show = (): void => { const text = texts.known.peek().get(turn.turn); if (text === undefined) element.textContent = say(words.unread); else service(own).show(element, { text, shape: "short" }); };
    if (texts.known.peek().has(turn.turn)) show(); else void texts.read([turn.turn]).catch(error => { host.report(error); }).then(() => { if (!own.ended) show(); });
  } });
  const usesOf = (turn: Turn): readonly ThreadEntryAction[] => { const text = texts.known.value.get(turn.turn); return text === undefined ? [] : parts.uses?.(around, { turn: turn.turn, request: turn.request, words: text }) ?? []; };
  const answerEntry = (turn: Turn, question: Turn | null): ThreadEntry => ({
    id: turn.turn, at: turn.$.made.at, author: { kind: "agent", name: say(turn.whole ? words.agent : words.part) }, body: body(turn), actions: readOnly.value ? [] : usesOf(turn),
    block: readOnly.value ? [] : [
      ...question ? standing(question, askedOn.value.get(question.turn), turn.turn) : [],
      turn.whole && turn.$.private && stay.workspace.kind === "team" && h(Native, { key: "proposal", mount: (element: HTMLElement, own: Life) => {
        own.effect(() => {
          const answer = texts.known.value.get(turn.turn);
          if (answer?.includes("@{")) return box.value?.under(turn.turn, element, answer);
        });
      } }),
      ...turn.request ? belows.value.toSorted((a, b) => a.data.order - b.data.order).map(item => drawn(item, turn.request!, { request: turn.request! }, words.noBelow)) : [],
    ],
  });
  const entries = derived((): readonly ThreadEntry[] => exchanges.value.flatMap(({ question, answers }) => question.after ? [answerEntry(question, null)] : [
    { id: question.turn, at: question.$.made.at, author: readOnly.value ? { kind: "person", name: chat.value!.member! } : { kind: "me", name: say(words.me) }, body: body(question), streaming: !readOnly.value && !!askedOn.value.get(question.turn)?.working.length, block: readOnly.value ? [] : beneath(question) },
    ...answers.map(answer => answerEntry(answer, question)),
  ]));

  const starters = (): readonly { readonly label: Words; onPick(): void }[] => {
    const about = along.now.value.about, note = screens.note.value, [first] = about;
    if (!first && !note?.path.toLowerCase().endsWith(".md")) return [];
    const what = first ? about.length > 1 ? words.several : first.on.to === "place" ? words.passage : subjects.nameOf(first, stay) : fill(words.quoted, { words: note!.path.slice(note!.path.lastIndexOf("/") + 1, -3) });
    return [words.sum, words.open, words.doubts].map(text => { const label = fill(text, { what }); return { label, onPick() { if (!first) void subjects.here(stay).then(take, error => { problem.value = why(error); }); put(say(label)); focus(); } }; });
  };
  const reach = context.has(privateFiles) ? context.use(privateFiles).reach : null;
  const foot = (): Child => [
    problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value, onDismiss: () => { problem.value = null; } }),
    shared.value ? sentence(words.teamAudience, {}, "side") : along.chips(always.value),
  ];
  const thread = (now: Shown, title: Words): Child => {
    const enter = surface.setting(enterSends).value ? "send" : "line";
    return ready.value !== now ? null : h(Thread, {
      key: now, look: "exchange", place: now, label: fill(words.exchange, { title }), entries: entries.value, announce: words.answered, ...at.value ? { at: at.value } : {},
      ...!shared.value && { empty: { reason: reach === "this-device" ? words.onlyHere : words.empty, starters: starters() } },
      footer: foot(), ...!readOnly.value && { composer: { key: `${now} ${host.language.value} ${enter}`, mount: write(now, enter, shared.value) } },
    });
  };
  const goneChat = (chat: ChatKey) => { const row = context.deleted(chats, chat); return row?.$.private ? row : undefined; };
  const deleted = (chat: ChatKey): Child => {
    const gone = goneChat(chat);
    return h(EmptyState, { reason: gone ? words.deleted : words.absent, ...gone && { exits: [{ label: words.restore, onPress: () => attempt(() => stay.call(restoreChat, { chat }, { expect: gone.$.revision })) }] } });
  };
  const list = parts.list?.(around, chat => { open(chat ?? NEW); focus(); });
  if (list) life.effect(() => { if (!listing.value) list.find.value.value = ""; });
  return () => {
    const now = shown.value, row = chat.value, isNew = starting(now);
    const title = row?.member ? fill(words.teamTitle, { member: asWritten(row.member), title: asWritten(row.title) })
      : row ? asWritten(row.title) : now === NEW_TEAM ? words.newTeam
      : isNew || now === null ? words.fresh : asWritten(goneChat(now)?.title ?? say(words.name));
    if (now === null) return null;
    return h(Page, {
      title: listing.value ? words.all : title,
      ...listing.value && list && { find: list.find },
      ...list && !listing.value && { back: { label: words.all, onPress: () => { view.value = "list"; } } },
      ...team && (listing.value || now !== NEW_TEAM) && { tools: [{ id: "alphaino.new-team", icon: "users", label: words.newTeam, onPress: () => { open(NEW_TEAM); focus(); } }] },
      ...row?.$.private && !listing.value && { turns: [{ id: "alphaino.rename", label: words.rename, icon: "pencil", onPress: renaming(stay, row.chat, row.title) }] },
      ...(listing.value || now !== NEW) && { act: { icon: "square-pen", tone: "quiet", label: team ? words.newPrivate : words.fresh, onPress: () => { open(NEW); focus(); } } },
    }, listing.value && list ? list.draw() : isNew || row ? thread(now, title) : deleted(now));
  };
}
const pair2 = ([zh, en]: Words): { readonly zh: string; readonly en: string } => ({ zh, en });

type Operations = Pick<Implementation<typeof alphainoModule>["operations"], "openChat" | "openNew">;

export function chatPage(context: Context, parts: Parts = {}): { readonly draw: Draw; readonly operations: Operations } {
  const pages = new Pages(), asker = given(context, asking), box = derived(() => asker.now.value?.box ?? null), screens = () => context.use(screenService), subjects = subjectsOf(context, screens);
  const offer = (key: string, text: Words, label: Words, onPress: () => Promise<void>) => { toast(screens().here, { key, text, action: { label, onPress }, lasting: true, arrives: true }); return { shown: "offered" } as const; };
  return {
    draw(screen, stay) { mount(screens().host, screen, stay, surface => pageOf({ context, screens: screens(), subjects, box, parts, pages }, surface)); },
    operations: {
      async openChat({ chat = null, turn = null }, { by }) {
        const show = async (): Promise<void> => { pages.lead({ chat, turn }); await screens().open(chatView); };
        if (by.agent) return offer("alphaino.open", words.wantsShow, words.show, show);
        await show();
        return { shown: "here" };
      },
      async openNew({ path, about, words: text }, { by }) {
        const stay = screens().stay(context.signal), handles = about ?? await subjects.here(stay, path);
        const show = async (): Promise<void> => {
          const had = stay.get(nexts, nextOf(NEW)), mine = draftOf(stay.me, NEW).join(), isBegun = !!had?.files.length || [...stay.all(drafts)].some(({ parts, preview }) => parts.join() === mine && preview.trim());
          const kept = isBegun ? had?.about ?? [] : [];
          await saveNext(stay, { chat: NEW, about: [...kept, ...handles.filter(one => !kept.some(other => isSame(one, other)))], files: had?.files ?? [], model: had?.model ?? null, thinking: had?.thinking ?? null });
          pages.lead({ chat: NEW, ...text && { words: text } });
          await screens().open(chatView);
        };
        if (by.agent) return offer("alphaino.open-new", words.wantsAsk, words.look, show);
        await show();
        return { shown: "here" };
      },
    },
  };
}
