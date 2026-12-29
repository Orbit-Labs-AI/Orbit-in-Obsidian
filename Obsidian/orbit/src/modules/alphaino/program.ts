import { BUILT_IN, cannot, requests, type Driver, type Handoff, type RunKey, type Terms, type Why } from "../../contracts/agent.ts";
import { answerLength, instructions, sendQuestion } from "../../contracts/alphaino.ts";
import { answering, type Answering, type Draft } from "../../contracts/answer.ts";
import { packer, type Reader } from "../../contracts/context.ts";
import { modelDoor, type ModelAnswer, type ModelDoor } from "../../contracts/door.ts";
import type { NewRequest } from "../../contracts/mention.ts";
import { workers } from "../../contracts/services.ts";
import { Refusal, type Context, type Item, type Of, type Point, type Speaker } from "../../kernel/index.ts";
import { isConfirmed, Readings, sentOf } from "../../shared/agent/question.ts";
import { questionFor, withQuestion } from "./question.ts";
import { talk, whyOf, type Ended, type Errand, type Talk } from "./talk.ts";

const MOST_READ = 60_000;
/** Bytes by which the question may still grow, while the door waits, through what somebody types beside it. */
const ROOM = 4_000;
const PATIENCE = 5_000;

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
  readonly #readings: Readings;
  readonly #starts = new Map<RunKey, () => Promise<unknown>>();
  #last: Promise<void> = Promise.resolve();

  private constructor(context: Context, door: Only<ModelDoor>, answers: Only<Answering>, readings: Readings) {
    this.#context = context;
    this.#door = door;
    this.#answers = answers;
    this.#readings = readings;
  }
  static async open(context: Context): Promise<Program> {
    const [door, answers, packers] = await Promise.all([only(context, modelDoor), only(context, answering), only(context, packer)]);
    return new Program(context, door, answers, new Readings(packers, MOST_READ));
  }

  async terms({ ask }: NewRequest, as: Reader): Promise<Terms> {
    const { wish } = ask, door = await this.#door(), may = as.may(sendQuestion);
    if (!may.yes) throw cannot("rule", may.says);
    try {
      const { model, level, account, destination, seal } = await door.terms({ model: wish.model ?? undefined, level: wish.thinking ?? undefined }, as.signal);
      const changed = await this.#readings.before(as, ask);
      if (changed) throw cannot("unavailable", changed);
      return { model, thinking: level, account, destination, seal };
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      throw cannot(error.code === "too-long" ? "too-long" : whyOf(error.code) === "limit" ? "limit" : "unavailable", error.says);
    }
  }

  async run(handoff: Handoff): Promise<Why | null> {
    const { ask, as, signal } = handoff, { newer, read } = this.#readings.during(as, ask);
    await this.#last;
    signal.throwIfAborted();
    const answers = await this.#answers();
    let draft = undefined as Draft | undefined;
    const ended = await this.#ask(handoff, async me => {
      const reading = await read();
      if (!isConfirmed(ask, reading)) return { why: "changed" };
      if (!this.#may(me, handoff)) return { why: "rule" };
      const { packet } = reading;
      return {
        text: questionFor(ask, packet, { length: this.#context.setting(answerLength), instructions: this.#context.setting(instructions) }),
        leaves: () => {
          if (!this.#may(me, handoff) || !reading.isCurrent()) return false;
          if (draft) draft.read(sentOf(packet)); else draft = answers.begin(handoff, sentOf(packet));
          return true;
        },
      };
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

  /** Whether the person and his agent may both send it at this moment, and nobody has stopped it. */
  #may(me: Speaker, { request, run, as }: Handoff): boolean {
    return this.#context.get(requests, request)?.state === "working" && [me, as].every(one => one.may(sendQuestion, { request, run }).yes);
  }

  /** `question` is asked for the size of a request, and once more when the door has nothing left to wait for. */
  async #ask(handoff: Handoff, question: (me: Speaker) => Promise<Question | { readonly why: Why }>, say: (whole: string) => void): Promise<Ended> {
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
      const compose = () => work.run({ lane: "now", signal }, question).catch((error: unknown) => {
        if (!(error instanceof Refusal)) this.#report(error);
        return { why: error instanceof Refusal ? "changed" : "unavailable" } as const;
      });
      const first = await compose();
      if ("why" in first) return now?.stop(first.why);
      if (leaving !== event.exchangeId) return;
      answer.take({ ...event, bytes: withQuestion(event, run, first.text).bytes + ROOM }, async () => {
        const next = await compose();
        if ("why" in next) { now?.stop(next.why); throw cannot("over"); }
        return () => next.leaves() ? withQuestion(event, run, next.text).body : null;
      });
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
      const begins = await work.run({ lane: "now", signal }, async me => this.#may(me, handoff) && !!await me.call(sendQuestion, { request, run }, { key: run, signal }));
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
