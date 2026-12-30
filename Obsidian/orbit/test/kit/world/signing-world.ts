import { TooLate } from "../timing.ts";
import { World } from "./world.ts";
import { keysOf, newKeys, type KeyPair } from "./platform/keys.ts";

const DEADLINE = 10_000;

export class SigningWorld extends World {
  readonly #pairs = new Map<string, KeyPair>();
  #idle: PromiseWithResolvers<number | undefined> | undefined;

  static async withPeople(seed: number, people: string[]) {
    const world = new SigningWorld(seed);
    for (const person of people) world.#pairs.set(person, await newKeys());
    return world;
  }

  keys(person: string) {
    return keysOf(this.#pairs.get(person)!, (key, act) => {
      const author = this.#pairs.get(act.by.person);
      return author?.id === key ? author : undefined;
    });
  }

  vouches(key: string, person: string) { return this.#pairs.get(person)?.id === key; }

  #wake(until?: number) {
    this.#idle?.resolve(until);
    this.#idle = undefined;
  }

  override later(ms: number, run: () => void) {
    const cancel = super.later(ms, run);
    this.#wake();
    return cancel;
  }

  async #advance() {
    const due = this.soonest, delay = due - this.now;
    // Run nearby disk and frame callbacks, but don't fast-forward a startup alarm past a real signature.
    if (delay <= 10) return this.run(this.now + 10);
    const alarm = delay < DEADLINE ? setTimeout(() => this.#wake(due), delay) : undefined;
    const until = await (this.#idle ??= Promise.withResolvers<number | undefined>()).promise;
    clearTimeout(alarm);
    if (until === this.soonest) await this.run(until);
  }

  override async finish<T>(work: PromiseLike<T>): Promise<T> {
    const deadline = Promise.withResolvers<never>();
    const timer = setTimeout(() => deadline.reject(new TooLate("a signed change did not settle in " + DEADLINE + " ms")), DEADLINE);
    const result = Promise.race([work, deadline.promise]);
    let done = false;
    const end = () => { done = true; this.#wake(); };
    void result.then(end, end);
    try {
      while (!done) await this.#advance();
      return result;
    } finally { clearTimeout(timer); }
  }
}
