import assert from "node:assert/strict";
import { test } from "node:test";
import {
  asks, digestOf, requestKey, type Ask, type CannotAsk, type Handle, type Instruction, type Known, type NewRequest, type Offer, type Outcome, type Picked, type RequestKey, type Send, type Sending, type Stopped, type TermsShown,
} from "../../../src/contracts/mention.ts";
import { Asking, type Around, type Shown } from "../../../src/modules/mention/ask.ts";
import { Offers, runsOf } from "../../../src/modules/mention/offers.ts";
import { gone, standing, type Kept } from "../../../src/modules/mention/sendings.ts";
import type { Key } from "../../../src/kernel/index.ts";

const me = "gh-linche", NOW = "2026-12-29T00:00:00.000Z";
const to = (person: string) => ({ agent: { person, agent: "alphaino" }, wish: null });
const mine = to(me), bob = to("gh-bob"), yining = to("gh-yining");
const here: Handle = { on: { to: "place", place: "file:0123456789/p" }, seen: "v1", words: "The limit is 30 days.", why: "here" };
const exa: Handle = { on: { to: "tool", tool: "exa" }, seen: null, words: null, why: "chosen" };
const says = (over: Partial<Instruction> = {}): Instruction => ({ key: "k1", asker: me, words: "Is that right?", names: [], to: [bob], about: [here], answer: "reply", ...over });
const lost: Picked = { trigger: "mention.at", value: "", text: "@{Bob@AlphainO}", from: 0, to: 15 };
const sourceOf = (key: string): Key => `comment:${key}`;

const NONE: TermsShown = new Map();

class Crash extends Error {}
class Device implements Around, Kept {
  disk = new Map<string, string>();
  sources = new Set<string>();
  requests = new Map<RequestKey, string>();
  stopped = new Set<RequestKey>();
  who: string | null = me;
  offers = new Map<string, Partial<Offer>>();
  cannot = new Map<string, CannotAsk>();
  says: { readonly zh: string; readonly en: string } | undefined;
  refuses = new Map<string, "plan-changed" | CannotAsk>();
  hidden = new Set<string>();
  line: string | null = null;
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
  #offer({ to: { person } }: Ask): Offer { return { device: "mac-1", pays: person, stays: "device", starts: "at-once", change: "suggest", model: "small-1", thinking: null, account: "account-1", destination: "models.example", ...this.offers.get(person) }; }
  me() { return this.who; }
  async offer({ ask }: NewRequest) {
    const cannot = this.cannot.get(ask.to.person);
    if (cannot) return { cannot, ...(this.says && { says: this.says }) };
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
  terms(): TermsShown { return new Map(); }
  isShown(_ask: Ask, offer: Offer, _terms: TermsShown) { if ("remote" in offer) return false; const same = !this.line || this.line === offer.account; this.line &&= offer.account; return same; }
  outside(tool: string) { return tool === "exa" ? this.exa : null; }
  made(source: Key): Known { return this.loading.sources ? "unsure" : this.sources.has(source) ? "here" : "never"; }
  stands({ words }: Handle) { return words === null || words === this.passage; }
  watch(_: readonly Handle[], changed: () => void, signal: AbortSignal) { this.watchers.add(changed); signal.addEventListener("abort", () => this.watchers.delete(changed)); }
  edit(words: string) { this.passage = words; for (const changed of this.watchers) changed(); }
  async question(shown: Shown, signal: AbortSignal) { this.asked.push(shown); return this.answer(shown, signal); }
  sendings() { return [...this.disk.values()].map(line => JSON.parse(line) as Sending); }
  async store(sending: Sending) {
    assert.ok([undefined, JSON.stringify(sending)].includes(this.disk.get(sending.key)), "a stored sending was rewritten");
    assert.equal(gone(sending, this), null, "stored after the words or a request had left");
    this.#write("store", () => this.disk.set(sending.key, JSON.stringify(sending)));
  }
  async settle(key: string) {
    const had = this.disk.get(key);
    if (had) assert.ok(["finished", "draft"].includes(standing(JSON.parse(had) as Sending, this)), "an open sending was forgotten");
    this.#write("settle", () => this.disk.delete(key));
  }
  survived<T>(out: T): T { if (this.dead) throw new Crash(); return out; }
  commit(source: string) { this.#write("source", () => this.sources.add(source)); }
  restart() { this.left = Infinity; this.dead = false; this.watchers.clear(); return new Asking(this, this); }
}

const done = (out: Outcome | Stopped | null): Outcome => { assert.ok(out && "asked" in out, JSON.stringify(out)); return out; };
const whys = (out: Outcome | Stopped | null): string[] => done(out).open.map(({ why }) => why);
const box = (device: Device, from: Instruction, over: Partial<Send> = {}): Send =>
  ({ ...from, dropped: [], source: sourceOf(from.key), at: NOW, terms: device.terms(), leave: async () => device.commit(sourceOf(from.key)), ...over });
const send = async (device: Device, from: Instruction, asking = new Asking(device, device), over: Partial<Send> = {}) => device.survived(await asking.send(box(device, from, over)));
async function askNow(device: Device, asking = new Asking(device, device), signal?: AbortSignal) {
  const [first] = await asking.unfinished();
  return first ? device.survived(await asking.again(first.sending.key, device.terms(), signal)) : null;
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

test("my own agent starts at Send, while other people’s agents and external tools need confirmation", { tags: ["agent.offer"] }, async () => {
  const device = new Device();
  assert.equal(done(await send(device, says({ to: [mine] }))).asked.length, 1);
  assert.equal(device.asked.length, 0);
  await send(device, says({ key: "k2", to: [bob, mine, yining], about: [here, exa] }));
  await send(device, says({ key: "k3", to: [mine], about: [here, exa] }));
  assert.deepEqual(device.asked.map(({ asks: all }) => all.length), [3, 1]);
  for (const { terms } of device.asked) assert.deepEqual(terms[0]!.tools, [{ tool: "exa", to: "exa.ai" }]);
  assert.deepEqual([device.requests.size, device.disk.size], [5, 0]);
});

test("nobody to ask, or neither words nor a passage: nothing is stored and the text leaves alone", async () => {
  for (const from of [says({ to: [] }), says({ words: " ", about: [{ ...here, words: null }] })]) {
    const device = new Device();
    assert.deepEqual([await send(device, from), device.writes], [{ asked: [], open: [] }, ["source"]]);
  }
  assert.equal(done(await send(new Device(), says({ words: "", to: [mine] }))).asked.length, 1);
});

test("the question shows what the sealed dry run says, and the request carries the seal that was read", async () => {
  const device = new Device(), create = device.create.bind(device), used: string[] = [];
  device.offers.set("gh-bob", { stays: "workspace", pays: "gh-bob", starts: "after-his-yes" });
  device.create = (request, seal) => { used.push(seal); return create(request, seal); };
  await send(device, says());
  assert.deepEqual(device.asked[0]!.terms, [{ person: "gh-bob", agent: "alphaino", device: "mac-1", pays: "gh-bob", stays: "workspace", starts: "after-his-yes", change: "suggest", model: "small-1", thinking: null, account: "account-1", destination: "models.example", tools: [] }]);
  assert.deepEqual([used, device.asked.length], [["seal-1"], 1]);
});

test("a successful request is not offered again while its receipt is still reaching the list; a refused sibling stays open", { tags: ["mention.unasked"] }, async () => {
  for (const mixed of [false, true]) {
    const device = new Device(), asking = new Asking(device, device), read = device.known.bind(device);
    let caughtUp = false;
    device.known = request => caughtUp ? read(request) : "never";
    if (mixed) device.refuses.set(yining.agent.person, "unavailable");
    const outcome = done(await send(device, says({ to: mixed ? [bob, yining] : [bob] }), asking));
    assert.equal(outcome.asked.length, 1);
    assert.deepEqual((await asking.unfinished()).map(row => row.open.map(ask => ask.to.person)), mixed ? [[yining.agent.person]] : []);
    if (!mixed) assert.deepEqual(await asking.again("k1", NONE), { stopped: "sent" });
    else assert.deepEqual(whys(await asking.again("k1", NONE)), ["unavailable"]);
    assert.equal(device.writes.filter(step => step === "request").length, 1);
    caughtUp = true;
    assert.deepEqual((await asking.unfinished()).map(row => row.open.map(ask => ask.to.person)), mixed ? [[yining.agent.person]] : []);
    assert.equal(device.disk.size, mixed ? 1 : 0);
  }
});

test("a Send on other terms than those that were shown writes, stores and asks nothing; the next one goes out on the new ones", async () => {
  const device = new Device();
  device.line = "account-1";
  device.offers.set(me, { account: "account-2" });
  assert.deepEqual(await send(device, says({ to: [mine] })), { stopped: "terms", to: { to: "agent", person: me, agent: "alphaino" } });
  assert.deepEqual([device.writes, device.asked], [[], []]);
  assert.equal(done(await send(device, says({ to: [mine] }))).asked.length, 1);
});

test("what is asked later is held to its line too: one agent on other terms stops all, and the next press asks both", async () => {
  const device = await broken(says({ to: [mine, yining] }), 1), asking = device.restart();
  device.commit(sourceOf("k1"));
  device.writes = [];
  device.line = "account-1";
  device.offers.set("gh-yining", { account: "account-2" });
  assert.deepEqual(await asking.again("k1", NONE), { stopped: "terms", to: { to: "agent", person: "gh-yining", agent: "alphaino" } });
  assert.deepEqual([device.writes, device.requests.size], [[], 0]);
  device.line = null;
  assert.equal(done(await asking.again("k1", NONE)).asked.length, 2);
});

test("what changes while the question is open is asked again with what holds now", async () => {
  for (const change of [{ stays: "workspace" }, { pays: me }, { change: "act" }, { starts: "after-his-yes" }, { device: null }, { model: "large-1" }, { destination: "elsewhere.example" }] as Partial<Offer>[]) {
    const device = new Device();
    device.answer = () => { device.offers.set("gh-bob", change); return true; };
    await send(device, says());
    assert.equal(device.asked.length, 2, JSON.stringify(change));
    assert.notDeepEqual(device.asked[1]!.terms, device.asked[0]!.terms);
    assert.equal(device.requests.size, 1);
  }
});

test("a passage that changes cancels the open question, even if the window still says yes; the next Send shows the new words", async () => {
  const device = new Device(), asking = new Asking(device, device);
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
    assert.equal((await send(device, says({ to: [mine, bob] }), undefined, { signal: closed.signal }) as Stopped).stopped, why);
    assert.deepEqual(device.writes, [], why);
  }
});

test("a window that is closed never waits for a dialog that doesn't answer", async () => {
  const device = new Device(), closed = new AbortController();
  device.answer = () => { queueMicrotask(() => closed.abort()); return new Promise(() => {}); };
  assert.deepEqual(await send(device, says(), undefined, { signal: closed.signal }), { stopped: "closed" });
  let offers = 0;
  device.offer = async () => { offers++; return new Promise(() => {}); };
  assert.deepEqual(await send(device, says({ to: [mine] }), undefined, { signal: closed.signal }), { stopped: "closed" });
  assert.deepEqual([offers, device.writes], [0, []]);
});

test("a dry run that hangs ends with closed when the window closes, and frees the key at once", async () => {
  const device = new Device(), asking = new Asking(device, device), closed = new AbortController();
  const realOffer = device.offer.bind(device);
  let rejectHung!: (error: Error) => void;
  device.offer = () => new Promise((_, reject) => { rejectHung = reject; queueMicrotask(() => closed.abort()); });
  assert.deepEqual(await asking.send(box(device, says(), { signal: closed.signal })), { stopped: "closed" });
  rejectHung(new Error("late offer failure"));
  await Promise.resolve();
  device.offer = realOffer;
  assert.equal(done(await send(device, says(), asking)).asked.length, 1);

  const retryDev = await broken(), retryAsk = new Asking(retryDev, retryDev), retryClosed = new AbortController();
  const retryOffer = retryDev.offer.bind(retryDev);
  retryDev.offer = () => new Promise(() => { queueMicrotask(() => retryClosed.abort()); });
  assert.deepEqual(await retryAsk.again("k1", NONE, retryClosed.signal), { stopped: "closed" });
  let againOffers = 0;
  retryDev.offer = async request => { againOffers++; return retryOffer(request); };
  assert.deepEqual(await retryAsk.again("k1", NONE, retryClosed.signal), { stopped: "closed" });
  assert.equal(againOffers, 0);
  assert.equal(done(await retryAsk.again("k1", NONE)).asked.length, 1);
});

test("closing a retry after yes either sends nothing or sends everything agreed and says so", async () => {
  let stopped = 0, sent = 0;
  for (let turns = 0; turns < 14; turns++) {
    const device = await broken(says({ to: [bob, yining] })), asking = new Asking(device, device), closed = new AbortController();
    let reads = 0;
    const offer = device.offer.bind(device), create = device.create.bind(device), aborted: boolean[] = [];
    device.offer = async request => {
      if (++reads === 4) void (async () => { for (let i = 0; i < turns; i++) await null; closed.abort(); })();
      return offer(request);
    };
    device.create = async (...args) => { aborted.push(closed.signal.aborted); return create(...args); };
    const out = await asking.again("k1", NONE, closed.signal);
    if ("stopped" in out) { stopped++; assert.deepEqual([out, aborted], [{ stopped: "closed" }, []], "turns=" + turns); }
    else { sent++; assert.equal(aborted[0], false, "turns=" + turns); assert.deepEqual([out.asked.length, out.open.length], [2, 0], "turns=" + turns); }
  }
  assert.ok(stopped > 0 && sent > 0, JSON.stringify({ stopped, sent }));
});

test("an owner change during discard stops no further requests and does not settle", async () => {
  const device = await broken(says({ to: [bob, yining] })), asking = new Asking(device, device), stop = device.stop.bind(device);
  const stoppedAs: (string | null)[] = [];
  device.stop = async request => { stoppedAs.push(device.who); await stop(request); device.who = "gh-bob"; };
  assert.deepEqual(await asking.discard("k1"), { stopped: "other-person" });
  assert.deepEqual([stoppedAs, device.stopped.size, device.disk.size], [[me], 1, 1]);
});

test("an error while cleaning up breaks neither unfinished() nor a Send whose requests are all out", async () => {
  const device = await broken(says({ key: "k1" }), 1), asking = new Asking(device, device);
  const second = await broken(says({ key: "k2" }), 2);
  device.disk.set("k2", second.disk.get("k2")!);
  device.sources.add(sourceOf("k2"));
  const settle = device.settle.bind(device);
  device.settle = async key => {
    if (key === "k1") { device.sources.add(sourceOf("k1")); throw new Error("open"); }
    return settle(key);
  };
  const list = await asking.unfinished();
  assert.deepEqual(list.map(({ sending }) => sending.key).sort(), ["k1", "k2"]);

  const doneDev = new Device(), doneAsk = new Asking(doneDev, doneDev);
  doneDev.settle = async () => { throw new Error("disk busy"); };
  const out = await doneAsk.send(box(doneDev, says()));
  assert.ok("asked" in out && out.asked.length === 1 && out.open.length === 0);
  assert.deepEqual(await doneAsk.unfinished(), []);
});

test("closed while the first record is written: the words never left, so the record goes and the draft may change", async () => {
  const device = new Device(), closed = new AbortController(), store = device.store.bind(device), asking = new Asking(device, device);
  device.store = async sending => { await store(sending); closed.abort(); };
  assert.deepEqual(await send(device, says(), asking, { signal: closed.signal }), { stopped: "closed" });
  assert.deepEqual([device.disk.size, device.writes], [0, ["store", "settle"]]);
  device.store = store;
  assert.equal(done(await send(device, says({ words: "Changed" }), asking)).asked.length, 1);
});

test("a yes holds for one act: the record doesn't say that there was one, and what stayed open is asked again", async () => {
  const device = new Device(), asking = new Asking(device, device);
  device.refuses.set("gh-bob", "limit");
  assert.deepEqual(whys(await send(device, says(), asking)), ["limit"]);
  assert.deepEqual(Object.keys(device.sendings()[0]!).sort(), ["asks", "at", "key", "source", "until"]);
  device.refuses.clear();
  assert.equal(done(await askNow(device, asking)).asked.length, 1);
  assert.deepEqual([device.asked.length, device.requests.size, device.disk.size], [2, 1, 0]);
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
  const device = new Device(), from = says({ to: [mine], about: [here, exa] });
  assert.deepEqual([whys(await send(device, from, undefined, { leave: async () => { device.exa = "elsewhere.example"; device.commit(sourceOf("k1")); } })), device.requests.size], [["changed"], 0]);
  await askNow(device);
  assert.deepEqual([device.asked.map(({ terms }) => terms[0]!.tools[0]!.to), device.requests.size], [["exa.ai", "elsewhere.example"], 1]);
});

test("words that didn't leave take no request with them, and the same Send works afterwards", async () => {
  for (const leave of [async () => {}, async () => { throw new Error("no comment"); }]) {
    const device = new Device(), asking = new Asking(device, device);
    const out = await send(device, says(), asking, { leave }).then(whys, (error: Error) => [error.message]);
    assert.ok(["not-sent", "no comment"].includes(out[0]!), out[0]);
    assert.equal(device.requests.size, 0);
    assert.equal(done(await send(device, says({ words: "Better" }), asking)).asked.length, 1);
    assert.deepEqual([...device.requests.values()].map(line => (JSON.parse(line) as NewRequest).ask.words), ["Better"]);
  }
});

test("once the words are committed, Ask now and a restored Send use the stored bytes, whatever the draft or the passage says now, and write nothing before the request", async () => {
  for (const how of ["again", "send"] as const) {
    const device = await broken(), kept = device.sendings()[0]!, asking = new Asking(device, device);
    device.edit("The limit is 45 days.");
    const changed = says({ words: "Something else", to: [mine, yining], about: [{ ...here, seen: "v2", words: "The limit is 45 days." }] });
    done(how === "again" ? await asking.again("k1", NONE) : await send(device, changed, asking, { at: "2027-01-01T00:00:00.000Z", dropped: [lost], leave: async () => assert.fail("the words left twice") }));
    assert.deepEqual([[...device.requests.values()].map(line => JSON.parse(line)), device.writes, device.asked.length], [[{ ask: kept.asks[0], until: kept.until }], ["request", "settle"], 1]);
  }
});

test("cancelling a retry neither rewrites nor forgets it: a no, or a window that is closed at any moment", async () => {
  for (const how of ["again", "send"] as const) for (const [why, set] of [
    ["no", (device: Device) => { device.answer = () => false; }],
    ["closed", (device: Device, closed: AbortController) => { device.answer = () => { closed.abort(); return true; }; }],
    ["closed", (device: Device, closed: AbortController) => { const offer = device.offer.bind(device); device.offer = request => { closed.abort(); return offer(request); }; }],
  ] as const) {
    const device = await broken(), before = device.disk.get("k1"), closed = new AbortController(), asking = new Asking(device, device);
    set(device, closed);
    const out = how === "again" ? await asking.again("k1", NONE, closed.signal) : await send(device, says({ words: "Other" }), asking, { signal: closed.signal });
    assert.deepEqual([out, device.disk.get("k1"), device.writes, device.requests.size], [{ stopped: why }, before, [], 0]);
    assert.equal((await asking.unfinished()).length, 1);
  }
});

test("a recovered request cannot be retried by Send in another source, or after its file is withdrawn", async () => {
  const file: Handle = { on: { to: "file", file: "file:k7m2q9xd4p" }, seen: null, words: null, why: "here" };
  const from = says({ about: [file] }), device = await broken(from), asking = device.restart();
  assert.deepEqual(await send(device, from, asking, { source: "comment:other" }), { stopped: "changed" });
  device.stands = () => false;
  assert.deepEqual(await asking.again(from.key, NONE), { stopped: "changed" });
  assert.deepEqual([device.asked, device.writes, device.requests.size], [[], [], 0]);
  assert.equal((await asking.unfinished()).length, 1);
});

test("a draft that is proven unsent is replaced by what stands in the box now", async () => {
  const device = await broken(says(), 1);
  assert.deepEqual([device.disk.size, device.sources.size], [1, 0]);
  await send(device, says({ words: "Better words", to: [yining] }));
  assert.deepEqual([...device.requests.values()].map(line => { const { ask } = JSON.parse(line) as NewRequest; return [ask.words, ask.to.person]; }), [["Better words", "gh-yining"]]);
});

test("a draft whose agent was taken out leaves no record behind that would offer him later", async () => {
  const device = await broken(says(), 1);
  assert.deepEqual(await send(device, says({ to: [] })), { asked: [], open: [] });
  assert.deepEqual([await new Asking(device, device).unfinished(), device.disk.size, device.sources.size], [[], 0, 1]);
});

test("while the comments or the requests are still loading, nothing is cleaned up, replaced or asked", async () => {
  for (const left of [1, 2]) for (const what of ["sources", "requests"] as const) {
    const device = await broken(says(), left), before = device.disk.get("k1"), asking = new Asking(device, device);
    device.loading[what] = true;
    assert.deepEqual((await asking.unfinished()).map(({ open }) => open), [[]]);
    assert.deepEqual(await send(device, says({ words: "Other" }), asking), { stopped: "unsure" });
    assert.deepEqual(await asking.again("k1", NONE), { stopped: "unsure" });
    assert.deepEqual([device.disk.get("k1"), device.writes, device.asked], [before, [], []]);
    device.loading[what] = false;
    assert.equal((await asking.unfinished()).length, left - 1);
  }
});

test("while a sending is on its way, looking for unfinished ones leaves its record alone", async () => {
  const device = new Device(), asking = new Asking(device, device);
  const out = await send(device, says(), asking, { leave: async () => { assert.deepEqual([await asking.unfinished(), device.disk.size], [[], 1]); device.commit(sourceOf("k1")); } });
  assert.equal(done(out).asked.length, 1);
});

test("it ends after the record and before the words: the draft has them, and nothing is offered or left behind", async () => {
  const device = await broken(says(), 1);
  assert.deepEqual([await new Asking(device, device).unfinished(), device.disk.size, device.requests.size], [[], 0, 0]);
});

test("it ends between two agents: the second gets the same bytes under the same key, and the first isn't asked twice", async () => {
  const from = says({ to: [bob, yining] }), all = asks(from), device = await broken(from, 3);
  assert.deepEqual([...device.requests.keys()], [all[0]!.request]);
  assert.deepEqual((await new Asking(device, device).unfinished())[0]!.open, [all[1]]);
  await askNow(device);
  assert.deepEqual([[...device.requests.keys()], device.asked.length, device.asked[0]!.asks.length, device.disk.size], [all.map(({ request }) => request), 1, 1, 0]);
});

test("one agent that refuses or can't be asked any more doesn't hold back the others, now or in a retry", async () => {
  const device = new Device(), asking = new Asking(device, device);
  for (const person of ["gh-bob", "gh-yining"]) device.refuses.set(person, "limit");
  assert.deepEqual(done(await send(device, says({ to: [bob, mine, yining] }), asking)).open.map(({ why }) => why), ["limit", "limit"]);
  device.refuses.clear();
  device.cannot.set("gh-bob", "off");
  const { asked, open } = done(await askNow(device, asking));
  assert.deepEqual([asked.length, open.map(({ ask, why }) => [ask.to.person, why]), device.requests.size, device.disk.size], [1, [["gh-bob", "off"]], 2, 1]);
  assert.deepEqual(await askNow(device, asking), { stopped: "off", to: asks(says())[0]!.to });
  device.says = { zh: "没有密钥", en: "There is no key" };
  assert.deepEqual(await askNow(device, asking), { stopped: "off", to: asks(says())[0]!.to, says: device.says });
});

test("when nobody can say what came of a request, it stays, the others are asked, and the error is handed on", async () => {
  const device = new Device(), create = device.create.bind(device), lost = new Error("connection lost");
  device.create = async (request, seal) => { const out = await create(request, seal); if (request.ask.to.person === "gh-bob") throw lost; return out; };
  const { asked, open } = done(await send(device, says({ to: [bob, yining] })));
  assert.deepEqual([asked.length, open.map(({ why, cause }) => [why, cause])], [1, [["unsure", lost]]]);
  assert.deepEqual([await new Asking(device, device).unfinished(), device.requests.size, device.disk.size], [[], 2, 0]);
});

test("words that already left without a record ask nobody a second time", async () => {
  const device = new Device(), asking = new Asking(device, device);
  await send(device, says(), asking);
  assert.deepEqual(await send(device, says({ to: [bob, yining] }), asking), { stopped: "sent" });
  assert.deepEqual([device.requests.size, device.asked.length], [1, 1]);
});

test("discarded it stays discarded, also when an old copy of the record comes back; somebody else can't discard it", async () => {
  const device = await broken(), asking = new Asking(device, device), kept = device.sendings()[0]!;
  device.who = "gh-bob";
  assert.deepEqual([await asking.unfinished(), await asking.discard("k1"), await asking.again("k1", NONE)], [[], { stopped: "other-person" }, { stopped: "other-person" }]);
  device.who = me;
  assert.equal(await asking.discard("k1"), null);
  assert.deepEqual([device.stopped.size, device.disk.size], [1, 0]);
  device.disk.set("k1", JSON.stringify(kept));
  assert.deepEqual([await askNow(device), device.requests.size, device.disk.size], [null, 0, 0]);
});

test("a discard that breaks off keeps the record", async () => {
  const device = await broken(says({ to: [bob, yining] }));
  device.left = 1;
  await assert.rejects(new Asking(device, device).discard("k1"), Crash);
  assert.equal((await device.restart().unfinished())[0]!.open.length, 1);
});

test("a discard while another pane asks again stops nobody and says so", async () => {
  const device = await broken(), asking = new Asking(device, device);
  device.answer = async () => { assert.deepEqual([await asking.discard("k1"), await asking.again("k1", NONE), device.stopped.size], [{ stopped: "leaving" }, { stopped: "leaving" }, 0]); return true; };
  assert.deepEqual([done(await asking.again("k1", NONE)).asked.length, device.requests.size], [1, 1]);
});

test("a second Send of the same source is refused while the first is leaving, wherever that is, and changes nothing about it", async () => {
  for (const second of [says({ words: "B", to: [] }), says({ words: "B", to: [yining] })]) for (const during of ["offer", "question", "store", "leave", "create"] as const) {
    const device = new Device(), asking = new Asking(device, device), refused: unknown[] = [];
    const other = async (): Promise<void> => { refused.push(await send(device, second, asking, { leave: async () => assert.fail("the second left") })); assert.deepEqual(await asking.unfinished(), []); };
    const leave = async (): Promise<void> => { if (during === "leave") await other(); device.commit(sourceOf("k1")); };
    if (during !== "leave") {
      const own = device[during].bind(device) as (...all: unknown[]) => unknown;
      Object.assign(device, { [during]: async (...all: unknown[]) => { await other(); const out = await own(...all); await other(); return out; } });
    }
    assert.equal(done(await send(device, says({ words: "A" }), asking, { leave })).asked.length, 1, during);
    assert.ok(refused.length && refused.every(one => (one as Stopped).stopped === "leaving"), during);
    assert.deepEqual([[...device.requests.values()].map(line => (JSON.parse(line) as NewRequest).ask.words), device.disk.size], [["A"], 0], during);
  }
});

test("another key leaves beside it", async () => {
  const device = new Device(), asking = new Asking(device, device);
  device.answer = async shown => { if (shown.requestId === "k1") done(await send(device, says({ key: "k2" }), asking)); return true; };
  done(await send(device, says(), asking));
  assert.equal(device.requests.size, 2);
});

test("a yes that comes after the comment is there, or after one of its requests is known, stores nothing and asks nobody", async () => {
  for (const [why, happens] of [
    ["sent", (device: Device) => device.sources.add(sourceOf("k1"))],
    ["sent", (device: Device) => device.requests.set(requestKey("k1", yining.agent), "")],
    ["unsure", (device: Device) => { device.loading.sources = true; }],
    ["unsure", (device: Device) => { device.loading.requests = true; }],
  ] as const) {
    const device = new Device();
    device.create = async () => assert.fail("asked");
    device.answer = () => { happens(device); return true; };
    assert.deepEqual(await send(device, says({ to: [bob, yining] }), undefined, { leave: async () => assert.fail("the words left") }), { stopped: why });
    assert.deepEqual([device.writes, device.disk.size], [[], 0]);
  }
});

test("whatever step fails, the key is free again and the next Send or Ask now works", async () => {
  for (const step of ["offer", "question", "store", "watch", "create"] as const) for (const how of ["at once", "later"]) {
    if (step === "watch" && how === "later") continue;
    const device = new Device(), asking = new Asking(device, device), own = device[step];
    Object.assign(device, { [step]: how === "at once" ? () => { throw new Error(step); } : async () => { await null; throw new Error(step); } });
    const out = await send(device, says(), asking).catch((error: Error) => error.message);
    if (step === "create") assert.deepEqual(whys(out as Outcome), ["unsure"]); else assert.equal(out, step);
    Object.assign(device, { [step]: own });
    device.watchers.clear();
    done(step === "create" ? await askNow(device, asking) : await send(device, says(), asking));
    assert.deepEqual([device.requests.size, device.disk.size], [1, 0]);
  }
});

test("a record that was written although the store reported an error is found once its words are there", async () => {
  const device = new Device(), asking = new Asking(device, device), store = device.store.bind(device);
  device.store = async sending => { await store(sending); throw new Error("disk"); };
  await assert.rejects(send(device, says(), asking), /disk/);
  device.commit(sourceOf("k1"));
  assert.equal((await asking.unfinished()).length, 1);
});

test("discarding while anything about it is still loading stops nobody; afterwards only those that never got it are stopped", async () => {
  const from = says({ to: [bob, yining] }), all = asks(from);
  for (const what of ["sources", "requests"] as const) {
    const device = await broken(from, 3), asking = new Asking(device, device), before = device.disk.get("k1");
    device.loading[what] = true;
    assert.deepEqual([(await asking.unfinished())[0]!.open, await asking.discard("k1"), await asking.again("k1", NONE)], [[], { stopped: "unsure" }, { stopped: "unsure" }]);
    assert.deepEqual([device.stopped.size, device.asked.length, device.disk.get("k1")], [0, 0, before]);
    device.loading[what] = false;
    assert.equal(await asking.discard("k1"), null);
    assert.deepEqual([[...device.stopped], device.disk.size], [[all[1]!.request], 0]);
  }
});

test("discarding a draft forgets the record and stops nobody, so the draft can still be sent", async () => {
  const device = await broken(says(), 1), asking = new Asking(device, device);
  assert.deepEqual([await asking.discard("k1"), device.stopped.size, device.disk.size], [null, 0, 0]);
  assert.equal(done(await send(device, says(), asking)).asked.length, 1);
});

test("what belongs to another person is neither cleaned up nor offered to anybody", async () => {
  for (const left of [1, 2]) {
    const device = await broken(says(), left), asking = new Asking(device, device), before = device.disk.get("k1");
    device.offer = async () => assert.fail("his words were shown to the port");
    device.who = "gh-bob";
    assert.deepEqual(await asking.unfinished(), []);
    for (const out of [await asking.again("k1", NONE), await asking.discard("k1"), await send(device, says({ asker: "gh-bob" }), asking)]) assert.deepEqual(out, { stopped: "other-person" });
    assert.deepEqual([device.disk.get("k1"), device.writes], [before, []]);
  }
  const device = new Device();
  device.offer = async () => assert.fail("words of somebody else were shown to the port");
  assert.deepEqual([await send(device, says({ asker: "gh-bob" })), device.writes], [{ stopped: "other-person" }, []]);
});

test("a pick that was lost on the way stops the Send before anything is written or offered, and is named", async () => {
  const device = new Device();
  device.offer = async () => assert.fail("offered");
  for (const to of [[], [mine]]) assert.deepEqual(await send(device, says({ to }), undefined, { dropped: [lost] }), { stopped: "dropped", dropped: [lost] });
  assert.deepEqual(device.writes, []);
});

test("closing during leave settles a retry without a new source and never dispatches it", async () => {
  const device = new Device(), closed = new AbortController();
  const result = await send(device, says(), undefined, { source: null, signal: closed.signal, leave: async () => closed.abort() });
  assert.deepEqual(result, { stopped: "closed" });
  assert.deepEqual([device.requests.size, device.disk.size, await new Asking(device, device).unfinished()], [0, 0, []]);
});

test("closing counts until the words leave: before, nothing is left behind, including a retry without a source of its own", async () => {
  const device = new Device(), closed = new AbortController(), store = device.store.bind(device);
  device.store = async sending => { await store(sending); closed.abort(); };
  assert.deepEqual(await send(device, says(), undefined, { source: null, signal: closed.signal, leave: async () => {} }), { stopped: "closed" });
  assert.deepEqual([device.requests.size, device.disk.size, await new Asking(device, device).unfinished()], [0, 0, []]);
  assert.deepEqual([await send(device, says({ key: "k2", to: [] }), undefined, { signal: closed.signal }), device.sources.size], [{ stopped: "closed" }, 0]);
});

test("3,000 times two panes, a cleaning and a discard at once, in any order: one text leaves, and exactly its agents are asked once", async () => {
  let seed = 11, refused = 0, sent = 0, nobody = 0;
  const below = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  const pause = async (): Promise<void> => { for (let left = below(12); left > 0; left--) await null; };
  for (let round = 0; round < 3_000; round++) {
    const device = new Device(), asking = new Asking(device, device), left: Instruction[] = [], why: string[] = [];
    for (const step of ["offer", "question", "store", "settle", "create", "stop"] as const) {
      const own = device[step].bind(device) as (...all: unknown[]) => Promise<unknown>;
      Object.assign(device, { [step]: async (...all: unknown[]) => { await pause(); const out = await own(...all); await pause(); return out; } });
    }
    const pane = async (words: string): Promise<void> => {
      const from = says({ words, to: [mine, bob, yining].filter(() => below(2)) });
      await pause();
      const out = await asking.send(box(device, from, { leave: async () => { await pause(); device.commit(sourceOf("k1")); left.push(from); await pause(); } }));
      if ("stopped" in out) { refused++; why.push(out.stopped); assert.ok(["leaving", "sent"].includes(out.stopped), out.stopped); }
    };
    await Promise.all([pane("A"), pane("B"), pause().then(() => asking.unfinished()), pause().then(() => asking.discard("k1"))]);
    if (!left.length) { nobody++; assert.deepEqual([device.writes, why], [[], ["leaving", "leaving"]]); continue; }
    assert.equal(left.length, 1);
    assert.deepEqual([...device.requests.values()].map(line => (JSON.parse(line) as NewRequest).ask.digest).sort(), asks(left[0]!).map(({ digest }) => digest).sort());
    assert.deepEqual([device.disk.size, device.stopped.size], [0, 0]);
    sent += device.requests.size;
  }
  assert.ok(refused >= 3_000 && sent > 3_000 && nobody < 100, JSON.stringify({ refused, sent, nobody }));
});

test("4,000 orders of changing, renewing, pressing and answering, for two agents: each runs on what its line said at the press, or nothing leaves", async () => {
  let seed = 23, sent = 0, stopped = 0, unread = 0, changed = 0;
  const below = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  const pause = async (): Promise<void> => { for (let left = below(14); left > 0; left--) await null; };
  for (let round = 0; round < 4_000; round++) {
    const device = new Device(), offer = device.offer.bind(device), wish = { model: null, thinking: null };
    const offers = new Offers({ me: () => me, now: () => Date.parse(NOW), report: error => { throw error; }, offer: async request => { await pause(); const out = await offer(request); await pause(); return out; } });
    device.offer = async request => { await pause(); const out = await offer(request); await pause(); return out; };
    device.terms = () => offers.now();
    device.isShown = (ask, now, terms) => offers.isShown(ask, now, terms);
    const all = [mine, yining], lines = all.map(({ agent }) => offers.of(agent, wish)), ran: unknown[] = [];
    const { create } = device;
    device.create = async (request, seal) => {
      const out = await create.call(device, request, seal);
      if (out === null) ran.push([request.ask.to.person, runsOf((JSON.parse(device.read.get(seal)!) as [Ask, Offer])[1])]);
      return out;
    };
    const change = async (): Promise<void> => {
      for (let turns = below(9); turns > 0; turns--) await pause();
      if (below(2)) return;
      const { person } = all[below(2)]!.agent;
      device.offers.set(person, below(2) ? { account: "account-2" } : { model: "large-1" });
      if (below(2)) offers.renew();
    };
    const press = async (): Promise<void> => {
      for (let turns = below(9); turns > 0; turns--) await pause();
      const said = lines.map(line => line.peek()), out = await send(device, says({ to: all }), undefined, { leave: async () => { await pause(); device.commit(sourceOf("k1")); } });
      if (said.includes(null)) unread++;
      if (device.offers.size) changed++;
      for (const [person, runs] of ran as [string, unknown][]) assert.deepEqual(runs, said[all.findIndex(({ agent }) => agent.person === person)]);
      if ("stopped" in out) { stopped++; assert.deepEqual([out.stopped, device.writes, ran], ["terms", [], []]); } else sent += out.asked.length;
      if (said.includes(null)) assert.ok("stopped" in out);
    };
    await Promise.all([press(), change(), change()]);
  }
  assert.ok(sent > 1_000 && stopped > 1_000 && unread > 500 && changed > 1_000, JSON.stringify({ sent, stopped, unread, changed }));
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
        else { const asking = new Asking(device, device); await asking.unfinished(); assert.equal(device.requests.size, had); await askNow(device, asking); }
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
