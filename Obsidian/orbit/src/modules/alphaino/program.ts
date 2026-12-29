import { BUILT_IN, cannot, requests, type Driver, type Handoff, type RunKey, type Terms, type Why } from "../../contracts/agent.ts";
import { answerLength, instructions, isTeamTurn, sendQuestion, type Source } from "../../contracts/alphaino.ts";
import { answering, type Answering, type Draft } from "../../contracts/answer.ts";
import { packer, type Packer, type Reader } from "../../contracts/context.ts";
import { modelDoor, type ModelAnswer, type ModelDoor } from "../../contracts/door.ts";
import type { Ask, NewRequest } from "../../contracts/mention.ts";
import { workers } from "../../contracts/services.ts";
import { Refusal, type Context, type Item, type Key, type Of, type Point, type Speaker } from "../../kernel/index.ts";
import { keepSources } from "./chats.ts";
import { cite, unmarked } from "./cite.ts";
import { history, turnIn } from "./history.ts";
import { pictures, type Attached } from "./pictures.ts";
import { askingIn, isConfirmed, readQuestion, sentOf, sharedAtPublication } from "../../shared/agent/question.ts";
import { questionFor, withQuestion, type Reading } from "./question.ts";
import { talk, whyOf, type Ended, type Errand, type Talk } from "./talk.ts";

const MOST_READ = 60_000;
/** Bytes by which the question may still grow, while the door waits, through what somebody types beside it. */
const ROOM = 4_000;
const PATIENCE = 5_000;
const NOT_THERE = { zh: "所问的内容已修改或找不到，没有发给 Agent", en: "What the question is about has changed or can’t be found; nothing was sent to the agent" };
const OTHER_WORDS = { zh: "评论的文字与这个问题不一致，没有发给 Agent", en: "The comment doesn’t have the words of this question; nothing was sent to the agent" };

/** `leaves`: asked at once before the text goes out, whether it may go as it is. */
interface Question { readonly text: string; readonly leaves: () => boolean }
type Taken = Parameters<ModelAnswer["take"]>[0];
type Only<T> = () => Promise<T>;
function only<T>(context: Context, point: Point<Record<never, never>, T>): Promise<Only<T>> {
  return new Promise(ready => {
    let all: readonly Item<Record<never, never>, T>[] = [];
    context.items(point, now => {
      all = now;
      ready(async () => {
        const [one, more] = all;
        if (!one || more) throw cannot("unavailable");
        return one.load();
      });
    });
  });
}

export class Program implements Driver {
  readonly #context: Context;
  readonly #door: Only<ModelDoor>;
  readonly #answers: Only<Answering>;
  readonly #packer: Only<Packer>;
  readonly #starts = new Map<RunKey, { by: Speaker["by"]; request: Handoff["request"]; begin(): Promise<unknown> }>();
  /** The lines that stood in the discussions when the terms of this ask were looked at. */
  readonly #confirmed = new WeakMap<Ask, string>();
  readonly #there = new WeakMap<Terms, ReadonlySet<Key>>();
  #last: Promise<void> = Promise.resolve();

  private constructor(context: Context, door: Only<ModelDoor>, answers: Only<Answering>, packer: Only<Packer>) {
    this.#context = context;
    this.#door = door;
    this.#answers = answers;
    this.#packer = packer;
  }
  static async open(context: Context): Promise<Program> {
    return new Program(context, ...await Promise.all([only(context, modelDoor), only(context, answering), only(context, packer)]));
  }

  async terms({ ask }: NewRequest, as: Reader): Promise<Terms> {
    const { wish } = ask, door = await this.#door(), may = as.may(sendQuestion);
    if (!may.yes) throw cannot("rule", may.says);
    try {
      const { model, level, account, destination, seal } = await door.terms({ model: wish.model ?? undefined, level: wish.thinking ?? undefined }, as.signal);
      const there = new Set<Key>(), reading = await this.#read(as, ask, () => { there.clear(); return line => !!there.add(line); }), isPosted = !askingIn(ask) || reading.said !== null;
      if (isPosted && !isConfirmed(ask, reading)) throw cannot("unavailable", reading.said === null ? NOT_THERE : OTHER_WORDS);
      if (reading.chat) this.#confirmed.set(ask, this.#stamp(reading));
      const terms = { model, thinking: level, account, destination, seal };
      this.#there.set(terms, there);
      return terms;
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      throw cannot(error.code === "too-long" ? "too-long" : whyOf(error.code) === "limit" ? "limit" : "unavailable", error.says);
    }
  }

  async run(handoff: Handoff): Promise<Why | null> {
    const { ask, as, signal } = handoff, there = this.#there.get(handoff.terms), newer = new Set<Key>();
    const read = (): Promise<Reading> => this.#read(as, ask, () => { newer.clear(); return line => there?.has(line) || !newer.add(line); });
    await this.#last;
    signal.throwIfAborted();
    const answers = await this.#answers();
    const remote = !!this.#context.get(requests, handoff.request)?.from;
    let shared = remote || this.#context.workspace.kind === "team" ? new Set<string>() : undefined;
    const turn = turnIn(ask), current = turn && await history(this.#context, as, ask, turn);
    if (turn && !current) return "changed";
    const attached = await pictures(this.#context, handoff.run, current?.files ?? []);
    let draft: Draft | undefined, sources: Source[] = [], earlier = 0, left = 0;
    const ended = await this.#ask(handoff, attached, async me => {
      const reading = await read();
      if (!isConfirmed(ask, reading)) return { why: "changed" };
      if (!this.#may(me, handoff)) return { why: "rule" };
      const { packet, chat } = reading;
      if (turn && (!chat || this.#stamp(reading) !== this.#confirmed.get(ask))) return { why: "changed" };
      const sent = sentOf(packet, chat);
      const reader = remote || chat?.shared ? undefined : this.#context.look(as.speaker ?? as);
      const personal = reader && !reader.sharedAnswer && reader.readPrivate() ? this.#context.setting(instructions) : "";
      return {
        text: questionFor(ask, packet, { length: this.#context.setting(answerLength), instructions: personal }, chat),
        leaves: () => {
          if (!this.#may(me, handoff) || !reading.isCurrent()) return false;
          if (!remote && sent.hasPrivate) shared = undefined;
          if (shared) for (const source of sent.sources) shared.add(source.address);
          sources = sent.sources.map(({ address, title, revision, private: hidden }, i) => ({ n: i + 1, title, address, revision, private: hidden, cited: false }));
          left = packet.omitted.length + packet.sources.length - sources.length;
          earlier = chat?.earlier ?? 0;
          if (draft) draft.read(sent); else draft = answers.begin(handoff, sent);
          return true;
        },
      };
    }, whole => draft?.say(whole.includes("⟦") ? unmarked(whole) : whole));
    if ("why" in ended) return ended.why;
    if (!draft) return "no-answer";
    const { words, cited } = cite(ended.text, sources);
    draft.say(words);
    const used = new Set(cited);
    await this.#context.work.run({ lane: "now", signal }, me => keepSources(me, {
      request: handoff.request, earlier, left, sources: sources.map(one => ({ ...one, cited: used.has(one.n) })),
    }));
    const latest = await read().catch((error: unknown) => { if (!signal.aborted) this.#report(error); });
    handoff.unread(newer.size);
    return draft.finish(shared && sharedAtPublication(ask, shared, latest));
  }

  async sendQuestion({ run, request }: Of<typeof sendQuestion.input>, by: Speaker["by"]): Promise<void> {
    const start = this.#starts.get(run);
    if (!start || start.by !== by || start.request !== request) throw cannot("over");
    this.#starts.delete(run);
    await start.begin();
  }

  /** Whether the person and his agent may both send it at this moment, and nobody has stopped it. */
  #may(me: Speaker, { request, run, as }: Handoff): boolean {
    const active = this.#context.get(requests, request);
    if (active?.state !== "working") return false;
    const solo = this.#context.workspace.kind === "solo" && !active.from;
    return me.may(sendQuestion, { request, run }).yes && as.may(sendQuestion, { request, run }, solo ? "permission" : undefined).yes;
  }

  #stamp({ packet, chat }: Reading): string {
    return JSON.stringify([chat?.files, chat?.prefix, packet.sources.map(s => [s.address, s.revision, s.private])]);
  }

  async #read(as: Reader, ask: Ask, takes: () => (line: Key) => boolean): Promise<Reading> {
    const turn = turnIn(ask), chat = turn && await history(this.#context, as, ask, turn);
    if (turn && isTeamTurn(turn)) {
      if (ask.words.length > MOST_READ) throw cannot("too-long");
      const packet = { request: ask.request, words: ask.words, limit: MOST_READ, used: ask.words.length, sources: [], omitted: [], hasPrivate: false };
      return { packet, said: chat ? ask.words : null, chat, isCurrent: () => !!chat?.current() };
    }
    const reading = await readQuestion(await this.#packer(), as, ask, MOST_READ, takes), { packet } = reading;
    if (!chat) return reading;
    const omitted = packet.omitted.filter(one => one.address !== turn && one.address !== chat.from);
    if (packet.sources.some(one => one.changed) || omitted.some(one => ["changed", "gone", "not-allowed", "not-here"].includes(one.why))) throw cannot("unavailable", NOT_THERE);
    return { packet: { ...packet, omitted }, said: ask.words, chat, isCurrent: phase => chat.current() && reading.isCurrent(phase) };
  }

  /** `question` is asked for the size of a request, and once more when the door has nothing left to wait for. */
  async #ask(handoff: Handoff, attached: readonly Attached[], question: (me: Speaker) => Promise<Question | { readonly why: Why }>, say: (whole: string) => void): Promise<Ended> {
    const { request, run, terms: { seal, model, thinking }, ask: { digest: revision }, signal } = handoff, { work } = this.#context;
    let now: Talk | undefined, leaving = "";
    const door = await this.#door();
    const answer = await door.open({ request, seal, signal, model, pictures: attached.length, level: thinking ?? undefined, reply: message => now?.reply(message) }).catch((error: unknown) => {
      if (error instanceof Refusal && !signal.aborted) return whyOf(error.code);
      throw error;
    });
    if (typeof answer === "string") return { why: answer };
    const send = async (event: Extract<Taken, { kind: "send" }>): Promise<void> => {
      leaving = event.exchangeId;
      const compose = () => work.run({ lane: "now", signal }, question).catch((error: unknown) => {
        if (!(error instanceof Refusal)) this.#report(error);
        return { why: error instanceof Refusal ? "changed" : "unavailable" } as const;
      });
      const first = await compose();
      if ("why" in first) return now?.stop(first.why);
      if (leaving !== event.exchangeId) return;
      answer.take({ ...event, bytes: withQuestion(event, run, first.text, attached).bytes + ROOM }, async () => {
        const next = await compose();
        if ("why" in next) { now?.stop(next.why); throw cannot("over"); }
        return () => next.leaves() ? withQuestion(event, run, next.text, attached).body : null;
      });
    };
    const take = (event: Taken): void => {
      if (event.kind === "send") return void send(event).catch(error => {
        now?.stop("unavailable");
        if (!signal.aborted) this.#report(error);
      });
      if (event.kind === "abort") leaving = "";
      answer.take(event);
    };
    const stopped = AbortSignal.any([signal]);
    stopped.onabort = () => now?.stop();
    try {
      signal.throwIfAborted();
      const begins = await work.run({ lane: "now", signal }, async me => {
        if (!this.#may(me, handoff)) return false;
        this.#starts.set(run, { by: me.by, request, begin: () => {
          now = this.#talk({ call: { callId: run, revision, model, text: run, route: answer.route, answerOnly: true, pictures: attached.map(({ name, mimeType }) => ({ name, mimeType })) }, take, say });
          return now.begun;
        } });
        await me.call(sendQuestion, { request, run }, { key: run, signal });
        return true;
      });
      return begins ? await now!.ended : { why: "rule" };
    } finally {
      this.#starts.delete(run);
      answer.close().catch(error => this.#report(error));
    }
  }

  #talk(errand: Omit<Errand, "open">): Talk {
    const { device, workspace, work } = this.#context, over = new AbortController();
    const channel = this.#context.use(workers).start("alphaino", over.signal);
    const now = talk(channel, { ...errand, open: { kind: "open", vaultId: JSON.stringify([device, workspace.name]), agentId: BUILT_IN } });
    this.#last = now.ended.then(() => {
      work.after(PATIENCE, "close", () => over.abort());
      return now.closed;
    }).catch(error => this.#report(error)).finally(() => { work.forget("close"); over.abort(); });
    return now;
  }
  #report(error: unknown): void { if (!this.#context.signal.aborted) this.#context.work.once("failed", "now", () => { throw error; }); }
}
