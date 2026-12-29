import { deepStrictEqual, rejects, strictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import { attempts, keepAttempt, settleAttempt, type Account } from "../../../src/contracts/forge-act.ts";
import { contract, implement, operation, shape, text, whole, type Module } from "../../../src/kernel/index.ts";
import { answered, doings, keyOf, once, refuse, type Act, type Line, type Reply } from "../../../src/modules/forge/once.ts";
import { Device, World } from "../../kit/world/world.ts";

test("a preflight read with no reply is offline, not an uncertain write; a refusal keeps its reason", () => {
  throws(() => answered({ is: "unsure" }), { code: "offline" });
  throws(() => answered({ is: "refused", why: "limited", until: 500 }), { code: "limited" });
  strictEqual(answered({ is: "done", data: 7 }), 7);
});

const name = { zh: "说一句", en: "Say it" }, account: Account = { host: "github.test", login: "ada", connection: 1 };
const say = operation({
  id: "forge.say", feature: "forge.outbox", name, what: name, agent: "never", does: "reach", resumes: true, says: () => "say it",
  input: shape({ account: shape({ host: text(200), login: text(100), connection: whole(1, 9) }), text: text(100) }), output: shape({ id: whole(1, 100) }),
});

/** GitHub as a list of words. `next` says what happens to the request that comes. */
class Wall {
  readonly said: string[] = [];
  next: "answers" | "does it and is silent" | "never gets it" | "hangs after doing it" | "refuses" = "answers";
  connected = 1;
  finds = true;
  post(words: string): Promise<Reply<{ id: number }>> {
    const how = this.next;
    this.next = "answers";
    if (how === "refuses") return Promise.resolve({ is: "refused", why: "denied" });
    if (how !== "never gets it") this.said.push(words);
    if (how === "hangs after doing it") return new Promise(() => {});
    return Promise.resolve(how === "answers" ? { is: "done", data: { id: this.said.length } } : { is: "unsure" });
  }
}
const act = (wall: Wall): Act<{ account: Account; text: string }, { id: number }, { after: number }> => ({
  async look({ text }, _, before) {
    if (!before) return { go: { after: wall.said.length } };
    if (!wall.finds) throw refuse("unsure");
    const at = wall.said.indexOf(text, before.after);
    return at < 0 ? { go: before } : { done: { id: at + 1 } };
  },
  send: ({ text }) => wall.post(text),
});
const forge = (wall: Wall): Module => {
  const of = contract({ id: "forge", name, collections: [attempts], operations: { keepAttempt, say, settleAttempt } });
  const lineOf = async (as: Account) => { if (as.connection !== wall.connected) throw refuse("account"); return { account: as } as Line; };
  return { of, load: async () => ({ default: implement(of, () => ({ operations: { ...doings, say: once(lineOf, act(wall)) } })) }) };
};
async function desk(wall: Wall) {
  const world = new World(), mac = new Device(world, [forge(wall)], "ada");
  let orbit = await mac.open();
  const key = (text: string) => keyOf(say, [account, text]);
  const press = (text = "LGTM") => orbit.me.call(say, { account, text }, { key: key(text), press: orbit.press() });
  return {
    world, press, finish: (text?: string) => world.finish(press(text)), open: () => [...orbit.me.all(attempts)].length,
    became: async (text = "LGTM") => (await world.finish(orbit.me.became(say, key(text)))).is,
    async crash() { mac.cut("power"); orbit = await mac.open(); },
  };
}

test("an act whose answer was lost with the app is found again and not sent a second time", { tags: ["forge.outbox"] }, async () => {
  const wall = new Wall(), here = await desk(wall);
  wall.said.push("LGTM");
  wall.next = "hangs after doing it";
  void here.press().then(null, () => {});
  await here.world.run(here.world.now + 100);
  await here.crash();
  strictEqual(await here.became(), "uncertain", "a view can tell that something may be on its way");
  deepStrictEqual((await here.finish()).out, { id: 2 }, "its own words, not the same ones from before");
  deepStrictEqual(wall.said, ["LGTM", "LGTM"]);
  strictEqual(here.open(), 0);
  strictEqual(await here.became(), "done");
});

test("after a silence it looks at once: done is done, and what isn't there may be sent by the next press", { tags: ["forge.outbox"] }, async () => {
  const wall = new Wall(), here = await desk(wall);
  wall.next = "does it and is silent";
  deepStrictEqual((await here.finish()).out, { id: 1 });
  wall.next = "never gets it";
  await rejects(here.finish("Two words"), { code: "unsure" });
  strictEqual(here.open(), 1);
  deepStrictEqual((await here.finish("Two words")).out, { id: 2 });
  deepStrictEqual(wall.said, ["LGTM", "Two words"]);
});

test("as long as nobody can tell whether it is there, it is never sent again", { tags: ["forge.outbox"] }, async () => {
  const wall = new Wall(), here = await desk(wall);
  wall.finds = false;
  wall.next = "does it and is silent";
  await rejects(here.finish(), { code: "unsure" });
  await rejects(here.finish(), { code: "unsure" });
  strictEqual(wall.said.length, 1);
});

test("a refusal settles the act, another account sends nothing, and two clicks are one", { tags: ["forge.outbox", "forge.account-pinned"] }, async () => {
  const wall = new Wall(), here = await desk(wall);
  wall.next = "refuses";
  await rejects(here.finish(), { code: "denied" });
  strictEqual(here.open(), 0);
  wall.connected = 2;
  await rejects(here.finish(), { code: "account" });
  strictEqual(wall.said.length, 0);
  wall.connected = 1;
  const [first, second] = [here.press(), here.press()];
  deepStrictEqual([(await here.world.finish(first)).out, (await here.world.finish(second)).out], [{ id: 1 }, { id: 1 }]);
  strictEqual(wall.said.length, 1);
});
