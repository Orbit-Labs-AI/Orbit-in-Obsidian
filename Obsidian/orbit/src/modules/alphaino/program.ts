import { BUILT_IN, cannot, type Driver, type Handoff, type RunKey, type Terms, type Why } from "../../contracts/agent.ts";
import { answerLength, instructions, sendQuestion } from "../../contracts/alphaino.ts";
import { answering, type Answering, type Draft } from "../../contracts/answer.ts";
import { packer, type Packer } from "../../contracts/context.ts";
import { modelDoor, type ModelAnswer, type ModelDoor } from "../../contracts/door.ts";
import type { Ask, NewRequest } from "../../contracts/mention.ts";
import { workers } from "../../contracts/services.ts";
import { Refusal, type Context, type Item, type Key, type Of, type Point, type Speaker } from "../../kernel/index.ts";
import { askingIn, isConfirmed, questionFor, withQuestion, type Reading } from "./question.ts";
import { talk, whyOf, type Ended, type Errand, type Talk } from "./talk.ts";

const MOST_READ = 60_000;
const PATIENCE = 5_000;
const NOT_THERE = { zh: "所问的内容已修改或找不到，没有发给 Agent", en: "What the question is about has changed or can’t be found; nothing was sent to the agent" };
const OTHER_WORDS = { zh: "评论的文字与这个问题不一致，没有发给 Agent", en: "The comment doesn’t have the words of this question; nothing was sent to the agent" };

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

const mayBoth = (me: Speaker, { request, run, as }: Handoff): boolean => [me, as].every(one => one.may(sendQuestion, { request, run }).yes);

export class Program implements Driver {
  readonly #context: Context;
  readonly #door: Only<ModelDoor>;
  readonly #answers: Only<Answering>;
  readonly #packer: Only<Packer>;
  readonly #starts = new Map<RunKey, () => Promise<unknown>>();
  /** The lines that stood in the discussions when the terms of this ask were looked at. */
  readonly #there = new WeakMap<Ask, ReadonlySet<Key>>();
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

  async terms({ ask }: NewRequest, as: Speaker): Promise<Terms> {
    const { wish } = ask, door = await this.#door(), may = as.may(sendQuestion);
    if (!may.yes) throw cannot("rule", may.says);
    try {
      const { model, level, account, destination, seal } = await door.terms({ model: wish.model ?? undefined, level: wish.thinking ?? undefined }, as.signal);
      const there = new Set<Key>(), reading = await this.#read(as, ask, line => !!there.add(line)), isPosted = !askingIn(ask) || reading.said !== null;
      if (isPosted && !isConfirmed(ask, reading)) throw cannot("unavailable", reading.said === null ? NOT_THERE : OTHER_WORDS);
      this.#there.set(ask, there);
      return { model, thinking: level, account, destination, seal };
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      throw cannot(error.code === "too-long" ? "too-long" : whyOf(error.code) === "limit" ? "limit" : "unavailable", error.says);
    }
  }

  async run(handoff: Handoff): Promise<Why | null> {
    const { ask, as, signal } = handoff, there = this.#there.get(ask), newer = new Set<Key>();
    const read = (): Promise<Reading> => { newer.clear(); return this.#read(as, ask, line => there?.has(line) || !newer.add(line)); };
    await this.#last;
    signal.throwIfAborted();
    const answers = await this.#answers();
    let draft = undefined as Draft | undefined;
    const ended = await this.#ask(handoff, async me => {
      const reading = await read();
      if (!isConfirmed(ask, reading)) return { why: "changed" };
      if (!mayBoth(me, handoff)) return { why: "rule" };
      if (draft) draft.read(reading.packet); else draft = answers.begin(handoff, reading.packet);
      return { text: questionFor(ask, reading.packet, { length: this.#context.setting(answerLength), instructions: this.#context.setting(instructions) }) };
    }, whole => draft?.say(whole));
    if ("why" in ended) return ended.why;
    if (!draft) return "no-answer";
    draft.say(ended.text);
    await read().catch((error: unknown) => { if (!signal.aborted) this.#report(error); });
    handoff.unread(newer.size);
    return draft.finish();
  }

  async sendQuestion({ run }: Of<typeof sendQuestion.input>): Promise<void> {
    const start = this.#starts.get(run);
    if (!start) throw cannot("over");
    this.#starts.delete(run);
    await start();
  }

  async #read(as: Speaker, ask: Ask, takes: (line: Key) => boolean): Promise<Reading> {
    const asking = askingIn(ask);
    let said: string | null = null;
    const packet = await (await this.#packer()).pack(as, ask, MOST_READ, ({ key, text }) => {
      if (key !== asking) return takes(key);
      said = text.slice(text.indexOf("\n") + 1);
      return true;
    });
    return { packet, said };
  }

  /** `question` is asked anew for each request that is about to leave, and what it gives leaves at once. */
  async #ask(handoff: Handoff, question: (me: Speaker) => Promise<Ended>, say: (whole: string) => void): Promise<Ended> {
    const { request, run, terms: { seal, model, thinking }, ask: { digest: revision }, signal } = handoff, { work } = this.#context;
    let now: Talk | undefined, leaving = "";
    const door = await this.#door();
    const answer = await door.open({ request, seal, signal, model, level: thinking ?? undefined, reply: message => now?.reply(message) }).catch((error: unknown) => {
      if (error instanceof Refusal && !signal.aborted) return whyOf(error.code);
      throw error;
    });
    if (typeof answer === "string") return { why: answer };
    const send = async (event: Extract<Taken, { kind: "send" }>): Promise<void> => {
      leaving = event.exchangeId;
      const next = await work.run({ lane: "now", signal }, async me => {
        const asked = await question(me);
        return "why" in asked ? asked.why : withQuestion(event, run, asked.text);
      }).catch((error: unknown): Why => {
        if (!(error instanceof Refusal)) this.#report(error);
        return error instanceof Refusal ? "changed" : "unavailable";
      });
      if (typeof next === "string") now?.stop(next); else if (leaving === event.exchangeId) answer.take(next);
    };
    const take = (event: Taken): void => {
      if (event.kind === "send") return void send(event);
      if (event.kind === "abort") leaving = "";
      answer.take(event);
    };
    const stopped = AbortSignal.any([signal]);
    stopped.onabort = () => now?.stop();
    try {
      signal.throwIfAborted();
      this.#starts.set(run, () => {
        now = this.#talk({ call: { callId: run, revision, model, text: run, route: answer.route, answerOnly: true }, take, say });
        return now.begun;
      });
      const begins = await work.run({ lane: "now", signal }, async me => mayBoth(me, handoff) && !!await me.call(sendQuestion, { request, run }, { key: run, signal }));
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
