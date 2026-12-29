import { World } from "./world.ts";
import { keysOf, newKeys, type KeyPair } from "./platform/keys.ts";

export class SigningWorld extends World {
  readonly #pairs = new Map<string, KeyPair>();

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

  override async finish<T>(work: PromiseLike<T>): Promise<T> {
    let done = false;
    const end = () => { done = true; };
    void work.then(end, end);
    for (let turn = 0; turn < 1000; turn++) {
      await this.run(this.now + 10);
      if (done) return work;
    }
    throw new Error("a signed change did not settle");
  }
}
