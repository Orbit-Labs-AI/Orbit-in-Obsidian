import { TooLate } from "../timing.ts";
import { World } from "./world.ts";
import { keysOf, newKeys, type KeyPair } from "./platform/keys.ts";

export class SigningWorld extends World {
  readonly #pairs = new Map<string, KeyPair>();
  #idle: PromiseWithResolvers<void> | undefined;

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

  #wake() {
    this.#idle?.resolve();
    this.#idle = undefined;
  }

  override later(ms: number, run: () => void) {
    const cancel = super.later(ms, run);
    this.#wake();
    return cancel;
  }

  override async finish<T>(work: PromiseLike<T>): Promise<T> {
    const deadline = Promise.withResolvers<never>();
    const timer = setTimeout(() => deadline.reject(new TooLate("a signed change did not settle in 10 seconds")), 10_000);
    const result = Promise.race([work, deadline.promise]);
    let done = false;
    const end = () => { done = true; this.#wake(); };
    void result.then(end, end);
    try {
      while (!done) {
        if (this.waiting) await this.run(this.now + 10);
        else await (this.#idle ??= Promise.withResolvers<void>()).promise;
      }
      return result;
    } finally { clearTimeout(timer); }
  }
}
