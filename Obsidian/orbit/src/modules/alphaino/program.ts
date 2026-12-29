import { BUILT_IN, cannot, type Driver, type Handoff, type RunKey, type Terms, type Why } from "../../contracts/agent.ts";
import { sendQuestion } from "../../contracts/alphaino.ts";
import { answering, type Answering } from "../../contracts/answer.ts";
import { packer, type ContextPacket, type Packer } from "../../contracts/context.ts";
import { modelDoor, type ModelAnswer, type ModelDoor } from "../../contracts/door.ts";
import type { Ask, NewRequest } from "../../contracts/mention.ts";
import { workers } from "../../contracts/services.ts";
import { Refusal, type Context, type Item, type Of, type Point, type Speaker } from "../../kernel/index.ts";
import { partsOf, placeOf, questionFor, stillStands, versionOf } from "./question.ts";
import { talk, whyOf, type Ended, type Errand, type Talk } from "./talk.ts";

const MOST_READ = 60_000;
const PATIENCE = 5_000;
const NO_PASSAGE = { zh: "找不到提问的那段原文，没有发出任何内容", en: "The passage of the question can’t be found; nothing was sent" };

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
      const packet = await this.#read(as, ask);
      if (ask.answer !== "reply" && !placeOf(packet)) throw cannot("unavailable", NO_PASSAGE);
      return { model, thinking: level, account, destination, seal, source: versionOf(partsOf(ask, packet)) };
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      throw cannot(error.code === "too-long" ? "too-long" : whyOf(error.code) === "limit" ? "limit" : "unavailable", error.says);
    }
  }

  async run(handoff: Handoff): Promise<Why | null> {
    const { ask, terms, as, signal } = handoff;
    await this.#last;
    signal.throwIfAborted();
    const packet = await this.#read(as, ask), parts = partsOf(ask, packet);
    if (versionOf(parts) !== terms.source) return "changed";
    const draft = (await this.#answers()).begin(handoff);
    const mayGo = async (me: Speaker): Promise<Why | null> => {
      if (!stillStands(parts, partsOf(ask, await this.#read(as, ask)))) return "changed";
      return mayBoth(me, handoff) ? null : "rule";
    };
    const ended = await this.#ask(handoff, questionFor(ask, packet), whole => draft.say(whole), mayGo);
    if ("why" in ended) return ended.why;
    draft.say(ended.text);
    return draft.finish();
  }

  async sendQuestion({ run }: Of<typeof sendQuestion.input>): Promise<void> {
    const start = this.#starts.get(run);
    if (!start) throw cannot("over");
    this.#starts.delete(run);
    await start();
  }

  async #read(as: Speaker, ask: Ask): Promise<ContextPacket> { return (await this.#packer()).pack(as, ask, MOST_READ); }

  async #ask(handoff: Handoff, text: string, say: (whole: string) => void, mayGo: (me: Speaker) => Promise<Why | null>): Promise<Ended> {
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
      const why = await work.run({ lane: "now", signal }, mayGo).catch((error: unknown): Why => {
        if (!(error instanceof Refusal)) this.#report(error);
        return error instanceof Refusal ? "changed" : "unavailable";
      });
      if (why) now?.stop(why); else if (leaving === event.exchangeId && !signal.aborted) answer.take(event);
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
        now = this.#talk({ call: { callId: run, revision, model, text, route: answer.route, answerOnly: true }, take, say });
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
