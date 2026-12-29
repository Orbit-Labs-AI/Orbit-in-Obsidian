import { vectorMakers, type Answer, type FindInput, type LeftOut, type searchStatus, type VectorMaker } from "../../contracts/search.ts";
import { digest, Refusal, type Context, type Eye, type Of, type Words } from "../../kernel/index.ts";
import type { FromIndex, ToIndex, Wanted } from "../../shared/search/types.ts";
import { readQuestion } from "../../shared/search/words.ts";
import { Chosen, Remembered, type Choice } from "./chosen.ts";

type Pages = AsyncGenerator<Answer, Answer>;
type Update = Extract<ToIndex, { do: "meaning" | "lacking" | "vectors" }>;
type Made = Pick<Extract<ToIndex, { do: "vectors" }>, "made" | "refused">;
interface Index {
  meaning(message: Extract<ToIndex, { do: "meaning" }>): void;
  tell(message: Update): void;
  /** Whether this note or item may still be found, with the text that the index read. */
  isCurrent(of: Wanted["of"]): boolean;
  changed(): void;
}

const LONGEST = 1_200, AT_ONCE = 64, CHARACTERS = 48_000, PATIENCE = 120_000, QUESTION = 15_000, PAUSE = 400;
const again = "search:meaning:again", FIRST_WAIT = 30_000, LAST_WAIT = 1_800_000;
/** Such an answer may be about one of the texts alone; if it comes for every text, the model is unsuitable. */
const ofOneText = new Set(["refused", "too-large", "broken"]);
const passing = new Set(["unreachable", "offline", "net-off", "service", "rate-limit", "stream-cut", "stopped"]);
const unkept: Readonly<Record<Extract<FromIndex, { is: "unkept" }>["why"], (name: string, server: string) => Words>> = {
  disk: () => ({ zh: "这台设备保存不了向量，所以没有继续生成。", en: "This device can't keep the vectors, so Orbit doesn't make any more." }),
  unlike: (name, server) => ({
    zh: `“${server}”现在用另一个模型回应 ${name} 的请求，新旧向量不能一起比较。先改为不用模型，再重新选择，就会全部重新生成。`,
    en: `“${server}” now answers with another model under the name ${name}, and its vectors can't be compared with the earlier ones. Choose no model and then this one again to make them all anew.`,
  }),
};
const nothing: Made = { made: [], refused: [] };

export class Meaning {
  readonly #context: Context;
  readonly #index: Index;
  readonly #chosen: Chosen<VectorMaker>;
  readonly #isMobile: boolean;
  readonly #questions = new Remembered<Int8Array>(50);
  #on: Choice<VectorMaker> | undefined;
  #turn = 0;
  #works = false;
  #failures = 0;
  #waits: Words | null = null;

  constructor(context: Context, index: Index, isMobile: boolean) {
    this.#context = context;
    this.#index = index;
    this.#isMobile = isMobile;
    this.#chosen = new Chosen(context, "vectors", vectorMakers, (now, isCleared) => this.#switch(now, isCleared));
  }

  begin() { if (!this.#isMobile) this.#chosen.begin(); }

  status(notes: { readonly ready: number; readonly all: number }): Of<typeof searchStatus.output>["meaning"] {
    return this.#on ? { model: this.#on.terms.name, here: this.#on.terms.here, ...notes, waits: this.#waits } : null;
  }

  #switch(now: Choice<VectorMaker> | undefined, forget: boolean) {
    this.#on = now;
    this.#turn++;
    this.#works = false;
    this.#failures = 0;
    this.#waits = null;
    this.#context.work.forget(again);
    this.#questions.clear();
    const { device, me, workspace } = this.#context;
    this.#index.meaning({
      do: "meaning", home: digest(JSON.stringify([device, me, workspace.name])),
      by: now ? { fingerprint: now.code.fingerprint(now.terms), most: Math.min(LONGEST, now.terms.window) } : null, ...(!now && forget && { forget }),
    });
    this.more();
    this.#index.changed();
  }

  /** Asks the index for the next texts without a vector; also after its worker has begun anew. */
  more() { if (this.#on && !this.#waits) this.#index.tell({ do: "lacking", most: AT_ONCE, characters: CHARACTERS }); }

  hear(message: Extract<FromIndex, { is: "passages" | "unkept" }>) {
    const on = this.#on;
    if (!on) return;
    if (message.is === "unkept") return this.#stop(unkept[message.why](on.terms.name, on.terms.providerName));
    const turn = ++this.#turn, { work } = this.#context, began = this.#context.now();
    void this.#make(on, message.passages).then(made => {
      if (turn !== this.#turn || this.#context.signal.aborted) return;
      this.#failures = 0;
      if (!made.made.length && made.refused.length > 1) this.#works = false;
      this.#index.tell({ do: "vectors", ...made });
      // As long a rest as the work took, so that the computer stays free for whoever sits at it.
      work.after(Math.min(3_000, this.#context.now() - began), again, () => this.more());
    }, (error: unknown) => {
      if (turn !== this.#turn || this.#context.signal.aborted) return;
      this.#index.tell({ do: "vectors", ...nothing });
      if (error instanceof Refusal && error.code === "local-unavailable") this.#stop(error.says);
      else this.#fail(on, error instanceof Refusal ? error.code : "broken");
    });
  }

  #stop(says: Words) {
    this.#turn++;
    this.#waits = says;
    this.#index.changed();
  }
  #fail({ terms: { name, providerName } }: Choice<VectorMaker>, why: string) {
    if (ofOneText.has(why) || why === "gone") {
      return this.#stop({ zh: `“${providerName}”的 ${name} 不能用来按意思查找，请换一个模型。`, en: `${name} of “${providerName}” can't be used to find by meaning. Choose another model.` });
    }
    if (!passing.has(why)) {
      return this.#stop({ zh: `“${providerName}”没有接受请求，请检查它的地址和密钥。`, en: `“${providerName}” turned the request away. Check its address and key.` });
    }
    this.#stop({ zh: `“${providerName}”现在没有回应，稍后会自动再试。`, en: `“${providerName}” doesn't answer now. Orbit tries again later by itself.` });
    this.#context.work.after(Math.min(LAST_WAIT, FIRST_WAIT * 2 ** this.#failures++), again, () => this.#resume());
  }
  #resume() {
    if (!this.#on) return;
    this.#waits = null;
    this.more();
  }

  /** What may no longer be found by now is left out; if something goes while the request waits, nothing of it leaves. */
  async #make(on: Choice<VectorMaker>, wanted: readonly Wanted[]): Promise<Made> {
    const texts = wanted.filter(({ of }) => this.#index.isCurrent(of));
    if (!texts.length || this.#on !== on) return nothing;
    try {
      const vectors = await this.#chosen.within(PATIENCE, on, this.#context.signal, (code, asking) => code.make(texts.map(({ words }) => words), "passages", asking), () => texts.every(({ of }) => this.#index.isCurrent(of)));
      this.#works = true;
      return { made: texts.map(({ digest }, at) => [digest, vectors[at]!] as const), refused: [] };
    } catch (error) {
      const why = error instanceof Refusal ? error.code : "";
      if (why === "changed") return nothing;
      if (!ofOneText.has(why) || texts.length === 1 && !this.#works) throw error;
      if (texts.length === 1) return { made: [], refused: [texts[0]!.digest] };
      const half = texts.length >> 1, first = await this.#make(on, texts.slice(0, half)), second = await this.#make(on, texts.slice(half));
      return { made: [...first.made, ...second.made], refused: [...first.refused, ...second.refused] };
    }
  }

  /** The vector of a question, why there is none, or null where nobody asked for finding by meaning. */
  async #sense(words: string, { meaning }: FindInput, eye: Eye, signal: AbortSignal): Promise<Int8Array | LeftOut | null> {
    if (this.#isMobile) return meaning ? "meaning-on-computer" : null;
    await this.#chosen.settled;
    const on = this.#chosen.for(eye);
    if (!on) return meaning ? "meaning-off" : null;
    const known = this.#questions.get(words);
    if (known) return known;
    if (!eye.by.agent) await this.#chosen.pause(PAUSE, signal);
    if (signal.aborted) return null;
    try {
      const [vector] = await this.#chosen.within(QUESTION, on, signal, (code, asking) => code.make([words], "question", asking));
      if (signal.aborted || this.#chosen.for(eye) !== on) return null;
      if (this.#waits && this.#works) this.#resume();
      return this.#questions.set(words, vector!);
    } catch (error) {
      if (signal.aborted || this.#chosen.for(eye) !== on) return null;
      if (error instanceof Refusal && error.code === "local-unavailable" && !this.#waits) {
        this.#waits = error.says;
        this.#index.changed();
      }
      return "meaning-silent";
    }
  }

  /** First what is found by words, then the same once more with what means the same. */
  async *find(input: FindInput, eye: Eye, run: (sense?: Int8Array) => Pages): Pages {
    const words = input.meaning === false ? "" : readQuestion(input.words, input.matchCase ?? false).free;
    if (!words) return yield* run();
    this.begin();
    const known = this.#chosen.for(eye) && this.#questions.get(words);
    if (known) return yield* run(known);
    const stop = new AbortController(), sense = this.#sense(words, input, eye, AbortSignal.any([eye.signal, stop.signal]));
    try {
      const pages = run();
      let step = await pages.next();
      for (; !step.done; step = await pages.next()) yield step.value;
      const isThere = await Promise.race([sense.then(() => true), Promise.resolve().then(() => false as const)]);
      if (!isThere) yield { ...step.value, complete: false };
      const found = await sense;
      if (found === null) return step.value;
      if (typeof found === "string") return { ...step.value, left: [...step.value.left, { why: found, what: null, count: null }] };
      const whole = run(found);
      let last = await whole.next();
      while (!last.done) last = await whole.next();
      return last.value;
    } finally { stop.abort(); }
  }
}
