import assert from "node:assert/strict";
import { type TestContext } from "node:test";
import { anchorStand, engine } from "../comment/anchor-stand.ts";
import { agentModule, BUILT_IN, drivers, type Handoff, type Why } from "../../../src/contracts/agent.ts";
import { answering, type Answering } from "../../../src/contracts/answer.ts";
import { commentModule, commentOf, comments, createComment } from "../../../src/contracts/comment.ts";
import { allow, send, status } from "../../../src/contracts/delivery.ts";
import { fields, type FieldsService } from "../../../src/contracts/editor.ts";
import { createMember, getIdentity, identityModule, identityReads, identitySeed, thisDevice, trustDevice, updateAgent, type IdentityReads, type ThisDevice } from "../../../src/contracts/identity.ts";
import { asks, mentionModule, type RequestKey } from "../../../src/contracts/mention.ts";
import { net, secrets, workers, type Net, type Secrets } from "../../../src/contracts/services.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { contract, give, implement, offer, Orbit, type Module, type Operation } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { device, logKeys } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";
import { modelHost } from "../../kit/models.ts";
import { screens, state, type Screens } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Program } from "../agent/bench.ts";
import { Lab } from "../alphaino/lab.ts";

export const agent = BUILT_IN;
export const text = "@Alice/AlphainO please check this table", note = "file:table";
const delivery = modules.find(({ of }) => of.id === "delivery");
const taskParts = ["anchor", "detail", "editor", "project", "task"];
const messageParts = ["anchor", "decision", "detail", "document", "editor", "inbox", "message", "project", "task"];

export class Mac {
  readonly disk = new Disk();
  readonly local = new Disk();
  readonly clock = new Time();
  readonly secrets = projection();
  readonly program = new Program();
  readonly person: string;
  name?: string;
  called?: string;
  readonly random: ReturnType<typeof random>;
  orbit!: Orbit;
  host!: ThisDevice;
  answers!: Answering;
  identity!: IdentityReads;
  ui?: ReturnType<typeof domHost>;
  fields?: FieldsService;
  worker?: Lab;
  provider?: { net: Net; secrets: Secrets; signal: AbortSignal };
  tasks = false;
  messages = false;
  boards = false;
  passages = false;
  /** Whether its log is signed as on a real device; whom a message counts for hangs on it. */
  signs = false;
  kind: "team" | "solo" = "team";
  constructor(name: string, seed: number) {
    this.person = name;
    this.random = random(seed);
    this.program.work = async handoff => this.reply(handoff);
  }
  async reply(handoff: Handoff): Promise<Why | null> {
    const draft = this.answers.begin(handoff);
    draft.say("The totals agree.");
    return draft.finish();
  }
  get address() { return { device: this.host.id, key: this.host.key! }; }
  async open() {
    this.host = await device(this.secrets, async () => { throw new Error("unexpected renewal"); });
    const of = contract({ id: "sample", gives: [give(drivers, { id: "sample.driver", feature: "agent.request", data: { agent } })] });
    const sample: Module = { of, load: async () => ({ default: implement(of, () => ({ gives: { "sample.driver": this.program } })) }) };
    const front: Screens | undefined = this.ui && {
      host: this.ui.host, here: this.ui.ground, note: state(null), lines: () => [],
      notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => { throw new Error("unexpected note"); } },
      stay: signal => this.orbit.stay(this.orbit.me, signal), pressed: () => this.orbit.press(),
      open: async () => { throw new Error("unexpected window"); },
      again: () => { throw new Error("unexpected redraw request"); },
    };
    this.orbit = await Orbit.open({
      disk: this.disk, local: this.local, clock: this.clock, device: { id: this.host.id }, privacy: { tell() {} },
      ...this.signs && { keys: logKeys(this.host, this.person)! },
      random: n => Array.from({ length: n }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[this.random(36)]).join(""), hash: async input => hash(input),
    }, [
      ...modules.filter(({ of }) => of.id === "access" || of.id === identityModule.id || of === agentModule || of === delivery?.of || front && of.id === mentionModule.id),
      ...this.boards ? modules.filter(({ of }) => of.id === "board" || of.id === "calendar") : [],
      ...this.messages ? modules.filter(({ of }) => messageParts.includes(of.id)).map(part => this.passages && part.of === anchorStand.of ? anchorStand : part) : this.tasks ? modules.filter(({ of }) => taskParts.includes(of.id)) : [],
      { of: commentModule, load: async () => ({ default: createCommentModule({
        ...this.passages && { anchors: () => engine },
        privacy: (target, eye) => target === note || this.tasks && target.startsWith("task:") && eye.get(tasks, target as `task:${string}`)?.$.private === false ? "shared" : "private",
      }) }) },
      ...this.worker ? this.worker.device.modules.filter(({ of }) => of !== agentModule && of !== commentModule && of.id !== "access" && (!this.tasks || !taskParts.includes(of.id)) && (!this.provider || of.id !== "standindoor")) : [sample],
      ...this.provider ? modules.filter(({ of }) => of.id === "auth" || of.id === "model") : [],
    ], { environment: { device: "computer" }, workspace: { kind: this.kind, name: "Tables" }, language: "en", person: this.person,
      services: [...this.provider ? [offer(net, this.provider.net), offer(secrets, this.provider.secrets), modelHost(this.provider.signal, "computer")] : [], ...front ? [offer(screens, front)] : [], ...this.fields ? [offer(fields, this.fields)] : [], ...this.worker ? [offer(workers, this.worker.workers.service)] : [], offer(thisDevice, this.host), offer(identitySeed, { name: this.name ?? this.person + " Mac", called: this.called ?? this.person, form: "computer" })] });
    await this.orbit.caughtUp();
    await this.orbit.me.call(getIdentity, {});
    this.orbit.me.items(answering, ([item]) => { if (item?.code) this.answers = item.code; });
    this.orbit.me.items(identityReads, ([item]) => { if (item?.code) this.identity = item.code; });
    this.orbit.me.live(comments, {}, () => {});
    await this.rest();
  }
  async rest() {
    for (let i = 0; i < 4; i++) {
      await this.orbit.still();
      // A signature takes real time, which this clock doesn't know.
      if (this.signs) await new Promise(done => setTimeout(done, 5));
    }
    assert.deepEqual(this.orbit.problems.map(p => [p.where, String(p.error)]), []);
  }
  async press<I, O>(operation: Operation<I, O, never>, input: I, plan?: string) {
    const { out } = await this.orbit.me.call(operation, input, { press: this.orbit.press(), ...plan && { plan } });
    await this.rest();
    return out;
  }
  async copy(from: Mac, take = (_line: string) => true) {
    for (const [path, line] of from.disk.data) if (take(line)) this.disk.data.set(path, line);
    this.disk.notify();
    await this.rest();
  }
  async trust(other: Mac, person = other.person) { await this.press(trustDevice, { key: other.address.key, person }); }
  async send(to: Mac, key = "sending") {
    const input = this.ask(to, key);
    const { plan } = await this.orbit.me.call(send, input, { dry: true });
    await this.press(createComment, { on: { item: note }, comment: commentOf(key), text, names: input.ask.names });
    await this.press(send, input, plan?.seal);
    return { request: input.ask.request };
  }
  async state(request: RequestKey) {
    return (await this.orbit.me.call(status, { request })).out;
  }
  /** Rests until the request stands so, five seconds at most. */
  async reaches(request: RequestKey, state: string) {
    for (let i = 0; i < 250 && (await this.state(request)).state !== state; i++) await this.rest();
    assert.equal((await this.state(request)).state, state);
  }
  async permit(other: Mac, yes = true) {
    await this.press(allow, { key: other.address.key, agent, allow: yes });
  }
  async restart() { await this.orbit.close(); await this.open(); }
  ask(to: Mac, key = "sending") {
    const target = { to: "agent", agent, person: to.person } as const;
    const [ask] = asks({ key, asker: this.person, words: text, answer: "reply", names: [{ from: 0, to: 16, target }], to: [{ agent: target, wish: null }],
      about: [{ on: { to: "item", item: commentOf(key) }, why: "here", seen: null, words: null }, { on: { to: "file", file: note }, why: "here", seen: null, words: null }] });
    return { ask: ask!, until: new Date(this.clock.now() + 60_000).toISOString(), to: to.address };
  }
}

export async function listedPair(t: TestContext, boards = false) {
  const writer = new Mac("Writer", 41), phone = new Mac("Phone", 42);
  for (const mac of [writer, phone]) {
    mac.messages = mac.signs = true;
    mac.boards = boards;
    await mac.open();
    t.after(() => mac.orbit.close());
  }
  await phone.copy(writer);
  await writer.copy(phone);
  await phone.trust(writer);
  const { added: [key] } = await writer.press(createMember, { members: [{ name: "Lin", username: "lin" }] });
  assert.ok(key);
  await phone.copy(writer);
  return { writer, phone, key };
}

export async function pair(t: TestContext, ui?: ReturnType<typeof domHost>, worker?: Lab, provider?: Mac["provider"]) {
  const bob = new Mac("Bob", 1), alice = new Mac("Alice", 2);
  if (ui) bob.ui = ui;
  if (provider) alice.provider = provider;
  if (worker) { alice.worker = worker; alice.tasks = bob.tasks = true; t.after(() => worker.workers.dispose()); }
  for (const mac of [bob, alice]) { await mac.open(); t.after(() => mac.orbit.close()); }
  await alice.press(updateAgent, { name: "AlphainO", agent, answers: true });
  await bob.copy(alice); await alice.copy(bob);
  await bob.trust(alice); await alice.trust(bob);
  await bob.copy(alice); await alice.copy(bob);
  return { alice, bob };
}
