import { rankers, type Answer, type FindInput, type Found, type Ranker } from "../../contracts/search.ts";
import { digest, type Context, type Eye } from "../../kernel/index.ts";
import { readQuestion } from "../../shared/search/words.ts";
import { Chosen, Remembered } from "./chosen.ts";

type Pages = AsyncGenerator<Answer, Answer>;
/** The order comes within three seconds after the finds are shown, or not at all. */
const BEST = 20, PAUSE = 400, PATIENCE = 3_000 - PAUSE;

const spoken = ({ title, places }: Found) => [title, ...places.slice(0, 3).map(({ under, excerpt }) => [under.join(" › "), excerpt].filter(Boolean).join("\n"))].join("\n");

/** Has the best finds read once more by a model and puts them in its order. It never adds or hides one, and what is shown already stays until the answer is there. */
export class Ranking {
  readonly #chosen: Chosen<Ranker>;
  readonly #known = new Remembered<readonly number[]>(20);
  readonly #isMobile: boolean;

  constructor(context: Context, isMobile: boolean) {
    this.#chosen = new Chosen(context, "ranking", rankers);
    this.#isMobile = isMobile;
  }

  /** `isCurrent` is asked when the finds are about to leave: whether every one of them may still be found. */
  async *find(input: FindInput, eye: Eye, pages: Pages, isCurrent: (answer: Answer) => boolean): Pages {
    let step = await pages.next();
    for (; !step.done; step = await pages.next()) yield step.value;
    const answer = step.value, words = readQuestion(input.words, input.matchCase ?? false).free;
    if (this.#isMobile || !words || answer.found.length < 2 || input.after || input.private || input.reverse || (input.order ?? "fit") !== "fit") return answer;
    this.#chosen.begin();
    await this.#chosen.settled;
    const on = this.#chosen.for(eye), best = answer.found.slice(0, BEST), finds = best.map(spoken);
    if (!on) return answer;
    const key = digest(JSON.stringify([on.terms.model, on.terms.destination, words, finds]));
    let scores = this.#known.get(key);
    if (!scores) {
      yield { ...answer, complete: false };
      if (!eye.by.agent) await this.#chosen.pause(PAUSE, eye.signal);
      if (eye.signal.aborted) return answer;
      try {
        scores = await this.#chosen.within(PATIENCE, on, eye.signal, (code, asking) => code.rank(words, finds, asking), () => isCurrent(answer));
        this.#known.set(key, scores);
      } catch { return { ...answer, left: [...answer.left, { why: "order-silent", what: null, count: null }] }; }
    }
    const said = scores, order = best.map((_, at) => at).sort((a, b) => said[b]! - said[a]! || a - b);
    return { ...answer, found: [...order.map(at => best[at]!), ...answer.found.slice(BEST)] };
  }
}
