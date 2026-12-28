import assert from "node:assert/strict";
import { test } from "node:test";
import { asks, digestOf, type Ask, type CannotAsk, type Handle, type Instruction, type Known, type NewRequest, type Offer, type RequestKey, type Sending } from "../../../src/contracts/mention.ts";
import { Agreed, Asking, type Live, type Outcome, type Shown, type Stop } from "../../../src/modules/mention/ask.ts";
import { standing } from "../../../src/modules/mention/sendings.ts";
import type { Key } from "../../../src/kernel/index.ts";

const me = "gh-linche", NOW = "2026-12-29T00:00:00.000Z";
const to = (person: string) => ({ agent: { person, agent: "alphaino" }, wish: null });
const mine = to(me), bob = to("gh-bob"), yining = to("gh-yining");
const here: Handle = { on: { to: "place", place: "file:0123456789/p" }, seen: "v1", words: "The limit is 30 days.", why: "here" };
const exa: Handle = { on: { to: "tool", tool: "exa" }, seen: null, words: null, why: "chosen" };
const says = (over: Partial<Instruction> = {}): Instruction => ({ key: "k1", asker: me, words: "Is that right?", names: [], to: [bob], about: [here], answer: "reply", ...over });
const sourceOf = (key: string): Key => `comment:${key}`;

class Crash extends Error {}
class Device implements Live {
  disk = new Map<string, string>();
  sources = new Set<string>();
  requests = new Map<RequestKey, string>();
  stopped = new Set<RequestKey>();
  who: string | null = me;
  offers = new Map<string, Partial<Offer>>();
  cannot = new Map<string, CannotAsk>();
  refuses = new Map<string, "plan-changed" | CannotAsk>();
  hidden = new Set<string>();
  passage: string | null = here.words;
  watchers = new Set<() => void>();
  exa = "exa.ai";
  loading = { requests: false, sources: false };
  left = Infinity;
  dead = false;
  after = false;
  writes: string[] = [];
  asked: Shown[] = [];
  seals = 0;
  read = new Map<string, string>();
  answer: (shown: Shown, signal: AbortSignal) => boolean | Promise<boolean> = () => true;

  #write(what: string, write: () => void): void {
    if (this.dead) throw new Crash();
    if (this.left-- === 0) { this.dead = true; if (this.after) write(); throw new Crash(); }
    write();
    this.writes.push(what);
  }
  #offer({ to: { person } }: Ask): Offer { return { device: "mac-1", pays: person, stays: "device", starts: "at-once", change: "suggest", ...this.offers.get(person) }; }
  me() { return this.who; }
  async offer({ ask }: NewRequest) {
    const cannot = this.cannot.get(ask.to.person);
    if (cannot) return { cannot };
    const seal = `seal-${++this.seals}`, offer = this.#offer(ask);
    this.read.set(seal, JSON.stringify([ask, offer]));
    return { offer, seal };
  }
  async create(request: NewRequest, seal: string) {
    const { ask } = request, bytes = JSON.stringify(request), refused = this.refuses.get(ask.to.person);
    if (this.stopped.has(ask.request)) return "over" as const;
    if (refused) return refused;
    if (this.read.get(seal) !== JSON.stringify([ask, this.#offer(ask)])) return "plan-changed" as const;
    assert.ok([undefined, bytes].includes(this.requests.get(ask.request)), "one key, two contents");
    assert.equal(digestOf(ask), ask.digest);
    this.#write("request", () => this.requests.set(ask.request, bytes));
    return null;
  }
  known(request: RequestKey): Known { return this.loading.requests ? "unsure" : this.requests.has(request) || this.stopped.has(request) ? "here" : "never"; }
  async stop(request: RequestKey) { this.#write("stop", () => this.stopped.add(request)); }
  shares(ask: Ask) { return !this.hidden.has(ask.to.person); }
  outside(tool: string) { return tool === "exa" ? this.exa : null; }
  made(source: Key): Known { return this.loading.sources ? "unsure" : this.sources.has(source) ? "here" : "never"; }
  stands({ words }: Handle) { return words === null || words === this.passage; }
  watch(_: readonly Handle[], changed: () => void, signal: AbortSignal) { this.watchers.add(changed); signal.addEventListener("abort", () => this.watchers.delete(changed)); }
  edit(words: string) { this.passage = words; for (const changed of this.watchers) changed(); }
  async question(shown: Shown, signal: AbortSignal) { this.asked.push(shown); return this.answer(shown, signal); }
  sendings() { return [...this.disk.values()].map(line => JSON.parse(line) as Sending); }
  async store(sending: Sending) {
    assert.ok([undefined, JSON.stringify(sending)].includes(this.disk.get(sending.key)), "a stored sending was rewritten");
    this.#write("store", () => this.disk.set(sending.key, JSON.stringify(sending)));
  }
  async settle(key: string) {
    const had = this.disk.get(key);
    if (had) assert.ok(["finished", "draft"].includes(standing(JSON.parse(had) as Sending, this)), "an open sending was forgotten");
    this.#write("settle", () => this.disk.delete(key));
  }
  survived<T>(out: T): T { if (this.dead) throw new Crash(); return out; }
  commit(source: string) { this.#write("source", () => this.sources.add(source)); }
  restart() { this.left = Infinity; this.dead = false; this.watchers.clear(); return new Asking(this); }
}

const done = (out: Outcome | Stop | null): Outcome => { assert.ok(out && "asked" in out, JSON.stringify(out)); return out; };
const agreedTo = (out: Agreed | Stop): Agreed => { assert.ok(out instanceof Agreed, JSON.stringify(out)); return out; };
async function send(device: Device, from: Instruction, asking = new Asking(device), signal?: AbortSignal) {
  const source = sourceOf(from.key), agreed = await asking.send(from, source, NOW, signal);
  if ("stopped" in agreed && agreed.stopped !== "nobody") return agreed;
  device.commit(source);
  return agreed instanceof Agreed ? device.survived(await asking.dispatch(agreed)) : null;
}
async function askNow(device: Device, asking = new Asking(device), signal?: AbortSignal) {
  const [first] = await asking.unfinished();
  if (!first) return null;
  const agreed = await asking.again(first.sending.key, signal);
  return agreed instanceof Agreed ? device.survived(await asking.dispatch(agreed)) : agreed;
}
async function broken(from = says(), left = 2): Promise<Device> {
  const device = new Device();
  device.left = left;
  await assert.rejects(send(device, from), Crash);
  device.restart();
  device.writes = [];
  device.asked = [];
  return device;
}

test("my own agent starts at Send; anybody else's, or a tool outside Orbit, needs one yes for all of them", async () => {
  const device = new Device();
  assert.equal(done(await send(device, says({ to: [mine] }))).asked.length, 1);
  assert.equal(device.asked.length, 0);
  await send(device, says({ key: "k2", to: [bob, mine, yining] }));
  await send(device, says({ key: "k3", to: [mine], about: [here, exa] }));
  assert.deepEqual(device.asked.map(({ asks: all }) => all.length), [3, 1]);
  assert.deepEqual(device.asked[1]!.terms[0]!.tools, [{ tool: "exa", to: "exa.ai" }]);
  assert.deepEqual([device.requests.size, device.disk.size], [5, 0]);
});

test("nobody to ask, or neither words nor a passage: nothing is stored and the text may leave alone", async () => {
  const device = new Device(), asking = new Asking(device);
  for (const from of [says({ to: [] }), says({ words: " ", about: [{ ...here, words: null }] })]) assert.deepEqual(await asking.send(from, sourceOf("k1"), NOW), { stopped: "nobody" });
  assert.deepEqual(device.writes, []);
  assert.ok(await asking.send(says({ words: "", to: [mine] }), null, NOW) instanceof Agreed);
});

test("the question shows what the sealed dry run says, and the request carries the seal that was read", async () => {
  const device = new Device(), create = device.create.bind(device), used: string[] = [];
  device.offers.set("gh-bob", { stays: "workspace", pays: "gh-bob", starts: "after-his-yes" });
  device.create = (request, seal) => { used.push(seal); return create(request, seal); };
  await send(device, says());
  assert.deepEqual(device.asked[0]!.terms, [{ person: "gh-bob", agent: "alphaino", device: "mac-1", pays: "gh-bob", stays: "workspace", starts: "after-his-yes", change: "suggest", tools: [] }]);
  assert.deepEqual([used, device.asked.length], [["seal-1"], 1]);
});

test("what changes while the question is open is asked again with what holds now", async () => {
  for (const change of [{ stays: "workspace" }, { pays: me }, { change: "act" }, { starts: "after-his-yes" }, { device: null }] as Partial<Offer>[]) {
    const device = new Device();
    device.answer = () => { device.offers.set("gh-bob", change); return true; };
    await send(device, says());
    assert.equal(device.asked.length, 2, JSON.stringify(change));
    assert.notDeepEqual(device.asked[1]!.terms, device.asked[0]!.terms);
    assert.equal(device.requests.size, 1);
  }
});

test("a passage that changes cancels the open question, even if the window still says yes; the next Send shows the new words", async () => {
  const device = new Device(), asking = new Asking(device);
  let gone = false;
  device.answer = (_, signal) => { signal.addEventListener("abort", () => { gone = true; }); device.edit("The limit is 45 days."); return true; };
  assert.deepEqual(await send(device, says(), asking), { stopped: "changed" });
  assert.deepEqual([gone, device.writes, device.watchers.size], [true, [], 0]);
  device.answer = () => true;
  assert.deepEqual(await send(device, says(), asking), { stopped: "changed" });
  await send(device, says({ about: [{ ...here, seen: "v2", words: "The limit is 45 days." }] }), asking);
  assert.equal(device.asked.at(-1)!.asks[0]!.about[0].words, "The limit is 45 days.");
  assert.equal(device.requests.size, 1);
});

test("a question that nobody has answered goes away by itself when the passage changes", async () => {
  const device = new Device();
  device.answer = () => { queueMicrotask(() => device.edit("The limit is 45 days.")); return new Promise(() => {}); };
  assert.deepEqual(await send(device, says()), { stopped: "changed" });
  assert.deepEqual(device.writes, []);
});

test("another edit in the note leaves the question open", async () => {
  const device = new Device();
  device.answer = () => { device.edit(here.words!); return true; };
  done(await send(device, says()));
  assert.equal(device.asked.length, 1);
});

test("no, a closed window, a lost right, another person and an agent that can't be asked: nobody is asked and nothing is stored", async () => {
  const closed = new AbortController(), cases: [string, (device: Device) => void][] = [
    ["no", device => { device.answer = () => false; }],
    ["not-shared", device => { device.answer = () => { device.hidden.add("gh-bob"); return true; }; }],
    ["not-shared", device => { device.hidden.add("gh-bob"); }],
    ["off", device => { device.cannot.set("gh-bob", "off"); }],
    ["unavailable", device => { device.cannot.set("gh-bob", "unavailable"); }],
    ["other-person", device => { device.who = null; }],
    ["other-person", device => { device.answer = () => { device.who = "gh-bob"; return true; }; }],
    ["closed", device => { device.answer = () => { closed.abort(); return true; }; }],
  ];
  for (const [why, set] of cases) {
    const device = new Device();
    set(device);
    assert.equal((await send(device, says({ to: [mine, bob] }), undefined, closed.signal) as Stop).stopped, why);
    assert.deepEqual(device.writes, [], why);
  }
});

test("a window that is closed never waits for a dialog that doesn't answer", async () => {
  const device = new Device(), closed = new AbortController();
  device.answer = () => { queueMicrotask(() => closed.abort()); return new Promise(() => {}); };
  assert.deepEqual(await send(device, says(), undefined, closed.signal), { stopped: "closed" });
  assert.deepEqual(await send(device, says({ to: [mine] }), undefined, closed.signal), { stopped: "closed" });
  assert.deepEqual(device.writes, []);
});

test("closed while the first record is written: the words never left, so the record goes and the draft may change", async () => {
  const device = new Device(), closed = new AbortController(), store = device.store.bind(device), asking = new Asking(device);
  device.store = async sending => { await store(sending); closed.abort(); };
  assert.deepEqual(await send(device, says(), asking, closed.signal), { stopped: "closed" });
  assert.deepEqual([device.disk.size, device.writes], [0, ["store", "settle"]]);
  device.store = store;
  assert.equal(done(await send(device, says({ words: "Changed" }), asking)).asked.length, 1);
});

test("a yes is used once and can't be stored; the record doesn't say that there was one", async () => {
  const device = new Device(), asking = new Asking(device), agreed = agreedTo(await asking.send(says(), null, NOW));
  assert.deepEqual(Object.keys(device.sendings()[0]!).sort(), ["asks", "at", "key", "source", "until"]);
  await assert.rejects(async () => asking.dispatch(JSON.parse(JSON.stringify(agreed)) as Agreed));
  assert.equal(device.requests.size, 0);
  assert.equal((await asking.dispatch(agreed)).asked.length, 1);
  assert.deepEqual(await asking.dispatch(agreed), { asked: [], open: [] });
  device.refuses.set("gh-bob", "limit");
  const refused = agreedTo(await asking.send(says({ key: "k2" }), null, NOW));
  assert.deepEqual((await asking.dispatch(refused)).open.map(({ why }) => why), ["limit"]);
  device.refuses.clear();
  assert.deepEqual([await asking.dispatch(refused), device.requests.size], [{ asked: [], open: [] }, 1]);
});

test("between the yes and the way out each agent is looked at again, and a change for one leaves only that one unasked", async () => {
  for (const [why, change] of [["changed", (device: Device) => device.offers.set("gh-yining", { stays: "workspace" })], ["not-shared", (device: Device) => device.hidden.add("gh-yining")], ["other-person", (device: Device) => { device.who = "gh-yining"; }]] as const) {
    const device = new Device(), create = device.create.bind(device);
    device.create = async (request, seal) => { const out = await create(request, seal); change(device); return out; };
    const { asked, open } = done(await send(device, says({ to: [bob, yining] })));
    assert.deepEqual([asked.length, open.map(one => [one.ask.to.person, one.why]), device.disk.size], [1, [["gh-yining", why]], 1]);
  }
});

test("a tool that sends somewhere else than what was agreed to isn't used on the old yes", async () => {
  const device = new Device(), asking = new Asking(device), agreed = agreedTo(await asking.send(says({ to: [mine], about: [here, exa] }), null, NOW));
  device.exa = "elsewhere.example";
  assert.deepEqual([(await asking.dispatch(agreed)).open.map(({ why }) => why), device.requests.size], [["changed"], 0]);
  await askNow(device);
  assert.deepEqual([device.asked.map(({ terms }) => terms[0]!.tools[0]!.to), device.requests.size], [["exa.ai", "elsewhere.example"], 1]);
});

test("words that didn't leave take no request with them", async () => {
  const device = new Device(), asking = new Asking(device), agreed = agreedTo(await asking.send(says(), sourceOf("k1"), NOW));
  assert.deepEqual((await asking.dispatch(agreed)).open.map(({ why }) => why), ["not-sent"]);
  assert.equal(device.requests.size, 0);
});

test("once the words are committed, Ask now and a restored Send use the stored bytes, whatever the draft or the passage says now, and write nothing before the request", async () => {
  for (const how of ["again", "send"] as const) {
    const device = await broken(), kept = device.sendings()[0]!, asking = new Asking(device);
    device.edit("The limit is 45 days.");
    const changed = says({ words: "Something else", to: [mine, yining], about: [{ ...here, seen: "v2", words: "The limit is 45 days." }] });
    const agreed = agreedTo(how === "again" ? await asking.again("k1") : await asking.send(changed, sourceOf("k1"), "2027-01-01T00:00:00.000Z"));
    assert.deepEqual([device.asked.length, device.writes, agreed.sending], [1, [], kept]);
    await asking.dispatch(agreed);
    assert.deepEqual([[...device.requests.values()].map(line => JSON.parse(line)), device.writes], [[{ ask: kept.asks[0], until: kept.until }], ["request", "settle"]]);
  }
});

test("cancelling a retry neither rewrites nor forgets it: a no, or a window that is closed at any moment", async () => {
  for (const how of ["again", "send"] as const) for (const [why, set] of [
    ["no", (device: Device) => { device.answer = () => false; }],
    ["closed", (device: Device, closed: AbortController) => { device.answer = () => { closed.abort(); return true; }; }],
    ["closed", (device: Device, closed: AbortController) => { const offer = device.offer.bind(device); device.offer = request => { closed.abort(); return offer(request); }; }],
  ] as const) {
    const device = await broken(), before = device.disk.get("k1"), closed = new AbortController(), asking = new Asking(device);
    set(device, closed);
    const out = how === "again" ? await asking.again("k1", closed.signal) : await asking.send(says({ words: "Other" }), sourceOf("k1"), NOW, closed.signal);
    assert.deepEqual([out, device.disk.get("k1"), device.writes, device.requests.size], [{ stopped: why }, before, [], 0]);
    assert.equal((await asking.unfinished()).length, 1);
  }
});

test("a draft that is proven unsent is replaced by what stands in the box now", async () => {
  const device = await broken(says(), 1);
  assert.deepEqual([device.disk.size, device.sources.size], [1, 0]);
  await send(device, says({ words: "Better words", to: [yining] }));
  assert.deepEqual([...device.requests.values()].map(line => { const { ask } = JSON.parse(line) as NewRequest; return [ask.words, ask.to.person]; }), [["Better words", "gh-yining"]]);
});

test("a draft whose agent was taken out leaves no record behind that would offer him later", async () => {
  const device = await broken(says(), 1);
  assert.equal(await send(device, says({ to: [] })), null);
  assert.deepEqual([await new Asking(device).unfinished(), device.disk.size, device.sources.size], [[], 0, 1]);
});

test("while the comments or the requests are still loading, nothing is cleaned up, replaced or asked", async () => {
  for (const left of [1, 2]) for (const what of ["sources", "requests"] as const) {
    const device = await broken(says(), left), before = device.disk.get("k1"), asking = new Asking(device);
    device.loading[what] = true;
    assert.deepEqual((await asking.unfinished()).map(({ open }) => open), [[]]);
    assert.deepEqual(await asking.send(says({ words: "Other" }), sourceOf("k1"), NOW), { stopped: "unsure" });
    assert.deepEqual(await asking.again("k1"), { stopped: "unsure" });
    assert.deepEqual([device.disk.get("k1"), device.writes, device.asked], [before, [], []]);
    device.loading[what] = false;
    assert.equal((await asking.unfinished()).length, left - 1);
  }
});

test("while a sending is on its way in this window, looking for unfinished ones leaves its record alone", async () => {
  const device = new Device(), asking = new Asking(device), agreed = agreedTo(await asking.send(says(), sourceOf("k1"), NOW));
  assert.deepEqual([await asking.unfinished(), device.disk.size], [[], 1]);
  device.commit(sourceOf("k1"));
  assert.equal((await asking.dispatch(agreed)).asked.length, 1);
});

test("it ends after the record and before the words: the draft has them, and nothing is offered or left behind", async () => {
  const device = await broken(says(), 1);
  assert.deepEqual([await new Asking(device).unfinished(), device.disk.size, device.requests.size], [[], 0, 0]);
});

test("it ends between two agents: the second gets the same bytes under the same key, and the first isn't asked twice", async () => {
  const from = says({ to: [bob, yining] }), all = asks(from), device = await broken(from, 3);
  assert.deepEqual([...device.requests.keys()], [all[0]!.request]);
  assert.deepEqual((await new Asking(device).unfinished())[0]!.open, [all[1]]);
  await askNow(device);
  assert.deepEqual([[...device.requests.keys()], device.asked.length, device.asked[0]!.asks.length, device.disk.size], [all.map(({ request }) => request), 1, 1, 0]);
});

test("one agent that refuses or can't be asked any more doesn't hold back the others, now or in a retry", async () => {
  const device = new Device(), asking = new Asking(device);
  for (const person of ["gh-bob", "gh-yining"]) device.refuses.set(person, "limit");
  assert.deepEqual(done(await send(device, says({ to: [bob, mine, yining] }), asking)).open.map(({ why }) => why), ["limit", "limit"]);
  device.refuses.clear();
  device.cannot.set("gh-bob", "off");
  const { asked, open } = done(await askNow(device, asking));
  assert.deepEqual([asked.length, open.map(({ ask, why }) => [ask.to.person, why]), device.requests.size, device.disk.size], [1, [["gh-bob", "off"]], 2, 1]);
  assert.deepEqual(await askNow(device, asking), { stopped: "off", to: asks(says())[0]!.to });
});

test("when nobody can say what came of a request, it stays, the others are asked, and the error is handed on", async () => {
  const device = new Device(), create = device.create.bind(device), lost = new Error("connection lost");
  device.create = async (request, seal) => { const out = await create(request, seal); if (request.ask.to.person === "gh-bob") throw lost; return out; };
  const { asked, open } = done(await send(device, says({ to: [bob, yining] })));
  assert.deepEqual([asked.length, open.map(({ why, cause }) => [why, cause])], [1, [["unsure", lost]]]);
  assert.deepEqual([await new Asking(device).unfinished(), device.requests.size, device.disk.size], [[], 2, 0]);
});

test("words that already left without a record ask nobody a second time", async () => {
  const device = new Device(), asking = new Asking(device);
  await send(device, says(), asking);
  assert.deepEqual(await asking.send(says({ to: [bob, yining] }), sourceOf("k1"), NOW), { stopped: "sent" });
  assert.deepEqual([device.requests.size, device.asked.length], [1, 1]);
});

test("discarded it stays discarded, also when an old copy of the record comes back; somebody else can't discard it", async () => {
  const device = await broken(), asking = new Asking(device), kept = device.sendings()[0]!;
  device.who = "gh-bob";
  assert.deepEqual([await asking.unfinished(), await asking.discard("k1"), await asking.again("k1")], [[], { stopped: "other-person" }, { stopped: "other-person" }]);
  device.who = me;
  assert.equal(await asking.discard("k1"), null);
  assert.deepEqual([device.stopped.size, device.disk.size], [1, 0]);
  device.disk.set("k1", JSON.stringify(kept));
  assert.deepEqual([await askNow(device), device.requests.size, device.disk.size], [null, 0, 0]);
});

test("a discard that breaks off keeps the record", async () => {
  const device = await broken(says({ to: [bob, yining] }));
  device.left = 1;
  await assert.rejects(new Asking(device).discard("k1"), Crash);
  assert.equal((await device.restart().unfinished())[0]!.open.length, 1);
});

test("a yes in one pane after a discard in another asks nobody", async () => {
  const device = await broken(), asking = new Asking(device), agreed = agreedTo(await asking.again("k1"));
  await asking.discard("k1");
  assert.deepEqual([(await asking.dispatch(agreed)).asked, device.requests.size], [[], 0]);
});

test("another device of the same person has the comment and not the record: it shows nothing and asks nobody", async () => {
  const device = await broken(), other = new Device();
  other.sources = new Set(device.sources);
  assert.deepEqual([await askNow(other), other.requests.size], [null, 0]);
});

test("6,000 sendings that end at any write, before or after it: never without a yes of that act, never two contents, never a lost one", async () => {
  let seed = 7, breaks = 0, noes = 0, asked = 0;
  const chance = (part: number): boolean => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 < part; };
  for (let round = 0; round < 6_000; round++) {
    const device = new Device(), key = `k${round}`, to = [mine, bob, yining].filter(() => chance(0.7)), from = says({ key, to });
    let yes = false, committed: Ask[] | null = null, version = 0, now = from;
    device.answer = () => (yes = chance(0.8));
    const create = device.create.bind(device);
    device.create = (request, seal) => { assert.ok(yes || request.ask.to.person === me); return create(request, seal); };
    for (let tries = 0; tries < 12; tries++) {
      device.left = chance(0.6) ? Math.floor(seed / 2147483648 * 97) % 6 : Infinity;
      device.after = chance(0.5);
      yes = false;
      const had = device.requests.size, before = device.asked.length;
      if (!committed && chance(0.5)) now = says({ key, to, words: `Version ${++version}` });
      try {
        if (!committed || chance(0.3)) { const out = await send(device, now); if (out && "stopped" in out) noes++; }
        else { const asking = new Asking(device); await asking.unfinished(); assert.equal(device.requests.size, had); await askNow(device, asking); }
      } catch (error) { if (!(error instanceof Crash)) throw error; breaks++; }
      if (device.requests.size > had && device.asked.length > before) assert.ok(yes);
      if (!committed && device.sources.size) committed = asks(now);
      device.restart();
    }
    if (!committed) continue;
    device.answer = () => (yes = true);
    await askNow(device);
    assert.deepEqual([...device.requests.values()].map(line => (JSON.parse(line) as NewRequest).ask.digest).sort(), committed.map(({ digest }) => digest).sort());
    assert.equal(device.disk.size, 0);
    asked += device.requests.size;
  }
  assert.ok(breaks > 3_000 && noes > 1_000 && asked > 5_000, JSON.stringify({ breaks, noes, asked }));
});
