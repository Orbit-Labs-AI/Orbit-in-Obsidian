import { whyNot } from "../../contracts/agent.ts";
import { chats, inChat, isTeamTurn, turns, type TurnKey } from "../../contracts/alphaino.ts";
import { comments, threads } from "../../contracts/comment.ts";
import type { ComposerOptions } from "../../contracts/editor.ts";
import {
  aboutOf, addressKey, asks, canonical, namesOf, noWish, recipients, sendings, type Ask, type Asker, type AskingBox, type AskingField,
  type Handle, type Known, type Recipient, type TermsShown, type Unfinished,
} from "../../contracts/mention.ts";
import { messages, type MessageKey } from "../../contracts/message-records.ts";
import { Refusal, type Gesture, type Key, type Look, type Name, type Stay } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { askByMessage, underTurn, type ChatCalls } from "./chat-calls.ts";
import { sendingOf, sourceOf } from "./sendings.ts";
import type { TermsScope } from "./strip.ts";
import { ActionRow, Button, Native, asWritten, h, mount, sentence, state, type Host, type Life } from "../../ui/index.ts";

const words = {
  request: ["给 Agent 的请求", "Request to an agent"],
  checking: ["正在确认 Agent 有没有收到请求。", "Checking whether the agent has the request."],
  unasked: ["评论已发表，还没有请求 {agents}。", "Your comment is posted. {agents}: not asked yet."],
  unaskedWhy: ["评论已发表，还没有请求 {agents}：{reason}。", "Your comment is posted. {agents}: not asked yet. {reason}."],
  messageUnasked: ["消息已发布，还没有请求 {agents}。", "Your message is posted. {agents}: not asked yet."],
  messageUnaskedWhy: ["消息已发布，还没有请求 {agents}：{reason}。", "Your message is posted. {agents}: not asked yet. {reason}."],
  saved: ["问题已保存，还没有请求 {agents}。", "Your question is saved. {agents}: not asked yet."],
  savedWhy: ["问题已保存，还没有请求 {agents}：{reason}。", "Your question is saved. {agents}: not asked yet. {reason}."],
  askNow: ["现在请求", "Ask now"],
  discard: ["放弃", "Discard"],
} as const;

const reason = (error: unknown): Name => {
  if (error instanceof Refusal) return error.says;
  const text = error instanceof Error ? error.message : String(error);
  return { zh: text, en: text };
};
const original = (item: Key): Handle => ({ on: { to: "item", item }, seen: null, words: null, why: "here" });
const local = (to: Recipient, me: string): boolean => !to.wish?.at && to.agent.person === me;
const norm = (to: Recipient | null): Recipient | null => to && { agent: { person: to.agent.person, agent: to.agent.agent }, wish: to.wish ?? noWish };
const stateOf = (el: Element | null): string | undefined => (el as HTMLElement | null)?.dataset?.state;
const isComposerBusy = (el: HTMLElement): boolean => {
  const own = stateOf(el) ?? stateOf(el.querySelector(".orbit-composer"));
  return own === "sending" || own === "asking";
};

export function turnStanding(look: Look, source: TurnKey): Known | "hidden" {
  const row = look.get(turns, source);
  if (!row) {
    const fate = look.fate(turns, source);
    return fate === "unknown" ? "never" : fate === "on-its-way" ? "unsure" : "hidden";
  }
  if (row.after || !row.chat) return "hidden";
  const chat = look.get(chats, row.chat);
  if (chat && inChat(row, chat) && (chat.$.private || chat.member === look.by.person)) return "here";
  return look.fate(chats, row.chat) === "on-its-way" ? "unsure" : "hidden";
}

interface Pressed { readonly press: Gesture | undefined; readonly terms: TermsShown; readonly choice?: string; readonly shownOwn?: string | null }
interface Field {
  readonly asker: Pick<Asker, "send">;
  fileOf(path: string): Promise<Key<"file">>;
  press(): Pressed;
  now(): number;
  readonly signal: AbortSignal;
}

export const sendFrom = (stay: Stay, field: AskingField, via: Field): ComposerOptions["send"] => async (text, { key, picks, lapsed }) => {
  const { press, terms, choice, shownOwn } = via.press(), { asker } = via;
  const draft = new AbortController(), signal = AbortSignal.any([stay.signal, draft.signal]);
  const closing = AbortSignal.any([via.signal]);
  const release = () => { closing.onabort = null; };
  if (closing.aborted) draft.abort();
  else closing.onabort = () => draft.abort();
  try {
    const at = new Date(via.now()).toISOString(), source = field.source(key);
    const otherwise = norm(field.otherwise());
    const explicit = recipients(picks, parse(text), null, lapsed);
    const extra = (field.also?.() ?? []).map(one => norm(one)!);
    const merged = (() => {
      if (!extra.length) return explicit.to;
      const byKey = new Map<string, Recipient>();
      for (const one of extra) byKey.set(addressKey({ to: "agent", ...one.agent }), one);
      for (const one of explicit.to) byKey.set(addressKey({ to: "agent", ...one.agent }), one);
      return [...byKey.values()];
    })();
    const usedOtherwise = !merged.length && !explicit.dropped.length && otherwise !== null;
    if (usedOtherwise && ((choice !== undefined && choice !== canonical(otherwise)) || (shownOwn !== undefined && shownOwn !== canonical(otherwise)))) {
      return { failed: stay.say(whyNot("terms")) };
    }
    const { to, dropped } = usedOtherwise ? { to: [otherwise], dropped: [] } : { to: merged, dropped: explicit.dropped };
    const turn = source.startsWith("turn:") ? source as TurnKey : null;
    if (turn && !press) return { failed: stay.say(whyNot("ask-first")) };
    const byMessage = turn && !to.every(who => local(who, stay.me)) ? turn : null;
    if (byMessage && (!field.byMessage || isTeamTurn(byMessage) || !explicit.to.length || !to.every(who => who.wish?.at && who.agent.person !== stay.me))) {
      return { failed: stay.say(whyNot("not-shared")) };
    }
    const names = byMessage ? [] : await namesOf(picks, via.fileOf);
    const about = aboutOf([original(source), ...byMessage ? [] : field.about()], names);
    let written: Promise<unknown> | undefined;
    const leave = () => {
      release();
      return written ??= field.write({ words: text, names, source, about: about.slice(1) }, key);
    };
    if (source.startsWith("comment:") && stay.get(comments, source as Key<"comment">)) await leave();
    if (source.startsWith("message:") && stay.get(messages, source as MessageKey)) await leave();
    const out = byMessage
      ? await askByMessage(stay, asker, byMessage, { words: text, to, dropped, signal, press, terms, at }, leave)
      : await asker.send({ key, asker: stay.me, words: text, names, to, dropped, about, answer: "reply", source, at, signal, press, terms, leave });
    if ("stopped" in out && out.stopped !== "sent") return { failed: stay.say(whyNot(out.stopped, out)) };
    await leave();
    return { done: true, made: source };
  } catch (error) { return { failed: stay.say(reason(error)) }; }
  finally { release(); }
};

interface Around {
  readonly host: Host;
  readonly chat?: ChatCalls;
  readonly line: AskingBox["line"];
  readonly lines: NonNullable<AskingBox["lines"]>;
  readonly scope: TermsScope;
  fileOf(path: string): Promise<Key<"file">>;
  pressed(event: Event): Gesture | undefined;
  now(): number;
}

export interface FieldBox extends AskingBox { look(): void }

const nameIn = ({ words: text, names, to }: Ask): string => {
  const at = names.find(({ target }) => target.to === "agent" && target.person === to.person && target.agent === to.agent);
  return at ? text.slice(at.from, at.to).replace(/^\[?@\{?|\}$|\]\(.*$/g, "") : to.agent;
};

export function createBox(stay: Stay, asker: Asker, { host, chat, line, lines, scope, fileOf, pressed, now }: Around): FieldBox {
  const left = state<readonly Unfinished[]>([]), trouble = state<{ readonly key: string; readonly why: Name } | null>(null);
  const activeFields = new Set<HTMLElement>(), retrying = new Set<TurnKey>();
  let turn = 0, watching = 0;
  const look = (): void => {
    if (!watching || stay.signal.aborted) return;
    const next = ++turn;
    void asker.unfinished().then(found => {
      if (turn === next && !stay.signal.aborted) left.value = found;
    }, error => { if (turn === next) trouble.value = { key: "", why: reason(error) }; });
  };
  let end: (() => void) | undefined;
  function watch(): () => void {
    let stopComments: (() => void) | undefined, stopThreads: (() => void) | undefined;
    let stopMessages: (() => void) | undefined;
    let stopTurns: (() => void) | undefined, stopChats: (() => void) | undefined;
    const clear = () => { stopComments?.(); stopThreads?.(); stopMessages?.(); stopTurns?.(); stopChats?.(); };
    const stop = stay.live(sendings, {}, rows => {
      clear();
      const sources = new Set(rows.map(sourceOf));
      if ([...sources].some(key => key?.startsWith("comment:"))) {
        stopComments = stay.live(comments, { where: row => sources.has(row.comment) }, rows => {
          stopThreads?.();
          const ids = new Set(rows.map(row => row.thread));
          stopThreads = ids.size ? stay.live(threads, { where: row => ids.has(row.thread) }, look) : undefined;
          look();
        });
      }
      if ([...sources].some(key => key?.startsWith("message:"))) {
        stopMessages = stay.live(messages, { where: row => sources.has(row.message) }, look);
      }
      if ([...sources].some(key => key?.startsWith("turn:"))) {
        stopTurns = stay.live(turns, { where: row => sources.has(row.turn) }, rows => {
          stopChats?.();
          const ids = new Set(rows.map(row => row.chat));
          stopChats = ids.size ? stay.live(chats, { where: row => ids.has(row.chat) }, look) : undefined;
          look();
        });
      }
      look();
    });
    return () => { stop(); clear(); turn++; left.value = []; };
  }

  const act = async (key: string, work: () => Promise<unknown>): Promise<void> => {
    trouble.value = null;
    try { await work(); }
    catch (error) { trouble.value = { key, why: reason(error) }; }
  };
  return {
    look, line, lines,
    send(element, life, field) {
      const close = new AbortController();
      activeFields.add(element);
      let last: Pressed | undefined, inFlight = 0;
      const keep = (event: Event) => {
        if (field.busy?.() || inFlight > 0 || isComposerBusy(element)) return;
        if (event.type === "click" || (event as KeyboardEvent).key === "Enter") {
          const scoped = scope.termsFor(element, activeFields);
          last = {
            press: pressed(event),
            terms: scoped.terms,
            choice: canonical(norm(field.otherwise())),
            shownOwn: canonical(scoped.own),
          };
        }
      };
      life.own(host.life.on(element, "click", keep, { capture: true }));
      life.own(host.life.on(element, "keydown", keep, { capture: true }));
      life.own(() => {
        activeFields.delete(element);
        close.abort();
      });
      const run = sendFrom(stay, field, { asker, fileOf, now, signal: close.signal, press() {
        const captured = last;
        last = undefined;
        return captured ?? { press: undefined, terms: new Map() };
      } });
      return async (text, sending) => {
        inFlight += 1;
        try { return await run(text, sending); }
        finally { inFlight -= 1; }
      };
    },
    async again(source, to, event, along = []) {
      const press = pressed(event), scoped = scope.termsAt(event, activeFields);
      if (!press) return whyNot("ask-first");
      if (!local(to, stay.me)) return whyNot("not-shared");
      if (!source.startsWith("turn:")) return whyNot("changed");
      const normTo = norm(to)!;
      if (!scoped.own || canonical(scoped.own) !== canonical(normTo)) return whyNot("terms");
      const turn = source as TurnKey;
      if (retrying.has(turn)) return whyNot("leaving");
      retrying.add(turn);
      try {
        const question = stay.get(turns, turn);
        if (!question || turnStanding(stay, turn) !== "here") return whyNot("changed");
        const { text, revision } = await stay.text(turns, turn, "words");
        if (question.$.revision !== revision || turnStanding(stay, turn) !== "here") return whyNot("changed");
        const about = aboutOf([original(turn), ...question.about, ...along], question.names);
        const wanted = asks({ key: "check", asker: stay.me, words: text, names: question.names, to: [normTo], about, answer: "reply" })[0]!.digest;
        const prior = [...stay.all(sendings)].map(sendingOf)
          .filter(row => row.key.startsWith("again:") && sourceOf(row) === turn && row.asks[0]?.asker === stay.me);
        const currentTime = now();
        const reusable = prior.find(row => row.asks.length === 1 && row.asks[0].digest === wanted && Date.parse(row.until) > currentTime);
        for (const old of prior) {
          if (old === reusable) continue;
          const stopped = await asker.discard(old.key);
          if (stopped) return whyNot(stopped.stopped, stopped);
        }
        const out = reusable
          ? await asker.again(reusable.key, scoped.terms, stay.signal, press)
          : await asker.send({
              key: `again:${crypto.randomUUID()}`, asker: stay.me, words: text, names: question.names, to: [normTo], dropped: [],
              about, answer: "reply", source: null, at: new Date(currentTime).toISOString(), signal: stay.signal, press, terms: scoped.terms,
              leave: async () => undefined,
            });
        if ("stopped" in out) return whyNot(out.stopped, out);
        if (out.asked.length) return null;
        const why = out.open[0];
        return whyNot(why?.why ?? "unavailable", why);
      } catch (error) { return reason(error); }
      finally { retrying.delete(turn); }
    },
    under(source, place, answer) {
      const call = chat && source.startsWith("turn:") && !isTeamTurn(source as TurnKey)
        ? underTurn(stay, asker, source as TurnKey, answer, chat, { now, pressed }) : undefined;
      if (!watching++) end = watch();
      const box = mount(host, place, () => {
        const one = left.value.find(({ sending }) => sourceOf(sending) === source || call && sourceOf(sending) === call.source);
        if (!one) return call?.draw() ?? null;
        const { sending: { key }, open, why } = one;
        const said = trouble.value && (trouble.value.key === key || trouble.value.key === "") ? trouble.value.why : why && whyNot("stopped" in why ? why.stopped : why.why, why);
        if (!open.length) return h(ActionRow, { key, label: words.request }, sentence(words.checking, {}, "side"));
        const agents = asWritten(open.map(nameIn).join(", ")), comment = source.startsWith("comment:"), message = source.startsWith("message:") || one.sending.source?.startsWith("message:");
        const plain = comment ? words.unasked : message ? words.messageUnasked : words.saved;
        const withWhy = comment ? words.unaskedWhy : message ? words.messageUnaskedWhy : words.savedWhy;
        return [h(ActionRow, { key, label: words.request },
          said ? sentence(withWhy, { agents, reason: [said.zh.replace(/。$/, ""), said.en.replace(/\.$/, "")] }, "side")
            : sentence(plain, { agents }, "side"),
          h(Button, { label: words.askNow, onPress: ({ event }) => act(key, () => asker.again(key, scope.termsUnder(place), stay.signal, pressed(event))) }),
          h(Button, { label: words.discard, onPress: () => act(key, () => asker.discard(key)) })),
        h(Native, { key: open.map(({ request }) => request).join(" "), mount: (place: HTMLElement, own: Life) => {
          own.own(asker.line(open, place));
          own.frame(() => {
            const body = place.closest<HTMLElement>(".orbit-dialog[data-short] .orbit-dialog-inside") ?? place.closest<HTMLElement>(".orbit-dialog-body");
            const foot = place.closest(".orbit-thread")?.querySelector<HTMLElement>(".orbit-thread-foot");
            if (!body || !foot) return;
            const line = place.getBoundingClientRect(), edge = foot.getBoundingClientRect().top;
            if (line.bottom > edge && line.top < body.getBoundingClientRect().bottom) body.scrollTop += line.bottom - edge;
          });
        } })];
      });
      return () => { call?.stop(); box.end(); if (!--watching) end?.(); };
    },
  };
}
