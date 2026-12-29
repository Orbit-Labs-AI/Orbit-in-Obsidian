import {
  answerAskBack, askBack, askBacks, cancelAskBack, cannot,
  type AskBackInput, type AskBackRow, type RunKey,
} from "../../contracts/agent.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import { digest, Refusal, type Context, type Key, type Of, type Tx } from "../../kernel/index.ts";

export interface LiveAskBack {
  readonly request: RequestKey;
  readonly run: RunKey;
  readonly signal: AbortSignal;
  rests(is: boolean): void;
}

export class AskBackManager {
  readonly #context: Context;
  readonly #live = new Map<RequestKey, Key<"ask-back">>();
  readonly #creating = new Set<Key<"ask-back">>();
  readonly #cancelling = new Set<Key<"ask-back">>();
  #seq = 0;

  constructor(context: Context) {
    this.#context = context;
  }

  get operations() {
    return {
      askBack: (tx: Tx, input: Of<typeof askBack.input>): void => {
        if (!this.#creating.has(input.askBack)) throw cannot("over");
        for (const existing of tx.all(askBacks)) {
          if (existing.request === input.request && existing.state === "waiting") {
            throw new Refusal("already-asking", askBack.refuses["already-asking"]);
          }
        }
        tx.create(askBacks, {
          request: input.request,
          run: input.run,
          question: input.question,
          defaultAnswer: input.defaultAnswer,
          options: [...input.options],
          state: "waiting",
        }, { key: input.askBack });
      },
      answerAskBack: (tx: Tx, { askBack: id, answer }: Of<typeof answerAskBack.input>): void => {
        if (tx.by.agent || tx.by.person !== this.#context.me) {
          throw new Refusal("not-trusted", answerAskBack.refuses["not-trusted"]);
        }
        const row = tx.get(askBacks, id);
        if (!row || row.state !== "waiting") throw cannot("over");
        const chosen = answer !== undefined && answer.trim().length > 0 ? answer.trim() : row.defaultAnswer;
        tx.change(askBacks, id, { state: "answered", answer: chosen });
      },
      cancelAskBack: (tx: Tx, { askBack: id }: Of<typeof cancelAskBack.input>): void => {
        if (!this.#cancelling.has(id)) throw cannot("over");
        const row = tx.get(askBacks, id);
        if (!row || row.state !== "waiting") return;
        tx.change(askBacks, id, { state: "cancelled" });
      },
    };
  }

  async ask(live: LiveAskBack, input: AskBackInput): Promise<{ readonly answer: string }> {
    const question = input.question.trim();
    const defaultAnswer = input.defaultAnswer.trim();
    if (!question || !defaultAnswer) {
      throw new Refusal("invalid", { zh: "追问内容和默认回答不能为空", en: "Both the question and its default answer are required" });
    }
    if (this.#live.has(live.request)) {
      throw new Refusal("already-asking", askBack.refuses["already-asking"]);
    }
    if (live.signal.aborted || this.#context.signal.aborted) throw cannot("over");

    const options = (input.options ?? []).map(item => item.trim()).filter(Boolean).slice(0, 10);
    const key = `ask-back:${digest(JSON.stringify([live.request, live.run, ++this.#seq, question]))}` as Key<"ask-back">;
    this.#live.set(live.request, key);
    live.rests(true);
    let created = false;
    try {
      this.#creating.add(key);
      try {
        await this.#context.work.run({ lane: "now", from: this.#context.own, signal: live.signal }, async caller => {
          await caller.call(askBack, { askBack: key, request: live.request, run: live.run, question, defaultAnswer, options });
        });
        created = true;
      } finally {
        this.#creating.delete(key);
      }

      const done = Promise.withResolvers<AskBackRow | null>();
      const check = (row: AskBackRow | undefined) => {
        if (!row) return;
        if (row.state === "answered" || row.state === "cancelled") done.resolve(row);
      };
      const off = this.#context.live(askBacks, { where: row => row.askBack === key }, rows => check(rows[0]));
      const link = AbortSignal.any([live.signal, this.#context.signal]);
      link.onabort = () => done.resolve(null);
      try {
        check(this.#context.get(askBacks, key));
        const settled = await done.promise;
        if (!settled || settled.state !== "answered") {
          await this.#cancel(key);
          throw cannot("over");
        }
        return { answer: settled.answer ?? settled.defaultAnswer };
      } finally {
        off();
        link.onabort = null;
      }
    } catch (error) {
      if (created) await this.#cancel(key);
      throw error;
    } finally {
      if (this.#live.get(live.request) === key) this.#live.delete(live.request);
      live.rests(false);
    }
  }

  async #cancel(key: Key<"ask-back">): Promise<void> {
    if (this.#context.signal.aborted) return;
    const row = this.#context.get(askBacks, key);
    if (!row || row.state !== "waiting") return;
    this.#cancelling.add(key);
    try {
      await this.#context.work.run({ lane: "now", from: this.#context.own }, async caller => {
        await caller.call(cancelAskBack, { askBack: key });
      });
    } catch {
      return;
    } finally {
      this.#cancelling.delete(key);
    }
  }
}
